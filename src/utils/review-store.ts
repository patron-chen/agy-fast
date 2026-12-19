import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, promises as fs, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isLikelyBinary, toPosixPath } from "./fs-utils.js";
import { detectNonWorkspaceCwd } from "./mcp-cwd.js";
import { groupLegacyBatches, legacyTurnStarts, readTurnTimeline } from "./review-turns.js";
import { canonicalizeDirSync, isSameOrSubdir } from "./session-workspace.js";

const DEFAULT_MAX_STORE_MB = 100;
const MAX_BATCHES_PER_WORKSPACE = 200;
const MAX_DIFF_LINES_FOR_MYERS = 16_000;
const MAX_MYERS_EDIT_DISTANCE = 4_000;

export interface TrackedFileState
{
  relPath: string;
  absPath: string;
  status: "pending" | "accepted" | "reverted";
  reviewed: boolean;
  created: boolean;
  baselineExisted: boolean;
  baselineBlob: string | null;
  baselineMode: number | null;
  lastAfterBlob: string;
  firstTouchedAt: number;
  lastTouchedAt: number;
  editCount: number;
  batchIds: string[];
}

export interface BatchFileEntry
{
  relPath: string;
  absPath: string;
  created: boolean;
  beforeExisted: boolean;
  beforeBlob: string | null;
  afterBlob: string;
  turnReverted?: boolean;
  hunkCount: number;
  lineDelta: number;
}

export type EditSource = "fast" | "native";
export type MergedEditSource = "fast" | "native" | "mixed";

export interface BatchRecord
{
  batchId: string;
  timestamp: number;
  summary: string;
  verifyStatus?: string;
  source?: EditSource;
  conversationId?: string;
  conversationTitle?: string;
  turnId?: string;
  turnEnded?: boolean;
  userPrompt?: string;
  conversationBound?: boolean;
  hookCallId?: string;
  files: BatchFileEntry[];
}

export interface ActiveConversationEntry
{
  conversationId: string;
  title: string;
  lastUserInput?: string;
  workspacePath?: string;
  updatedAt: number;
}

interface ActiveConversationFile
{
  version: 1;
  byWorkspace: Record<string, ActiveConversationEntry>;
  byConversation?: Record<string, ActiveConversationEntry>;
  latest?: ActiveConversationEntry;
}

export interface ReviewComment
{
  id: string;
  relPath: string;
  side: "new" | "old" | "file";
  line: number | null;
  endLine: number | null;
  snippet: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceReviewState
{
  version: 1;
  workspaceId: string;
  workspacePath: string;
  updatedAt: number;
  files: Record<string, TrackedFileState>;
  batches: BatchRecord[];
  comments: ReviewComment[];
  reportedByConversation?: Record<string, string>;
}

export interface RecordedApplyWrite
{
  relPath: string;
  absPath: string;
  existed: boolean;
  created: boolean;
  originalBuffer: Buffer | null;
  originalMode: number | null;
  newBuffer: Buffer;
  hunkCount: number;
  lineDelta: number;
}

export interface DiffLine
{
  type: "context" | "add" | "del";
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

export interface DiffHunk
{
  index: number;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  header: string;
  lines: DiffLine[];
}

export interface FileDiffResult
{
  workspaceId: string;
  workspacePath: string;
  relPath: string;
  absPath: string;
  mode: "conversation" | "cumulative" | "batch";
  batchId?: string;
  conversationId?: string;
  turnId?: string;
  isLiveLatest?: boolean;
  status: "pending" | "accepted" | "reverted";
  reviewed: boolean;
  created: boolean;
  external?: boolean;
  deletedOnDisk: boolean;
  externallyModified: boolean;
  isBinary: boolean;
  unchanged: boolean;
  truncated: boolean;
  addedLines: number;
  deletedLines: number;
  oldTotalLines: number;
  newTotalLines: number;
  hunks: DiffHunk[];
  comments: ReviewComment[];
}

export interface WorkspaceSummary
{
  workspaceId: string;
  workspacePath: string;
  updatedAt: number;
  pendingCount: number;
  reviewedCount: number;
  acceptedCount: number;
  commentCount: number;
  batchCount: number;
}

export interface WorkspaceFileSummary
{
  relPath: string;
  absPath: string;
  status: "pending" | "accepted" | "reverted";
  reviewed: boolean;
  created: boolean;
  external?: boolean;
  source: MergedEditSource;
  externallyModified: boolean;
  deletedOnDisk: boolean;
  addedLines: number;
  deletedLines: number;
  editCount: number;
  lastTouchedAt: number;
  commentCount: number;
}

export interface ConversationFileSummary
{
  relPath: string;
  absPath: string;
  status: "pending" | "accepted" | "reverted";
  reviewed: boolean;
  created: boolean;
  external?: boolean;
  source: MergedEditSource;
  externallyModified: boolean;
  deletedOnDisk: boolean;
  isLiveLatest: boolean;
  addedLines: number;
  deletedLines: number;
  editCount: number;
  lastTouchedAt: number;
  commentCount: number;
}

interface ReviewSummary
{
  title: string;
  startedAt: number;
  updatedAt: number;
  batchCount: number;
  batchIds: string[];
  fileCount: number;
  pendingCount: number;
  reviewedCount: number;
  files: ConversationFileSummary[];
}

export interface TurnSummary extends ReviewSummary
{
  turnId: string;
}

export interface ConversationSummary extends ReviewSummary
{
  conversationId: string;
  turns: TurnSummary[];
}

export interface WorkspaceStateView
{
  workspaceId: string;
  workspacePath: string;
  updatedAt: number;
  files: WorkspaceFileSummary[];
  conversations: ConversationSummary[];
  batches: Array<{
    batchId: string;
    timestamp: number;
    summary: string;
    verifyStatus?: string;
    source?: EditSource;
    conversationId?: string;
    conversationTitle?: string;
    turnId?: string;
    fileCount: number;
    files: Array<{
      relPath: string;
      absPath: string;
      created: boolean;
      hunkCount: number;
      lineDelta: number;
    }>;
  }>;
  comments: ReviewComment[];
}

export interface RevertResult
{
  ok: boolean;
  conflict?: boolean;
  message: string;
  relPath: string;
  fileStatus?: "pending" | "accepted" | "reverted";
}

// Per-workspace write serialization queue to avoid concurrent state corruption.
const workspaceLocks = new Map<string, Promise<unknown>>();

function withWorkspaceLock<T>(key: string, fn: () => Promise<T>): Promise<T>
{
  const prev = workspaceLocks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(
    () =>
    {
      if (workspaceLocks.get(key) === cleanup)
      {
        workspaceLocks.delete(key);
      }
    },
    () =>
    {
      if (workspaceLocks.get(key) === cleanup)
      {
        workspaceLocks.delete(key);
      }
    },
  );
  workspaceLocks.set(key, cleanup);
  return next;
}

export function resolveReviewStoreRoot(env: NodeJS.ProcessEnv = process.env): string
{
  const explicit = env.AGY_FAST_REVIEW_DIR?.trim();
  if (explicit)
  {
    return path.resolve(explicit);
  }
  const cacheDir = env.AGY_FAST_CACHE_DIR?.trim();
  if (cacheDir)
  {
    return path.join(path.resolve(cacheDir), "review-store");
  }
  // Always unify on ~/.gemini/cache/agy-fast/review-store so MCP server, hooks, and Sidecar
  // processes share the exact same store regardless of whether PLUGIN_DATA is injected.
  return path.join(os.homedir(), ".gemini", "cache", "agy-fast", "review-store");
}

function getMaxStoreBytes(env: NodeJS.ProcessEnv = process.env): number
{
  const raw = env.AGY_FAST_REVIEW_MAX_MB?.trim();
  if (raw)
  {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 1)
    {
      return Math.trunc(parsed * 1024 * 1024);
    }
  }
  return DEFAULT_MAX_STORE_MB * 1024 * 1024;
}

export function computeWorkspaceId(workspacePath: string): string
{
  const canonical = canonicalizeDirSync(workspacePath);
  const key = process.platform === "win32" || process.platform === "darwin"
    ? canonical.toLowerCase()
    : canonical;
  return createHash("sha256").update(key, "utf8").digest("hex").slice(0, 16);
}

function sha256Buffer(buf: Buffer): string
{
  return createHash("sha256").update(buf).digest("hex");
}

function workspaceDirPath(storeRoot: string, workspaceId: string): string
{
  return path.join(storeRoot, "workspaces", workspaceId);
}

function workspaceStatePath(storeRoot: string, workspaceId: string): string
{
  return path.join(workspaceDirPath(storeRoot, workspaceId), "state.json");
}

function workspaceBlobsDir(storeRoot: string, workspaceId: string): string
{
  return path.join(workspaceDirPath(storeRoot, workspaceId), "blobs");
}

function blobFilePath(storeRoot: string, workspaceId: string, hash: string): string
{
  return path.join(workspaceBlobsDir(storeRoot, workspaceId), `${hash}.bin`);
}

function activeConversationsPath(storeRoot: string): string
{
  return path.join(storeRoot, "active-conversations.json");
}

function formatConversationTitle(
  conversationId: string,
  userInput?: string,
  fallbackSummary?: string,
): string
{
  const cleaned = (userInput ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned)
  {
    return cleaned.length > 44 ? `${cleaned.slice(0, 44)}…` : cleaned;
  }
  const summary = (fallbackSummary ?? "").replace(/\s+/g, " ").trim();
  if (summary)
  {
    return summary.length > 44 ? `${summary.slice(0, 44)}…` : summary;
  }
  if (conversationId === "default")
  {
    return "默认对话";
  }
  return `对话 ${conversationId.slice(0, 8)}`;
}

async function readActiveConversationFile(storeRoot: string): Promise<ActiveConversationFile>
{
  try
  {
    const raw = await fs.readFile(activeConversationsPath(storeRoot), "utf8");
    const parsed = JSON.parse(raw) as ActiveConversationFile;
    if (parsed && parsed.version === 1 && parsed.byWorkspace && typeof parsed.byWorkspace === "object")
    {
      return parsed;
    }
  }
  catch
  {
    // File does not exist yet or is malformed.
  }
  return { version: 1, byWorkspace: {} };
}

/**
 * Persists the currently active conversationId anchored to its primary project root.
 * Never downgrades an already-anchored session to a subdirectory or unrelated external path.
 */
export async function recordActiveConversationContext(options: {
  conversationId: string;
  lastUserInput?: string;
  cwd?: string;
  workspacePaths?: string[];
  primaryWorkspace?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<void>
{
  const conversationId = options.conversationId.trim();
  if (!conversationId)
  {
    return;
  }
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const now = Date.now();
  const explicitRaw: string[] = [];
  if (options.primaryWorkspace?.trim())
  {
    explicitRaw.push(options.primaryWorkspace.trim());
  }
  for (const wp of options.workspacePaths ?? [])
  {
    if (typeof wp === "string" && wp.trim())
    {
      explicitRaw.push(wp.trim());
    }
  }
  const allRaw = [...explicitRaw];
  if (options.cwd?.trim())
  {
    allRaw.push(options.cwd.trim());
  }

  const canonicalizeValid = (list: string[]): string[] =>
  {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of list)
    {
      if (!path.isAbsolute(item)) continue;
      const canon = canonicalizeDirSync(item);
      const key = normalizePathForCmp(canon);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(canon);
    }
    const nonHome = out.filter((p) => detectNonWorkspaceCwd(env, p) === null);
    return nonHome.length > 0 ? nonHome : out;
  };

  const explicitRoots = canonicalizeValid(explicitRaw);
  const allCandidates = canonicalizeValid(allRaw);

  await withWorkspaceLock("__active_conversations__", async () =>
  {
    const data = await readActiveConversationFile(storeRoot);
    data.byConversation = data.byConversation ?? {};
    const prevLatest = data.latest;
    const prevConv = data.byConversation[conversationId];

    // Preserve the initial title of the conversation once established.
    const resolveTitleFor = (prev?: ActiveConversationEntry): string =>
    {
      if (prev && prev.conversationId === conversationId && prev.title && !prev.title.startsWith("对话 "))
      {
        return prev.title;
      }
      return formatConversationTitle(conversationId, options.lastUserInput);
    };

    const existingValidRoots = Object.values(data.byWorkspace)
      .map((e) => e.workspacePath)
      .filter((p): p is string => typeof p === "string" && p.length > 0 && isValidProjectRoot(p, env));

    let primaryWs: string | undefined;
    if (prevConv?.workspacePath && isValidProjectRoot(prevConv.workspacePath, env))
    {
      // Keep the session's anchored root; only promote if a strictly shallower explicit root appears.
      const prevCanon = canonicalizeDirSync(prevConv.workspacePath);
      const promoted = findShallowestStrictAncestor(prevCanon, explicitRoots, env);
      primaryWs = promoted ?? prevCanon;
    }
    else
    {
      const picked = explicitRoots[0] ?? allCandidates[0];
      if (picked)
      {
        const promoted = isValidProjectRoot(picked, env)
          ? findShallowestStrictAncestor(picked, existingValidRoots, env)
          : null;
        primaryWs = promoted ?? picked;
      }
    }

    const latestEntry: ActiveConversationEntry = {
      conversationId,
      title: resolveTitleFor(prevConv ?? prevLatest),
      ...(options.lastUserInput?.trim()
        ? { lastUserInput: options.lastUserInput.trim().slice(0, 240) }
        : prevConv?.lastUserInput
          ? { lastUserInput: prevConv.lastUserInput }
          : {}),
      ...(primaryWs ? { workspacePath: primaryWs } : {}),
      updatedAt: now,
    };
    data.latest = latestEntry;
    data.byConversation[conversationId] = latestEntry;

    if (primaryWs)
    {
      const wsId = computeWorkspaceId(primaryWs);
      const prev = data.byWorkspace[wsId];
      data.byWorkspace[wsId] = {
        ...latestEntry,
        title: resolveTitleFor(prev ?? prevConv),
      };

      // Remove stale byWorkspace entries that are strict subdirectories of primaryWs.
      for (const [k, v] of Object.entries(data.byWorkspace))
      {
        if (k !== wsId && v.workspacePath && isStrictSubdir(v.workspacePath, primaryWs))
        {
          delete data.byWorkspace[k];
        }
      }
    }

    // Prune stale entries older than 7 days.
    const cutoff = now - 7 * 24 * 60 * 60 * 1000;
    for (const [k, v] of Object.entries(data.byWorkspace))
    {
      if (v.updatedAt < cutoff)
      {
        delete data.byWorkspace[k];
      }
    }
    for (const [k, v] of Object.entries(data.byConversation))
    {
      if (v.updatedAt < cutoff)
      {
        delete data.byConversation[k];
      }
    }

    await atomicWriteFile(activeConversationsPath(storeRoot), JSON.stringify(data, null, 2));
  });
}

async function resolveActiveConversation(
  storeRoot: string,
  workspaceId: string,
  fallbackSummary?: string,
): Promise<{ conversationId: string; conversationTitle: string; userPrompt?: string }>
{
  const data = await readActiveConversationFile(storeRoot);
  const byWs = data.byWorkspace[workspaceId];
  const now = Date.now();
  if (byWs && byWs.conversationId)
  {
    return {
      conversationId: byWs.conversationId,
      conversationTitle: byWs.title || formatConversationTitle(byWs.conversationId, byWs.lastUserInput, fallbackSummary),
      ...(byWs.lastUserInput ? { userPrompt: byWs.lastUserInput } : {}),
    };
  }
  // Fallback to global latest only if very fresh (within 5 minutes).
  if (data.latest && data.latest.conversationId && now - data.latest.updatedAt <= 5 * 60 * 1000)
  {
    return {
      conversationId: data.latest.conversationId,
      conversationTitle: data.latest.title || formatConversationTitle(data.latest.conversationId, data.latest.lastUserInput, fallbackSummary),
      ...(data.latest.lastUserInput ? { userPrompt: data.latest.lastUserInput } : {}),
    };
  }
  return {
    conversationId: "default",
    conversationTitle: formatConversationTitle("default", undefined, fallbackSummary),
  };
}

async function findExistingAncestorWorkspaceRoot(
  storeRoot: string,
  targetDir: string,
  env: NodeJS.ProcessEnv,
): Promise<string | null>
{
  const wsParent = path.join(storeRoot, "workspaces");
  let ids: string[];
  try
  {
    ids = await fs.readdir(wsParent);
  }
  catch
  {
    return null;
  }
  const candidates: Array<{ workspacePath: string; updatedAt: number }> = [];
  for (const id of ids)
  {
    const st = await readWorkspaceState(storeRoot, id);
    if (st && st.workspacePath)
    {
      candidates.push({ workspacePath: st.workspacePath, updatedAt: st.updatedAt });
    }
  }
  return findShallowestAncestor(targetDir, candidates, env)?.workspacePath ?? null;
}

async function resolveTargetWorkspaceAndConversation(options: {
  storeRoot: string;
  baseWorkspacePath: string;
  conversationId?: string;
  conversationTitle?: string;
  userPrompt?: string;
  defaultWorkspaceRoot?: string;
  summary: string;
  env: NodeJS.ProcessEnv;
}): Promise<{
  workspacePath: string;
  conversationId: string;
  conversationTitle: string;
  userPrompt?: string;
}>
{
  const { storeRoot, env } = options;
  const canonicalBase = canonicalizeDirSync(options.baseWorkspacePath);
  const data = await readActiveConversationFile(storeRoot);
  const byWsEntries = Object.values(data.byWorkspace ?? {})
    .filter((e): e is ActiveConversationEntry & { workspacePath: string } => Boolean(e.workspacePath));
  const byConvEntries = Object.values(data.byConversation ?? {})
    .filter((e): e is ActiveConversationEntry & { workspacePath: string } => Boolean(e.workspacePath));
  const allActiveEntries = [...byConvEntries, ...byWsEntries];

  if (options.conversationId?.trim())
  {
    const cid = options.conversationId.trim();
    const anchored = data.byConversation?.[cid]?.workspacePath;
    let targetWs = canonicalBase;
    if (anchored && isValidProjectRoot(anchored, env))
    {
      const canonAnchored = canonicalizeDirSync(anchored);
      targetWs = isStrictSubdir(canonAnchored, canonicalBase) && isValidProjectRoot(canonicalBase, env)
        ? canonicalBase
        : canonAnchored;
    }
    else
    {
      const anc = findShallowestAncestor(canonicalBase, byWsEntries, env);
      if (anc)
      {
        targetWs = anc.workspacePath;
      }
    }
    return {
      workspacePath: targetWs,
      conversationId: cid,
      conversationTitle:
        options.conversationTitle?.trim() ||
        formatConversationTitle(cid, options.userPrompt, options.summary),
      ...(options.userPrompt?.trim() ? { userPrompt: options.userPrompt.trim() } : {}),
    };
  }

  // 1) Shallowest active ancestor root containing canonicalBase (subdirectory of an active project).
  const activeAnc = findShallowestAncestor(canonicalBase, allActiveEntries, env);
  if (activeAnc)
  {
    const matchingEntry = allActiveEntries
      .filter((e) => normalizePathForCmp(canonicalizeDirSync(e.workspacePath)) === normalizePathForCmp(activeAnc.workspacePath))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (matchingEntry && matchingEntry.conversationId)
    {
      return {
        workspacePath: activeAnc.workspacePath,
        conversationId: matchingEntry.conversationId,
        conversationTitle:
          matchingEntry.title || formatConversationTitle(matchingEntry.conversationId, matchingEntry.lastUserInput, options.summary),
        ...(matchingEntry.lastUserInput ? { userPrompt: matchingEntry.lastUserInput } : {}),
      };
    }
    const wsId = computeWorkspaceId(activeAnc.workspacePath);
    const conv = await resolveActiveConversation(storeRoot, wsId, options.summary);
    return { workspacePath: activeAnc.workspacePath, ...conv };
  }

  // 2) Active session within the last 5 minutes: keep external edits inside the same main project.
  const now = Date.now();
  if (
    data.latest &&
    data.latest.conversationId &&
    data.latest.workspacePath &&
    isValidProjectRoot(data.latest.workspacePath, env) &&
    now - data.latest.updatedAt <= 5 * 60 * 1000
  )
  {
    return {
      workspacePath: canonicalizeDirSync(data.latest.workspacePath),
      conversationId: data.latest.conversationId,
      conversationTitle:
        data.latest.title || formatConversationTitle(data.latest.conversationId, data.latest.lastUserInput, options.summary),
      ...(data.latest.lastUserInput ? { userPrompt: data.latest.lastUserInput } : {}),
    };
  }

  // 3) MCP default workspace root when it is an ancestor of canonicalBase.
  if (options.defaultWorkspaceRoot?.trim() && isValidProjectRoot(options.defaultWorkspaceRoot, env))
  {
    const canonDefault = canonicalizeDirSync(options.defaultWorkspaceRoot);
    if (isSameOrSubdir(canonicalBase, canonDefault))
    {
      const conv = await resolveActiveConversation(storeRoot, computeWorkspaceId(canonDefault), options.summary);
      return { workspacePath: canonDefault, ...conv };
    }
  }

  // 4) Existing tracked workspace state that is an ancestor of canonicalBase.
  const trackedAnc = await findExistingAncestorWorkspaceRoot(storeRoot, canonicalBase, env);
  if (trackedAnc)
  {
    const conv = await resolveActiveConversation(storeRoot, computeWorkspaceId(trackedAnc), options.summary);
    return { workspacePath: trackedAnc, ...conv };
  }

  // 5) Fallback heuristic: outermost .uproject or .git (never climbing into $HOME / root).
  const fallbackWs = inferFallbackProjectRoot(canonicalBase, env);
  const conv = await resolveActiveConversation(storeRoot, computeWorkspaceId(fallbackWs), options.summary);
  return { workspacePath: fallbackWs, ...conv };
}

// The first batch identifies the turn even when prompts repeat or the host
// changes lastUserInput while answering a question.
function resolveTurnId(batches: BatchRecord[], conversationId: string, batchId: string): string
{
  for (let i = batches.length - 1; i >= 0; i--)
  {
    const prev = batches[i]!;
    if ((prev.conversationId || "default") !== conversationId) continue;
    if (prev.turnId && !prev.turnEnded) return prev.turnId;
    break;
  }
  return batchId;
}

export async function finishReviewTurn(
  conversationId: string,
  transcriptPath?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void>
{
  const storeRoot = resolveReviewStoreRoot(env);
  // A single turn may have edited several workspace roots, including explicit
  // apply_edits cwd values that aren't the host's default working directory.
  const ids = await fs.readdir(path.join(storeRoot, "workspaces")).catch(() => []);
  let timeline: Awaited<ReturnType<typeof readTurnTimeline>> | undefined;
  for (const id of ids)
  {
    await withWorkspaceLock(id, async () =>
    {
      const state = await readWorkspaceState(storeRoot, id);
      if (!state) return;
      const batches = state.batches.filter((b) => b.conversationId === conversationId);
      const last = batches.at(-1);
      if (!last?.turnId || last.turnEnded) return;
      timeline ??= await readTurnTimeline(transcriptPath);
      if (timeline.waiting) return;
      const turn = batches.filter((b) => b.turnId === last.turnId);
      // The first hook can still carry the prior turn's lastUserInput.
      const first = turn[0]!;
      const request = timeline.starts.filter((s) => s.timestamp <= first.timestamp).at(-1);
      if (request?.prompt) first.userPrompt = request.prompt;
      // Clearing a resolved file can remove the last batch but leave earlier ones.
      for (const batch of turn) batch.turnEnded = true;
      await writeWorkspaceState(storeRoot, state);
    });
  }
}

async function copyBlobBetweenWorkspaces(
  storeRoot: string,
  fromWsId: string,
  toWsId: string,
  hash: string | null,
): Promise<void>
{
  if (!hash || fromWsId === toWsId)
  {
    return;
  }
  const dest = blobFilePath(storeRoot, toWsId, hash);
  try
  {
    await fs.access(dest);
    return;
  }
  catch
  {
    // Copy below if missing.
  }
  const buf = await readBlob(storeRoot, fromWsId, hash);
  if (buf !== null)
  {
    await atomicWriteFile(dest, buf);
  }
}

async function withDualWorkspaceLocks<T>(idA: string, idB: string, fn: () => Promise<T>): Promise<T>
{
  if (idA === idB)
  {
    return withWorkspaceLock(idA, fn);
  }
  const [first, second] = [idA, idB].sort();
  return withWorkspaceLock(first!, () => withWorkspaceLock(second!, fn));
}

async function removeEmptyWorkspaceDir(storeRoot: string, workspaceId: string): Promise<void>
{
  const wsDir = workspaceDirPath(storeRoot, workspaceId);
  const blobsDir = workspaceBlobsDir(storeRoot, workspaceId);
  try
  {
    const blobFiles = await fs.readdir(blobsDir);
    for (const name of blobFiles)
    {
      await fs.unlink(path.join(blobsDir, name)).catch(() => {});
    }
    await fs.rmdir(blobsDir).catch(() => {});
  }
  catch
  {
    // Ignore missing blobs dir.
  }
  await fs.unlink(workspaceStatePath(storeRoot, workspaceId)).catch(() => {});
  await fs.rmdir(wsDir).catch(() => {});
}

function mergeTrackedFileIntoState(
  targetState: WorkspaceReviewState,
  relPath: string,
  absPath: string,
  incoming: TrackedFileState,
): void
{
  const existing = targetState.files[relPath];
  if (!existing)
  {
    targetState.files[relPath] = {
      ...incoming,
      relPath,
      absPath,
      batchIds: [...incoming.batchIds],
    };
    return;
  }
  const keepIncomingBaseline = incoming.firstTouchedAt < existing.firstTouchedAt;
  const keepIncomingLatest = incoming.lastTouchedAt >= existing.lastTouchedAt;
  const mergedBatchIds = new Set([...existing.batchIds, ...incoming.batchIds]);
  const status =
    existing.status === "pending" || incoming.status === "pending"
      ? "pending"
      : keepIncomingLatest
        ? incoming.status
        : existing.status;
  const reviewed =
    status === "pending"
      ? existing.reviewed && incoming.reviewed
      : true;

  targetState.files[relPath] = {
    relPath,
    absPath: keepIncomingLatest ? absPath : existing.absPath,
    status,
    reviewed,
    created: keepIncomingBaseline ? incoming.created : existing.created,
    baselineExisted: keepIncomingBaseline ? incoming.baselineExisted : existing.baselineExisted,
    baselineBlob: keepIncomingBaseline ? incoming.baselineBlob : existing.baselineBlob,
    baselineMode: keepIncomingBaseline ? incoming.baselineMode : existing.baselineMode,
    lastAfterBlob: keepIncomingLatest ? incoming.lastAfterBlob : existing.lastAfterBlob,
    firstTouchedAt: Math.min(existing.firstTouchedAt, incoming.firstTouchedAt),
    lastTouchedAt: Math.max(existing.lastTouchedAt, incoming.lastTouchedAt),
    editCount: existing.editCount + incoming.editCount,
    batchIds: [...mergedBatchIds],
  };
}

function matchBatchByTargets(
  state: WorkspaceReviewState,
  now: number,
  absTargets: Set<string>,
  relTargets: Set<string>,
): BatchRecord | undefined
{
  for (let i = state.batches.length - 1; i >= 0; i--)
  {
    const b = state.batches[i]!;
    if (now - b.timestamp > 30_000) break;
    if (b.conversationBound) continue;
    if (absTargets.size === 0 && relTargets.size === 0)
    {
      return b;
    }
    const overlap = b.files.some((f) =>
      absTargets.has(normalizePathForCmp(canonicalizeFilePathSync(f.absPath))) ||
      relTargets.has(toPosixPath(f.relPath).toLowerCase()),
    );
    if (overlap)
    {
      return b;
    }
  }
  return undefined;
}

/**
 * Authoritatively binds the most recent matching batch (including relocating across
 * workspaces when an edit landed in a temporary/child root before PostToolUse fired)
 * to the conversationId reported by Antigravity's PostToolUse hook.
 */
export async function bindLatestBatchToConversation(options: {
  workspacePath: string;
  conversationId: string;
  lastUserInput?: string;
  targetPaths?: string[];
  hookCallId?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; batchId?: string }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const conversationId = options.conversationId.trim();
  if (!conversationId)
  {
    return { ok: false };
  }

  const incomingWs = canonicalizeDirSync(options.workspacePath);
  const activeBefore = await readActiveConversationFile(storeRoot);
  const anchoredWs = activeBefore.byConversation?.[conversationId]?.workspacePath;
  let targetWorkspacePath = incomingWs;
  if (anchoredWs && isValidProjectRoot(anchoredWs, env))
  {
    const canonAnchored = canonicalizeDirSync(anchoredWs);
    targetWorkspacePath = isStrictSubdir(canonAnchored, incomingWs) && isValidProjectRoot(incomingWs, env)
      ? incomingWs
      : canonAnchored;
  }

  await recordActiveConversationContext({
    conversationId,
    lastUserInput: options.lastUserInput,
    cwd: targetWorkspacePath,
    primaryWorkspace: targetWorkspacePath,
    env,
  });

  const targetWorkspaceId = computeWorkspaceId(targetWorkspacePath);
  const absTargets = new Set<string>();
  const relTargets = new Set<string>();
  for (const p of options.targetPaths ?? [])
  {
    if (!p || !p.trim()) continue;
    const trimmed = p.trim();
    if (path.isAbsolute(trimmed))
    {
      const canonAbs = canonicalizeFilePathSync(trimmed);
      absTargets.add(normalizePathForCmp(canonAbs));
      const { relPath } = computeTrackedRelPath(targetWorkspacePath, canonAbs);
      relTargets.add(relPath.toLowerCase());
      const { relPath: incomingRel } = computeTrackedRelPath(incomingWs, canonAbs);
      relTargets.add(incomingRel.toLowerCase());
    }
    else
    {
      const relPosix = toPosixPath(trimmed).toLowerCase();
      relTargets.add(relPosix);
      absTargets.add(normalizePathForCmp(canonicalizeFilePathSync(path.resolve(incomingWs, trimmed))));
      absTargets.add(normalizePathForCmp(canonicalizeFilePathSync(path.resolve(targetWorkspacePath, trimmed))));
    }
  }

  const bindInState = (state: WorkspaceReviewState, matchedBatch: BatchRecord): void =>
  {
    const existingConvBatch = state.batches.find(
      (b) => b.conversationId === conversationId && b.conversationTitle && !b.conversationTitle.startsWith("对话 "),
    );
    const title =
      existingConvBatch?.conversationTitle ??
      formatConversationTitle(conversationId, options.lastUserInput, matchedBatch.summary);

    const previous = state.batches.slice(0, state.batches.indexOf(matchedBatch));
    matchedBatch.turnId = resolveTurnId(previous, conversationId, matchedBatch.batchId);
    matchedBatch.conversationId = conversationId;
    matchedBatch.conversationTitle = title;
    matchedBatch.conversationBound = true;
    if (options.hookCallId)
    {
      matchedBatch.hookCallId = options.hookCallId;
    }
    matchedBatch.userPrompt = options.lastUserInput?.trim().slice(0, 240) || undefined;
  };

  const now = Date.now();
  const inPrimary = await withWorkspaceLock(targetWorkspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, targetWorkspaceId);
    if (!state || state.batches.length === 0)
    {
      return null;
    }
    if (options.hookCallId)
    {
      const alreadyBound = state.batches.find((b) => b.hookCallId === options.hookCallId);
      if (alreadyBound)
      {
        return { ok: true, batchId: alreadyBound.batchId };
      }
    }
    const matchedBatch = matchBatchByTargets(state, now, absTargets, relTargets);
    if (!matchedBatch)
    {
      return null;
    }
    bindInState(state, matchedBatch);
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, batchId: matchedBatch.batchId };
  });

  if (inPrimary)
  {
    return inPrimary;
  }

  // Fallback: scan other workspaces in case the batch was written before PostToolUse
  // anchored it to targetWorkspacePath (e.g., concurrent sessions editing an external file).
  const wsParent = path.join(storeRoot, "workspaces");
  const allIds = await fs.readdir(wsParent).catch(() => [] as string[]);
  for (const sourceWorkspaceId of allIds)
  {
    if (sourceWorkspaceId === targetWorkspaceId) continue;
    const probe = await readWorkspaceState(storeRoot, sourceWorkspaceId);
    if (!probe || probe.batches.length === 0) continue;

    if (options.hookCallId)
    {
      const alreadyBound = probe.batches.find((b) => b.hookCallId === options.hookCallId);
      if (alreadyBound)
      {
        return { ok: true, batchId: alreadyBound.batchId };
      }
    }

    const candidate = matchBatchByTargets(probe, now, absTargets, relTargets);
    if (!candidate) continue;

    const relocated = await withDualWorkspaceLocks(sourceWorkspaceId, targetWorkspaceId, async () =>
    {
      const sourceState = await readWorkspaceState(storeRoot, sourceWorkspaceId);
      if (!sourceState) return null;
      if (options.hookCallId)
      {
        const already = sourceState.batches.find((b) => b.hookCallId === options.hookCallId);
        if (already) return { ok: true, batchId: already.batchId };
      }
      const batchIdx = sourceState.batches.findIndex((b) => b.batchId === candidate.batchId);
      if (batchIdx < 0) return null;
      const batch = sourceState.batches[batchIdx]!;
      if (batch.conversationBound) return null;

      const existingTarget = await readWorkspaceState(storeRoot, targetWorkspaceId);
      const targetState: WorkspaceReviewState = existingTarget ?? {
        version: 1,
        workspaceId: targetWorkspaceId,
        workspacePath: targetWorkspacePath,
        updatedAt: now,
        files: {},
        batches: [],
        comments: [],
      };
      targetState.workspacePath = targetWorkspacePath;

      const movedFiles: BatchFileEntry[] = [];
      for (const bf of batch.files)
      {
        await copyBlobBetweenWorkspaces(storeRoot, sourceWorkspaceId, targetWorkspaceId, bf.beforeBlob);
        await copyBlobBetweenWorkspaces(storeRoot, sourceWorkspaceId, targetWorkspaceId, bf.afterBlob);
        const { relPath: newRel } = computeTrackedRelPath(targetWorkspacePath, bf.absPath);
        movedFiles.push({ ...bf, relPath: newRel });

        const oldTracked = sourceState.files[bf.relPath];
        if (oldTracked)
        {
          await copyBlobBetweenWorkspaces(storeRoot, sourceWorkspaceId, targetWorkspaceId, oldTracked.baselineBlob);
          await copyBlobBetweenWorkspaces(storeRoot, sourceWorkspaceId, targetWorkspaceId, oldTracked.lastAfterBlob);
          const remainingIds = oldTracked.batchIds.filter((id) => id !== batch.batchId);
          mergeTrackedFileIntoState(targetState, newRel, bf.absPath, {
            ...oldTracked,
            batchIds: [batch.batchId],
            editCount: 1,
          });
          if (remainingIds.length === 0)
          {
            delete sourceState.files[bf.relPath];
          }
          else
          {
            oldTracked.batchIds = remainingIds;
          }
        }
      }

      const movedBatch: BatchRecord = { ...batch, files: movedFiles };
      if (!targetState.batches.some((b) => b.batchId === movedBatch.batchId))
      {
        targetState.batches.push(movedBatch);
        targetState.batches.sort((a, b) => a.timestamp - b.timestamp);
      }
      bindInState(targetState, movedBatch);
      if (targetState.batches.length > MAX_BATCHES_PER_WORKSPACE)
      {
        targetState.batches = targetState.batches.slice(targetState.batches.length - MAX_BATCHES_PER_WORKSPACE);
      }
      await writeWorkspaceState(storeRoot, targetState);

      sourceState.batches.splice(batchIdx, 1);
      if (sourceState.batches.length === 0 && Object.keys(sourceState.files).length === 0)
      {
        await removeEmptyWorkspaceDir(storeRoot, sourceWorkspaceId);
      }
      else
      {
        await writeWorkspaceState(storeRoot, sourceState);
      }

      return { ok: true, batchId: movedBatch.batchId };
    });

    if (relocated)
    {
      return relocated;
    }
  }

  return { ok: false };
}

async function atomicWriteFile(filePath: string, data: Buffer | string, mode?: number | null): Promise<void>
{
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`;
  try
  {
    await fs.writeFile(tmpPath, data);
    if (typeof mode === "number" && process.platform !== "win32")
    {
      try
      {
        await fs.chmod(tmpPath, mode);
      }
      catch
      {
        // Best-effort mode preservation.
      }
    }
    // Retry transient Windows EPERM/EACCES/EBUSY when another process momentarily reads state.json.
    for (let attempt = 0; ; attempt++)
    {
      try
      {
        await fs.rename(tmpPath, filePath);
        break;
      }
      catch (err)
      {
        const code = (err as NodeJS.ErrnoException).code;
        const retryable = process.platform === "win32" && (code === "EPERM" || code === "EACCES" || code === "EBUSY");
        if (!retryable || attempt >= 5)
        {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)));
      }
    }
  }
  catch (err)
  {
    try
    {
      await fs.unlink(tmpPath);
    }
    catch
    {
      // Ignore cleanup failure.
    }
    throw err;
  }
}

async function writeBlob(storeRoot: string, workspaceId: string, buf: Buffer): Promise<string>
{
  const hash = sha256Buffer(buf);
  const target = blobFilePath(storeRoot, workspaceId, hash);
  try
  {
    await fs.access(target);
    return hash;
  }
  catch
  {
    await atomicWriteFile(target, buf);
    return hash;
  }
}

async function readBlob(storeRoot: string, workspaceId: string, hash: string | null): Promise<Buffer | null>
{
  if (!hash)
  {
    return null;
  }
  try
  {
    return await fs.readFile(blobFilePath(storeRoot, workspaceId, hash));
  }
  catch
  {
    return null;
  }
}

async function readWorkspaceState(
  storeRoot: string,
  workspaceId: string,
): Promise<WorkspaceReviewState | null>
{
  try
  {
    const raw = await fs.readFile(workspaceStatePath(storeRoot, workspaceId), "utf8");
    const parsed = JSON.parse(raw) as WorkspaceReviewState;
    if (!parsed || parsed.version !== 1 || typeof parsed.workspacePath !== "string")
    {
      return null;
    }
    return parsed;
  }
  catch
  {
    return null;
  }
}

async function writeWorkspaceState(
  storeRoot: string,
  state: WorkspaceReviewState,
): Promise<void>
{
  state.updatedAt = Date.now();
  await atomicWriteFile(
    workspaceStatePath(storeRoot, state.workspaceId),
    JSON.stringify(state, null, 2),
  );
}

interface ParsedTextLines
{
  lines: string[];
  eol: "\r\n" | "\n";
  hasTrailingNewline: boolean;
  hasBom: boolean;
}

function parseTextLines(buf: Buffer): ParsedTextLines
{
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const raw = (hasBom ? buf.subarray(3) : buf).toString("utf8");
  const crlfCount = (raw.match(/\r\n/g) ?? []).length;
  const lfCount = (raw.match(/(?<!\r)\n/g) ?? []).length;
  const eol: "\r\n" | "\n" = crlfCount > lfCount ? "\r\n" : "\n";

  if (raw.length === 0)
  {
    return { lines: [], eol, hasTrailingNewline: false, hasBom };
  }

  const normalized = raw.replace(/\r\n/g, "\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  const stripped = hasTrailingNewline ? normalized.slice(0, -1) : normalized;
  const lines = stripped.split("\n");
  return { lines, eol, hasTrailingNewline, hasBom };
}

function serializeTextLines(
  lines: readonly string[],
  eol: "\r\n" | "\n",
  hasTrailingNewline: boolean,
  hasBom: boolean,
): Buffer
{
  let text = lines.join(eol);
  if (lines.length > 0 && hasTrailingNewline)
  {
    text += eol;
  }
  const body = Buffer.from(text, "utf8");
  return hasBom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
}

type EditOp =
  | { type: "equal"; oldIdx: number; newIdx: number }
  | { type: "del"; oldIdx: number }
  | { type: "add"; newIdx: number };

// Count-only callers need just the current frontier. Only the interactive diff
// saves the trace for reconstructing individual hunks.
export function findLineEditDistance(
  oldLines: readonly string[],
  newLines: readonly string[],
  prefix: number,
  suffix: number,
  trace?: Int32Array[],
): number | undefined
{
  const n = oldLines.length - prefix - suffix;
  const m = newLines.length - prefix - suffix;
  if (n + m > MAX_DIFF_LINES_FOR_MYERS || Math.abs(n - m) > MAX_MYERS_EDIT_DISTANCE) return undefined;
  const maxD = Math.min(n + m, MAX_MYERS_EDIT_DISTANCE);
  const v = new Int32Array(2 * maxD + 1);
  for (let d = 0; d <= maxD; d++)
  {
    trace?.push(v.slice());
    for (let k = -d; k <= d; k += 2)
    {
      const kIdx = k + maxD;
      let x: number;
      if (k === -d || (k !== d && (v[kIdx - 1] ?? 0) < (v[kIdx + 1] ?? 0)))
      {
        x = v[kIdx + 1] ?? 0;
      }
      else
      {
        x = (v[kIdx - 1] ?? 0) + 1;
      }
      let y = x - k;
      while (x < n && y < m && oldLines[prefix + x] === newLines[prefix + y])
      {
        x++;
        y++;
      }
      v[kIdx] = x;
      if (x >= n && y >= m) return d;
    }
  }
  return undefined;
}

/**
 * Computes exact line-level edit script via Myers O(ND) algorithm with
 * common prefix/suffix trimming and graceful fallback for massive diffs.
 */
function computeLineEditScript(
  oldLines: readonly string[],
  newLines: readonly string[],
): { ops: EditOp[]; truncated: boolean }
{
  const nTotal = oldLines.length;
  const mTotal = newLines.length;

  let prefix = 0;
  while (prefix < nTotal && prefix < mTotal && oldLines[prefix] === newLines[prefix])
  {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < nTotal - prefix &&
    suffix < mTotal - prefix &&
    oldLines[nTotal - 1 - suffix] === newLines[mTotal - 1 - suffix]
  )
  {
    suffix++;
  }

  const midOldStart = prefix;
  const midOldEnd = nTotal - suffix;
  const midNewStart = prefix;
  const midNewEnd = mTotal - suffix;

  const n = midOldEnd - midOldStart;
  const m = midNewEnd - midNewStart;

  const ops: EditOp[] = [];
  for (let i = 0; i < prefix; i++)
  {
    ops.push({ type: "equal", oldIdx: i, newIdx: i });
  }

  let truncated = false;

  if (n === 0 && m === 0)
  {
    // Identical middle.
  }
  else if (n === 0)
  {
    for (let j = 0; j < m; j++)
    {
      ops.push({ type: "add", newIdx: midNewStart + j });
    }
  }
  else if (m === 0)
  {
    for (let i = 0; i < n; i++)
    {
      ops.push({ type: "del", oldIdx: midOldStart + i });
    }
  }
  else
  {
    const trace: Int32Array[] = [];
    const foundD = findLineEditDistance(oldLines, newLines, prefix, suffix, trace);
    if (foundD === undefined)
    {
      truncated = true;
      for (let i = 0; i < n; i++)
      {
        ops.push({ type: "del", oldIdx: midOldStart + i });
      }
      for (let j = 0; j < m; j++)
      {
        ops.push({ type: "add", newIdx: midNewStart + j });
      }
    }
    else
    {
      const offset = Math.min(n + m, MAX_MYERS_EDIT_DISTANCE);
      const midOps: EditOp[] = [];
      let x = n;
      let y = m;
      for (let d = foundD; d > 0; d--)
      {
        const prevV = trace[d]!;
        const k = x - y;
        const kIdx = k + offset;
        let prevK: number;
        if (k === -d || (k !== d && (prevV[kIdx - 1] ?? 0) < (prevV[kIdx + 1] ?? 0)))
        {
          prevK = k + 1;
        }
        else
        {
          prevK = k - 1;
        }
        const prevX = prevV[prevK + offset] ?? 0;
        const prevY = prevX - prevK;

        while (x > prevX && y > prevY)
        {
          midOps.push({ type: "equal", oldIdx: midOldStart + x - 1, newIdx: midNewStart + y - 1 });
          x--;
          y--;
        }

        if (x === prevX)
        {
          midOps.push({ type: "add", newIdx: midNewStart + y - 1 });
          y--;
        }
        else
        {
          midOps.push({ type: "del", oldIdx: midOldStart + x - 1 });
          x--;
        }
      }
      while (x > 0 && y > 0)
      {
        midOps.push({ type: "equal", oldIdx: midOldStart + x - 1, newIdx: midNewStart + y - 1 });
        x--;
        y--;
      }
      midOps.reverse();
      ops.push(...midOps);
    }
  }

  for (let i = 0; i < suffix; i++)
  {
    ops.push({
      type: "equal",
      oldIdx: midOldEnd + i,
      newIdx: midNewEnd + i,
    });
  }

  return { ops, truncated };
}

export function buildUnifiedDiffHunks(
  oldLines: readonly string[],
  newLines: readonly string[],
  contextLines = 3,
): { hunks: DiffHunk[]; addedLines: number; deletedLines: number; truncated: boolean }
{
  const { ops, truncated } = computeLineEditScript(oldLines, newLines);
  let addedLines = 0;
  let deletedLines = 0;

  const changeIndices: number[] = [];
  for (let i = 0; i < ops.length; i++)
  {
    const op = ops[i]!;
    if (op.type === "add")
    {
      addedLines++;
      changeIndices.push(i);
    }
    else if (op.type === "del")
    {
      deletedLines++;
      changeIndices.push(i);
    }
  }

  if (changeIndices.length === 0)
  {
    return { hunks: [], addedLines: 0, deletedLines: 0, truncated };
  }

  // Group nearby changes into hunks separated by > 2 * contextLines equal lines.
  const ranges: Array<{ start: number; end: number }> = [];
  let curStart = Math.max(0, changeIndices[0]! - contextLines);
  let curEnd = Math.min(ops.length - 1, changeIndices[0]! + contextLines);

  for (let i = 1; i < changeIndices.length; i++)
  {
    const idx = changeIndices[i]!;
    const nextStart = Math.max(0, idx - contextLines);
    const nextEnd = Math.min(ops.length - 1, idx + contextLines);
    if (nextStart <= curEnd + 1)
    {
      curEnd = Math.max(curEnd, nextEnd);
    }
    else
    {
      ranges.push({ start: curStart, end: curEnd });
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  ranges.push({ start: curStart, end: curEnd });

  const hunks: DiffHunk[] = [];
  for (let hIdx = 0; hIdx < ranges.length; hIdx++)
  {
    const range = ranges[hIdx]!;
    const lines: DiffLine[] = [];
    let firstOld: number | null = null;
    let firstNew: number | null = null;
    let oldCount = 0;
    let newCount = 0;

    for (let i = range.start; i <= range.end; i++)
    {
      const op = ops[i]!;
      if (op.type === "equal")
      {
        const oldLine = op.oldIdx + 1;
        const newLine = op.newIdx + 1;
        if (firstOld === null) firstOld = oldLine;
        if (firstNew === null) firstNew = newLine;
        oldCount++;
        newCount++;
        lines.push({
          type: "context",
          oldLine,
          newLine,
          content: oldLines[op.oldIdx] ?? "",
        });
      }
      else if (op.type === "del")
      {
        const oldLine = op.oldIdx + 1;
        if (firstOld === null) firstOld = oldLine;
        oldCount++;
        lines.push({
          type: "del",
          oldLine,
          newLine: null,
          content: oldLines[op.oldIdx] ?? "",
        });
      }
      else
      {
        const newLine = op.newIdx + 1;
        if (firstNew === null) firstNew = newLine;
        newCount++;
        lines.push({
          type: "add",
          oldLine: null,
          newLine,
          content: newLines[op.newIdx] ?? "",
        });
      }
    }

    // Standard unified diff anchor calculation when one side has 0 lines in the hunk.
    let oldStart = firstOld ?? 0;
    let newStart = firstNew ?? 0;
    if (oldCount === 0)
    {
      let precedingOld = 0;
      for (let i = range.start - 1; i >= 0; i--)
      {
        const prevOp = ops[i]!;
        if (prevOp.type === "equal" || prevOp.type === "del")
        {
          precedingOld = prevOp.oldIdx + 1;
          break;
        }
      }
      oldStart = precedingOld;
    }
    if (newCount === 0)
    {
      let precedingNew = 0;
      for (let i = range.start - 1; i >= 0; i--)
      {
        const prevOp = ops[i]!;
        if (prevOp.type === "equal" || prevOp.type === "add")
        {
          precedingNew = prevOp.newIdx + 1;
          break;
        }
      }
      newStart = precedingNew;
    }

    const header = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`;
    hunks.push({
      index: hIdx,
      oldStart,
      oldCount,
      newStart,
      newCount,
      header,
      lines,
    });
  }

  return { hunks, addedLines, deletedLines, truncated };
}

function normalizePathForCmp(p: string): string
{
  return process.platform === "win32" || process.platform === "darwin"
    ? p.toLowerCase()
    : p;
}

function canonicalizeFilePathSync(filePath: string): string
{
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  const base = path.basename(resolved);
  if (!base || dir === resolved)
  {
    return resolved;
  }
  return path.join(canonicalizeDirSync(dir), base);
}

function isStrictSubdir(candidate: string, ancestor: string): boolean
{
  const canonCand = canonicalizeDirSync(candidate);
  const canonAnc = canonicalizeDirSync(ancestor);
  if (normalizePathForCmp(canonCand) === normalizePathForCmp(canonAnc))
  {
    return false;
  }
  return isSameOrSubdir(canonCand, canonAnc);
}

function isValidProjectRoot(dirPath: string, env: NodeJS.ProcessEnv): boolean
{
  if (!dirPath || !path.isAbsolute(dirPath))
  {
    return false;
  }
  const canon = canonicalizeDirSync(dirPath);
  return detectNonWorkspaceCwd(env, canon) === null;
}

function findShallowestAncestor(
  targetDir: string,
  candidates: readonly { workspacePath: string; updatedAt: number }[],
  env: NodeJS.ProcessEnv,
): { workspacePath: string; updatedAt: number } | null
{
  const canonTarget = canonicalizeDirSync(targetDir);
  let best: { workspacePath: string; updatedAt: number; len: number } | null = null;
  for (const cand of candidates)
  {
    if (!isValidProjectRoot(cand.workspacePath, env)) continue;
    const canonCand = canonicalizeDirSync(cand.workspacePath);
    if (!isSameOrSubdir(canonTarget, canonCand)) continue;
    const len = canonCand.length;
    if (!best || len < best.len || (len === best.len && cand.updatedAt > best.updatedAt))
    {
      best = { workspacePath: canonCand, updatedAt: cand.updatedAt, len };
    }
  }
  return best ? { workspacePath: best.workspacePath, updatedAt: best.updatedAt } : null;
}

function findShallowestStrictAncestor(
  targetDir: string,
  candidates: readonly string[],
  env: NodeJS.ProcessEnv,
): string | null
{
  const canonTarget = canonicalizeDirSync(targetDir);
  let best: string | null = null;
  for (const cand of candidates)
  {
    if (!isValidProjectRoot(cand, env)) continue;
    const canonCand = canonicalizeDirSync(cand);
    if (!isStrictSubdir(canonTarget, canonCand)) continue;
    if (!best || canonCand.length < best.length)
    {
      best = canonCand;
    }
  }
  return best;
}

// Tracked external files may be reverted too, while still blocking filesystem roots and .git internals.
function isSafeRevertTarget(absPath: string): boolean
{
  if (!absPath || !path.isAbsolute(absPath))
  {
    return false;
  }
  const canon = canonicalizeFilePathSync(absPath);
  if (path.parse(canon).root === canon)
  {
    return false;
  }
  const segments = toPosixPath(canon).split("/");
  if (segments.includes(".git"))
  {
    return false;
  }
  return true;
}

function computeTrackedRelPath(
  workspacePath: string,
  absPath: string,
): { relPath: string; external: boolean }
{
  const canonRoot = canonicalizeDirSync(workspacePath);
  const canonTarget = canonicalizeFilePathSync(absPath);
  const rel = path.relative(normalizePathForCmp(canonRoot), normalizePathForCmp(canonTarget));
  if (rel && rel !== "." && !rel.startsWith("..") && !path.isAbsolute(rel))
  {
    // Recompute without lowercasing so original path casing is preserved on Windows/macOS.
    const exactRel = path.relative(canonRoot, canonTarget);
    return { relPath: toPosixPath(exactRel), external: false };
  }
  return { relPath: toPosixPath(canonTarget), external: true };
}

function hasUprojectFile(dirPath: string): boolean
{
  try
  {
    const entries = readdirSync(dirPath, { withFileTypes: true });
    return entries.some((e) => e.isFile() && e.name.toLowerCase().endsWith(".uproject"));
  }
  catch
  {
    return false;
  }
}

// Fallback when neither host workspacePaths nor MCP defaultWorkspaceRoot is available:
// walk upward looking for the outermost .uproject or .git without climbing into $HOME or root.
function inferFallbackProjectRoot(dirPath: string, env: NodeJS.ProcessEnv): string
{
  const startDir = canonicalizeDirSync(dirPath);
  if (detectNonWorkspaceCwd(env, startDir) !== null)
  {
    return startDir;
  }
  let cur = startDir;
  let foundUproject: string | null = null;
  let foundGit: string | null = null;
  for (let depth = 0; depth < 32; depth++)
  {
    if (detectNonWorkspaceCwd(env, cur) !== null) break;
    if (hasUprojectFile(cur))
    {
      foundUproject = cur;
    }
    try
    {
      if (existsSync(path.join(cur, ".git")))
      {
        foundGit = cur;
      }
    }
    catch
    {
      // Ignore inaccessible ancestor directories.
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return foundUproject ?? foundGit ?? startDir;
}

function isExternalToWorkspace(workspacePath: string, absPath: string): boolean
{
  const canonRoot = canonicalizeDirSync(workspacePath);
  const canonTarget = canonicalizeFilePathSync(absPath);
  const rel = path.relative(normalizePathForCmp(canonRoot), normalizePathForCmp(canonTarget));
  return !rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel);
}

/**
 * Records a committed apply_edits batch into the workspace's persistent review store.
 * Anchors subdirectories and external edits to the session's primary project root.
 */
export async function recordApplyEditsBatch(options: {
  workspacePath: string;
  writes: RecordedApplyWrite[];
  summary: string;
  verifyStatus?: string;
  source?: EditSource;
  conversationId?: string;
  conversationTitle?: string;
  userPrompt?: string;
  hookCallId?: string;
  defaultWorkspaceRoot?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{
  workspaceId: string;
  workspacePath: string;
  batchId: string;
  reviewUrl: string;
  conversationId: string;
  conversationTitle: string;
  pendingCount: number;
  changedFiles: Array<{ relPath: string; absPath: string; created: boolean; lineDelta: number }>;
}>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const resolved = await resolveTargetWorkspaceAndConversation({
    storeRoot,
    baseWorkspacePath: options.workspacePath,
    conversationId: options.conversationId,
    conversationTitle: options.conversationTitle,
    userPrompt: options.userPrompt,
    defaultWorkspaceRoot: options.defaultWorkspaceRoot,
    summary: options.summary,
    env,
  });
  const workspacePath = resolved.workspacePath;
  const workspaceId = computeWorkspaceId(workspacePath);

  return withWorkspaceLock(workspaceId, async () =>
  {
    const now = Date.now();
    const existing = await readWorkspaceState(storeRoot, workspaceId);
    const state: WorkspaceReviewState = existing ?? {
      version: 1,
      workspaceId,
      workspacePath,
      updatedAt: now,
      files: {},
      batches: [],
      comments: [],
    };
    state.workspacePath = workspacePath;

    // Keep the first meaningful title for this conversation across multiple batches.
    const priorSameConv = state.batches.find(
      (b) =>
        b.conversationId === resolved.conversationId &&
        b.conversationTitle &&
        !b.conversationTitle.startsWith("对话 "),
    );
    const conversationId = resolved.conversationId;
    const conversationTitle = priorSameConv?.conversationTitle ?? resolved.conversationTitle;

    const batchId = `b_${now.toString(36)}_${randomBytes(3).toString("hex")}`;
    const batchFiles: BatchFileEntry[] = [];
    const changedFiles: Array<{ relPath: string; absPath: string; created: boolean; lineDelta: number }> = [];

    for (const w of options.writes)
    {
      const canonAbs = canonicalizeFilePathSync(w.absPath);
      const { relPath } = computeTrackedRelPath(workspacePath, canonAbs);
      const beforeBlob = w.existed && w.originalBuffer !== null
        ? await writeBlob(storeRoot, workspaceId, w.originalBuffer)
        : null;
      const afterBlob = await writeBlob(storeRoot, workspaceId, w.newBuffer);

      batchFiles.push({
        relPath,
        absPath: canonAbs,
        created: w.created,
        beforeExisted: w.existed,
        beforeBlob,
        afterBlob,
        hunkCount: w.hunkCount,
        lineDelta: w.lineDelta,
      });

      changedFiles.push({
        relPath,
        absPath: canonAbs,
        created: w.created,
        lineDelta: w.lineDelta,
      });

      const prevFile = state.files[relPath];
      if (!prevFile || prevFile.status !== "pending")
      {
        // Start a fresh review cycle for this file using pre-edit content as baseline.
        state.files[relPath] = {
          relPath,
          absPath: canonAbs,
          status: "pending",
          reviewed: false,
          created: w.created,
          baselineExisted: w.existed,
          baselineBlob: beforeBlob,
          baselineMode: w.originalMode,
          lastAfterBlob: afterBlob,
          firstTouchedAt: now,
          lastTouchedAt: now,
          editCount: 1,
          batchIds: [batchId],
        };
      }
      else
      {
        // Keep original baseline for cumulative diff, reset reviewed because new edits arrived.
        prevFile.absPath = canonAbs;
        prevFile.lastAfterBlob = afterBlob;
        prevFile.lastTouchedAt = now;
        prevFile.editCount += 1;
        prevFile.reviewed = false;
        if (!prevFile.batchIds.includes(batchId))
        {
          prevFile.batchIds.push(batchId);
        }
      }
    }

    state.batches.push({
      batchId,
      turnId: resolveTurnId(state.batches, conversationId, batchId),
      timestamp: now,
      summary: options.summary,
      ...(options.verifyStatus ? { verifyStatus: options.verifyStatus } : {}),
      source: options.source ?? "fast",
      conversationId,
      conversationTitle,
      ...(resolved.userPrompt ? { userPrompt: resolved.userPrompt } : {}),
      ...(options.conversationId?.trim() ? { conversationBound: true } : {}),
      ...(options.hookCallId ? { hookCallId: options.hookCallId } : {}),
      files: batchFiles,
    });

    if (state.batches.length > MAX_BATCHES_PER_WORKSPACE)
    {
      state.batches = state.batches.slice(state.batches.length - MAX_BATCHES_PER_WORKSPACE);
    }

    await writeWorkspaceState(storeRoot, state);

    // Run storage pruning periodically and await it so no open state.json handle lingers
    // on Windows to race with a subsequent PostToolUse review-hook process.
    if (state.batches.length >= 20 && state.batches.length % 10 === 0)
    {
      await pruneStorageIfNeeded(storeRoot, getMaxStoreBytes(env)).catch(() =>
      {
        // Non-fatal maintenance error.
      });
    }

    const pendingCount = Object.values(state.files).filter((f) => f.status === "pending").length;
    return {
      workspaceId,
      workspacePath,
      batchId,
      // PostToolUse can still correct the conversation and turn. The batch ID is stable.
      reviewUrl: `sidecar://agy-fast/review/?auto_open=false&batchId=${batchId}`,
      conversationId,
      conversationTitle,
      pendingCount,
      changedFiles,
    };
  });
}

const consolidationFingerprints = new Map<string, string>();

// Re-assign turnIds for a conversation whose batches were merged from multiple legacy
// child workspaces so a single dialogue turn is never split across directory entries.
async function unifyMergedConversationTurns(
  batches: BatchRecord[],
  batchOriginWs: Map<string, string>,
  env: NodeJS.ProcessEnv,
): Promise<void>
{
  const byConv = new Map<string, BatchRecord[]>();
  for (const b of batches)
  {
    const cid = b.conversationId || "default";
    const list = byConv.get(cid) ?? [];
    list.push(b);
    byConv.set(cid, list);
  }

  for (const [cid, convBatches] of byConv)
  {
    const origins = new Set(convBatches.map((b) => batchOriginWs.get(b.batchId) ?? ""));
    if (origins.size <= 1 || convBatches.length <= 1) continue;

    convBatches.sort((a, b) => a.timestamp - b.timestamp);
    const starts = await legacyTurnStarts(cid, env);
    if (starts.length > 0)
    {
      let currentTurnId = convBatches[0]!.batchId;
      let startIdx = -1;
      for (const b of convBatches)
      {
        while (startIdx + 1 < starts.length && starts[startIdx + 1]!.timestamp <= b.timestamp)
        {
          startIdx++;
          currentTurnId = b.batchId;
        }
        b.turnId = currentTurnId;
        const prompt = starts[startIdx]?.prompt;
        if (prompt && b.batchId === currentTurnId)
        {
          b.userPrompt = prompt;
        }
      }
      continue;
    }

    // Without transcript history, merge overlapping or unended (origin, turnId) groups into
    // one turn anchored at the earliest batchId of the merged span.
    let currentTurnId = convBatches[0]!.batchId;
    let prevEnded = Boolean(convBatches[0]!.turnEnded);
    const originTurnMap = new Map<string, string>();
    for (let i = 0; i < convBatches.length; i++)
    {
      const b = convBatches[i]!;
      const originKey = `${batchOriginWs.get(b.batchId) ?? ""}:${b.turnId ?? b.batchId}`;
      const mapped = originTurnMap.get(originKey);
      if (i > 0 && !mapped && prevEnded)
      {
        currentTurnId = b.batchId;
      }
      else if (mapped)
      {
        currentTurnId = mapped;
      }
      originTurnMap.set(originKey, currentTurnId);
      b.turnId = currentTurnId;
      prevEnded = Boolean(b.turnEnded);
    }
  }
}

/**
 * Automatically merges legacy child-directory workspace stores into their shallowest
 * ancestor project store and cleans stale child entries from active-conversations.json.
 */
async function consolidateFragmentedWorkspaces(
  storeRoot: string,
  env: NodeJS.ProcessEnv,
): Promise<void>
{
  const wsParent = path.join(storeRoot, "workspaces");
  const wsIds = await fs.readdir(wsParent).catch(() => [] as string[]);
  if (wsIds.length === 0)
  {
    return;
  }
  const activeStat = await fs.stat(activeConversationsPath(storeRoot)).catch(() => null);
  const fingerprint = `${[...wsIds].sort().join(",")}|${activeStat?.mtimeMs ?? 0}`;
  if (consolidationFingerprints.get(storeRoot) === fingerprint)
  {
    return;
  }

  await withWorkspaceLock("__consolidate__", async () =>
  {
    const currentIds = await fs.readdir(wsParent).catch(() => [] as string[]);
    const states: WorkspaceReviewState[] = [];
    for (const id of currentIds)
    {
      const st = await readWorkspaceState(storeRoot, id);
      if (st && st.workspacePath)
      {
        states.push(st);
      }
    }
    const activeData = await readActiveConversationFile(storeRoot);
    const activeWsPaths = Object.values(activeData.byWorkspace ?? {})
      .map((e) => e.workspacePath)
      .filter((p): p is string => typeof p === "string" && p.length > 0 && isValidProjectRoot(p, env));
    const activeConvPaths = Object.values(activeData.byConversation ?? {})
      .map((e) => e.workspacePath)
      .filter((p): p is string => typeof p === "string" && p.length > 0 && isValidProjectRoot(p, env));
    const statePaths = states
      .map((s) => s.workspacePath)
      .filter((p) => isValidProjectRoot(p, env));

    const allValidRoots = [...new Set([...statePaths, ...activeWsPaths, ...activeConvPaths])];
    const childrenByParent = new Map<string, { parentPath: string; children: WorkspaceReviewState[] }>();
    for (const st of states)
    {
      if (!isValidProjectRoot(st.workspacePath, env)) continue;
      const parentPath = findShallowestStrictAncestor(st.workspacePath, allValidRoots, env);
      if (!parentPath) continue;
      const parentId = computeWorkspaceId(parentPath);
      if (parentId === st.workspaceId) continue;
      const group = childrenByParent.get(parentId) ?? { parentPath, children: [] };
      group.children.push(st);
      childrenByParent.set(parentId, group);
    }

    for (const [parentId, { parentPath, children }] of childrenByParent)
    {
      const childIds = children.map((c) => c.workspaceId).sort();
      const lockIds = [parentId, ...childIds].sort();
      const runWithLocks = async (idx: number): Promise<void> =>
      {
        if (idx >= lockIds.length)
        {
          const existingParent = await readWorkspaceState(storeRoot, parentId);
          const parentState: WorkspaceReviewState = existingParent ?? {
            version: 1,
            workspaceId: parentId,
            workspacePath: parentPath,
            updatedAt: Date.now(),
            files: {},
            batches: [],
            comments: [],
          };
          parentState.workspacePath = parentPath;

          const batchOriginWs = new Map<string, string>();
          const batchById = new Map<string, BatchRecord>();
          for (const b of parentState.batches)
          {
            batchOriginWs.set(b.batchId, parentId);
            batchById.set(b.batchId, b);
          }

          // Re-root existing parent files/comments too in case any path casing differs.
          const commentById = new Map<string, ReviewComment>();
          for (const c of parentState.comments)
          {
            commentById.set(c.id, c);
          }

          const mergedChildren: WorkspaceReviewState[] = [];
          for (const childRef of children)
          {
            const child = await readWorkspaceState(storeRoot, childRef.workspaceId);
            if (!child) continue;
            mergedChildren.push(child);

            // Copy all blobs from child to parent before rewriting parent state.
            const childBlobsDir = workspaceBlobsDir(storeRoot, child.workspaceId);
            const blobNames = await fs.readdir(childBlobsDir).catch(() => [] as string[]);
            for (const name of blobNames)
            {
              if (!name.endsWith(".bin")) continue;
              const hash = name.slice(0, -4);
              await copyBlobBetweenWorkspaces(storeRoot, child.workspaceId, parentId, hash);
            }

            // Merge batches with relPaths recomputed relative to parentPath.
            for (const b of child.batches)
            {
              if (batchById.has(b.batchId)) continue;
              const remappedFiles = b.files.map((f) =>
              {
                const canonAbs = canonicalizeFilePathSync(f.absPath);
                const { relPath } = computeTrackedRelPath(parentPath, canonAbs);
                return { ...f, absPath: canonAbs, relPath };
              });
              const remappedBatch: BatchRecord = { ...b, files: remappedFiles };
              batchOriginWs.set(remappedBatch.batchId, child.workspaceId);
              batchById.set(remappedBatch.batchId, remappedBatch);
            }

            // Merge tracked files.
            for (const file of Object.values(child.files))
            {
              const canonAbs = canonicalizeFilePathSync(file.absPath);
              const { relPath } = computeTrackedRelPath(parentPath, canonAbs);
              mergeTrackedFileIntoState(parentState, relPath, canonAbs, file);
            }

            // Merge comments deduplicated by id.
            for (const c of child.comments)
            {
              if (commentById.has(c.id)) continue;
              const absCandidate = path.isAbsolute(c.relPath)
                ? c.relPath
                : path.resolve(child.workspacePath, c.relPath);
              const { relPath } = computeTrackedRelPath(parentPath, absCandidate);
              commentById.set(c.id, { ...c, relPath });
            }

            if (child.reportedByConversation)
            {
              parentState.reportedByConversation = parentState.reportedByConversation ?? {};
              for (const [cid, batchId] of Object.entries(child.reportedByConversation))
              {
                if (!parentState.reportedByConversation[cid])
                {
                  parentState.reportedByConversation[cid] = batchId;
                }
              }
            }
          }

          const allBatches = [...batchById.values()].sort((a, b) => a.timestamp - b.timestamp);
          await unifyMergedConversationTurns(allBatches, batchOriginWs, env);
          parentState.batches = allBatches.length > MAX_BATCHES_PER_WORKSPACE
            ? allBatches.slice(allBatches.length - MAX_BATCHES_PER_WORKSPACE)
            : allBatches;
          parentState.comments = [...commentById.values()];

          await writeWorkspaceState(storeRoot, parentState);

          for (const child of mergedChildren)
          {
            await removeEmptyWorkspaceDir(storeRoot, child.workspaceId);
          }
          return;
        }
        await withWorkspaceLock(lockIds[idx]!, () => runWithLocks(idx + 1));
      };
      await runWithLocks(0);
    }

    // Clean stale subdirectory entries in active-conversations.json and backfill byConversation.
    await withWorkspaceLock("__active_conversations__", async () =>
    {
      const data = await readActiveConversationFile(storeRoot);
      data.byConversation = data.byConversation ?? {};
      let dirty = false;

      const wsRootCandidates = [
        ...Object.values(data.byWorkspace).map((e) => e.workspacePath).filter((p): p is string => typeof p === "string" && p.length > 0 && isValidProjectRoot(p, env)),
        ...allValidRoots,
      ];

      for (const [k, entry] of Object.entries(data.byWorkspace))
      {
        if (!entry.workspacePath || !isValidProjectRoot(entry.workspacePath, env)) continue;
        const anc = findShallowestStrictAncestor(entry.workspacePath, wsRootCandidates, env);
        if (anc)
        {
          const ancId = computeWorkspaceId(anc);
          const existing = data.byWorkspace[ancId];
          if (!existing || entry.updatedAt > existing.updatedAt)
          {
            data.byWorkspace[ancId] = {
              ...entry,
              title: existing?.title && !existing.title.startsWith("对话 ") ? existing.title : entry.title,
              workspacePath: anc,
            };
          }
          delete data.byWorkspace[k];
          dirty = true;
        }
      }

      for (const entry of Object.values(data.byWorkspace))
      {
        if (!entry.conversationId || !entry.workspacePath) continue;
        const existingConv = data.byConversation[entry.conversationId];
        if (!existingConv || (existingConv.workspacePath && isStrictSubdir(existingConv.workspacePath, entry.workspacePath)))
        {
          data.byConversation[entry.conversationId] = entry;
          dirty = true;
        }
      }

      if (data.latest?.workspacePath && isValidProjectRoot(data.latest.workspacePath, env))
      {
        const anc = findShallowestStrictAncestor(data.latest.workspacePath, wsRootCandidates, env);
        if (anc)
        {
          data.latest = { ...data.latest, workspacePath: anc };
          dirty = true;
        }
      }

      if (dirty)
      {
        await atomicWriteFile(activeConversationsPath(storeRoot), JSON.stringify(data, null, 2));
      }
    });

    const finalIds = await fs.readdir(wsParent).catch(() => [] as string[]);
    const finalStat = await fs.stat(activeConversationsPath(storeRoot)).catch(() => null);
    consolidationFingerprints.set(storeRoot, `${[...finalIds].sort().join(",")}|${finalStat?.mtimeMs ?? 0}`);
  });
}

export async function listTrackedWorkspaces(
  env: NodeJS.ProcessEnv = process.env,
): Promise<WorkspaceSummary[]>
{
  const storeRoot = resolveReviewStoreRoot(env);
  await consolidateFragmentedWorkspaces(storeRoot, env);
  const wsParent = path.join(storeRoot, "workspaces");
  let entries: string[];
  try
  {
    entries = await fs.readdir(wsParent);
  }
  catch
  {
    return [];
  }

  const summaries: WorkspaceSummary[] = [];
  for (const id of entries)
  {
    const state = await readWorkspaceState(storeRoot, id);
    if (!state) continue;
    const files = Object.values(state.files);
    const pendingFiles = files.filter((f) => f.status === "pending");
    summaries.push({
      workspaceId: state.workspaceId,
      workspacePath: state.workspacePath,
      updatedAt: state.updatedAt,
      pendingCount: pendingFiles.length,
      reviewedCount: pendingFiles.filter((f) => f.reviewed).length,
      acceptedCount: files.filter((f) => f.status === "accepted").length,
      commentCount: state.comments.length,
      batchCount: state.batches.length,
    });
  }

  summaries.sort((a, b) => b.updatedAt - a.updatedAt);
  return summaries;
}

async function computeQuickLineDelta(
  oldBuf: Buffer | null,
  newBuf: Buffer | null,
): Promise<{ addedLines: number; deletedLines: number }>
{
  if (
    (oldBuf && isLikelyBinary(oldBuf)) ||
    (newBuf && isLikelyBinary(newBuf))
  )
  {
    return { addedLines: 0, deletedLines: 0 };
  }
  const oldLines = oldBuf ? parseTextLines(oldBuf).lines : [];
  const newLines = newBuf ? parseTextLines(newBuf).lines : [];
  const { addedLines, deletedLines } = buildUnifiedDiffHunks(oldLines, newLines, 0);
  return { addedLines, deletedLines };
}

export async function getWorkspaceStateView(
  workspaceId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<WorkspaceStateView | null>
{
  const storeRoot = resolveReviewStoreRoot(env);
  const state = await readWorkspaceState(storeRoot, workspaceId);
  if (!state)
  {
    return null;
  }

  const commentCounts = new Map<string, number>();
  for (const c of state.comments)
  {
    commentCounts.set(c.relPath, (commentCounts.get(c.relPath) ?? 0) + 1);
  }

  const diskBufCache = new Map<string, { buf: Buffer | null; deletedOnDisk: boolean }>();
  const readDiskCached = async (absPath: string): Promise<{ buf: Buffer | null; deletedOnDisk: boolean }> =>
  {
    const cached = diskBufCache.get(absPath);
    if (cached) return cached;
    try
    {
      const buf = await fs.readFile(absPath);
      const entry = { buf, deletedOnDisk: false };
      diskBufCache.set(absPath, entry);
      return entry;
    }
    catch
    {
      const entry = { buf: null, deletedOnDisk: true };
      diskBufCache.set(absPath, entry);
      return entry;
    }
  };

  const fileSources = new Map<string, Set<EditSource>>();
  for (const b of state.batches)
  {
    const src: EditSource = b.source === "native" ? "native" : "fast";
    for (const f of b.files)
    {
      let set = fileSources.get(f.relPath);
      if (!set)
      {
        set = new Set();
        fileSources.set(f.relPath, set);
      }
      set.add(src);
    }
  }
  const resolveMergedSource = (set?: Set<EditSource>): MergedEditSource =>
  {
    if (!set || set.size === 0) return "fast";
    if (set.size > 1) return "mixed";
    return set.has("native") ? "native" : "fast";
  };

  const fileSummaryMap = new Map<string, WorkspaceFileSummary>();
  const fileSummaries: WorkspaceFileSummary[] = [];
  for (const file of Object.values(state.files))
  {
    const { buf: currentBuf, deletedOnDisk } = await readDiskCached(file.absPath);

    const currentHash = currentBuf ? sha256Buffer(currentBuf) : null;
    const externallyModified =
      file.status === "pending" &&
      !deletedOnDisk &&
      currentHash !== null &&
      currentHash !== file.lastAfterBlob;

    let addedLines = 0;
    let deletedLines = 0;
    if (file.status === "pending")
    {
      const baseBuf = await readBlob(storeRoot, workspaceId, file.baselineBlob);
      const stats = await computeQuickLineDelta(baseBuf, currentBuf);
      addedLines = stats.addedLines;
      deletedLines = stats.deletedLines;
    }

    const summary: WorkspaceFileSummary = {
      relPath: file.relPath,
      absPath: file.absPath,
      status: file.status,
      reviewed: file.reviewed,
      created: file.created,
      external: isExternalToWorkspace(state.workspacePath, file.absPath),
      source: resolveMergedSource(fileSources.get(file.relPath)),
      externallyModified,
      deletedOnDisk,
      addedLines,
      deletedLines,
      editCount: file.editCount,
      lastTouchedAt: file.lastTouchedAt,
      commentCount: commentCounts.get(file.relPath) ?? 0,
    };
    fileSummaries.push(summary);
    fileSummaryMap.set(file.relPath, summary);
  }

  // Sort: pending first (unreviewed before reviewed), then most recently touched.
  fileSummaries.sort((a, b) =>
  {
    const rank = (s: WorkspaceFileSummary["status"]): number =>
      s === "pending" ? 0 : s === "accepted" ? 1 : 2;
    const rDiff = rank(a.status) - rank(b.status);
    if (rDiff !== 0) return rDiff;
    if (a.status === "pending" && a.reviewed !== b.reviewed)
    {
      return a.reviewed ? 1 : -1;
    }
    return b.lastTouchedAt - a.lastTouchedAt;
  });

  await groupLegacyBatches(state.batches, env);
  const summarize = async (batches: BatchRecord[], title: string, perTurn: boolean): Promise<ReviewSummary> =>
  {
    const ranges = collectFileRanges(state, batches, perTurn);
    const convFiles: ConversationFileSummary[] = [];
    for (const { first, last, sources, editCount, lastTouchedAt, isLiveLatest, reverted } of ranges.values())
    {
      const tracked = fileSummaryMap.get(last.relPath);
      const oldBuf = await readBlob(storeRoot, workspaceId, first.beforeBlob);
      let newBuf: Buffer | null = null;
      let deletedOnDisk = false;
      if (isLiveLatest)
      {
        const disk = await readDiskCached(last.absPath);
        newBuf = disk.buf;
        deletedOnDisk = disk.deletedOnDisk;
      }
      else
      {
        newBuf = await readBlob(storeRoot, workspaceId, last.afterBlob);
      }
      const stats = await computeQuickLineDelta(oldBuf, newBuf);
      convFiles.push({
        relPath: last.relPath,
        absPath: last.absPath,
        status: reverted ? "reverted" : tracked?.status ?? "accepted",
        reviewed: reverted || (tracked?.reviewed ?? false),
        created: first.created,
        external: isExternalToWorkspace(state.workspacePath, last.absPath),
        source: resolveMergedSource(sources),
        externallyModified: isLiveLatest ? (tracked?.externallyModified ?? false) : false,
        deletedOnDisk,
        isLiveLatest,
        addedLines: stats.addedLines,
        deletedLines: stats.deletedLines,
        editCount,
        lastTouchedAt,
        commentCount: commentCounts.get(last.relPath) ?? 0,
      });
    }

    convFiles.sort((a, b) =>
    {
      const rank = (s: ConversationFileSummary["status"]): number =>
        s === "pending" ? 0 : s === "accepted" ? 1 : 2;
      const rDiff = rank(a.status) - rank(b.status);
      if (rDiff !== 0) return rDiff;
      if (a.status === "pending" && a.reviewed !== b.reviewed)
      {
        return a.reviewed ? 1 : -1;
      }
      return b.lastTouchedAt - a.lastTouchedAt;
    });

    const pendingConvFiles = convFiles.filter((f) => f.status === "pending");
    return {
      title,
      startedAt: batches[0]!.timestamp,
      updatedAt: batches[batches.length - 1]!.timestamp,
      batchCount: batches.length,
      batchIds: batches.map((b) => b.batchId),
      fileCount: convFiles.length,
      pendingCount: pendingConvFiles.length,
      reviewedCount: pendingConvFiles.filter((f) => f.reviewed).length,
      files: convFiles,
    };
  };

  const groups = new Map<string, { session: BatchRecord[]; turns: Map<string, BatchRecord[]> }>();
  for (const batch of state.batches)
  {
    const cid = batch.conversationId || "default";
    const tid = batch.turnId!;
    let group = groups.get(cid);
    if (!group)
    {
      group = { session: [], turns: new Map() };
      groups.set(cid, group);
    }
    group.session.push(batch);
    const turn = group.turns.get(tid) ?? [];
    turn.push(batch);
    group.turns.set(tid, turn);
  }

  const conversations: ConversationSummary[] = [];
  for (const [conversationId, { session, turns }] of groups)
  {
    const first = session[0]!;
    const title = session.find((b) => b.conversationTitle && !b.conversationTitle.startsWith("对话 "))?.conversationTitle
      || first.conversationTitle || formatConversationTitle(conversationId, first.userPrompt, first.summary);
    const summary = await summarize(session, title, false);
    const turnViews: TurnSummary[] = [];
    for (const [turnId, turn] of turns)
    {
      const turnTitle = formatConversationTitle(conversationId, turn[0]!.userPrompt, turn[0]!.summary);
      const view = turns.size === 1 && !turn.some((b) => b.files.some((f) => f.turnReverted))
        ? summary : await summarize(turn, turnTitle, true);
      turnViews.push({ ...view, turnId, title: turnTitle });
    }
    conversations.push({ ...summary, conversationId, turns: turnViews.reverse() });
  }
  conversations.sort((a, b) => b.updatedAt - a.updatedAt);

  const batches = [...state.batches]
    .reverse()
    .map((b) => ({
      batchId: b.batchId,
      timestamp: b.timestamp,
      summary: b.summary,
      ...(b.verifyStatus ? { verifyStatus: b.verifyStatus } : {}),
      source: b.source ?? "fast",
      ...(b.conversationId ? { conversationId: b.conversationId } : {}),
      ...(b.conversationTitle ? { conversationTitle: b.conversationTitle } : {}),
      turnId: b.turnId,
      fileCount: b.files.length,
      files: b.files.map((f) => ({
        relPath: f.relPath,
        absPath: f.absPath,
        created: f.created,
        hunkCount: f.hunkCount,
        lineDelta: f.lineDelta,
      })),
    }));

  return {
    workspaceId: state.workspaceId,
    workspacePath: state.workspacePath,
    updatedAt: state.updatedAt,
    files: fileSummaries,
    conversations,
    batches,
    comments: state.comments,
  };
}

interface ReviewScope
{
  conversationId?: string;
  turnId?: string;
}

export function reviewScopeFromArgs(args: Record<string, unknown>): ReviewScope
{
  return {
    conversationId: typeof args.conversationId === "string" ? args.conversationId : undefined,
    turnId: typeof args.turnId === "string" ? args.turnId : undefined,
  };
}

interface FileRange
{
  first: BatchFileEntry;
  last: BatchFileEntry;
  sources: Set<EditSource>;
  editCount: number;
  lastTouchedAt: number;
  isLiveLatest: boolean;
  reverted: boolean;
}

// The list, diff and revert actions must agree on both endpoints. Only the
// latest pending write to each file may read or change the live file.
function collectFileRanges(state: WorkspaceReviewState, batches: BatchRecord[], perTurn: boolean): Map<string, FileRange>
{
  const ranges = new Map<string, FileRange>();
  const last = batches.at(-1);
  if (!last) return ranges;
  // Freeze the complete older turn, including paths only changed outside the plugin since then.
  const historical = perTurn && state.batches
    .filter((b) => (b.conversationId || "default") === (last.conversationId || "default"))
    .at(-1)?.batchId !== last.batchId;
  for (const batch of batches)
  {
    for (const file of batch.files)
    {
      const prev = ranges.get(file.relPath);
      const tracked = state.files[file.relPath];
      const reverted = perTurn && Boolean(file.turnReverted);
      ranges.set(file.relPath, {
        first: prev?.first ?? file,
        last: file,
        sources: (prev?.sources ?? new Set<EditSource>()).add(batch.source ?? "fast"),
        editCount: (prev?.editCount ?? 0) + 1,
        lastTouchedAt: batch.timestamp,
        isLiveLatest: !historical && !reverted && tracked?.status === "pending" && tracked.batchIds.at(-1) === batch.batchId,
        reverted,
      });
    }
  }
  return ranges;
}

async function conversationFiles(state: WorkspaceReviewState, scope: ReviewScope, env: NodeJS.ProcessEnv)
{
  const cid = scope.conversationId || "default";
  const batches = state.batches.filter((b) => (b.conversationId || "default") === cid);
  if (!scope.turnId) return collectFileRanges(state, batches, false);

  const recorded = batches.filter((b) => b.turnId === scope.turnId);
  if (recorded.length) return collectFileRanges(state, recorded, true);

  // Reconstruct on copies so a review action never persists inferred boundaries.
  const resolved = batches.map((b) => ({ ...b }));
  await groupLegacyBatches(resolved, env);
  return collectFileRanges(state, resolved.filter((b) => b.turnId === scope.turnId), true);
}

export async function getFileDiff(options: ReviewScope & {
  workspaceId: string;
  relPath: string;
  mode?: "conversation" | "cumulative" | "batch";
  batchId?: string;
  contextLines?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<FileDiffResult | null>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const state = await readWorkspaceState(storeRoot, options.workspaceId);
  if (!state)
  {
    return null;
  }

  const relPath = toPosixPath(options.relPath);
  const mode: "conversation" | "cumulative" | "batch" =
    options.mode === "batch"
      ? "batch"
      : options.mode === "conversation"
        ? "conversation"
        : "cumulative";
  const contextLines = Math.max(0, Math.min(20, Math.trunc(options.contextLines ?? 3)));
  const fileState = state.files[relPath];

  let oldBuf: Buffer | null = null;
  let newBuf: Buffer | null = null;
  let absPath = fileState?.absPath ?? path.resolve(state.workspacePath, relPath);
  let created = fileState?.created ?? false;
  let deletedOnDisk = false;
  let externallyModified = false;
  let isLiveLatest = mode === "cumulative";
  let status = fileState?.status ?? "accepted";

  if (mode === "batch")
  {
    const batch = state.batches.find((b) => b.batchId === options.batchId);
    const entry = batch?.files.find((f) => f.relPath === relPath);
    if (!batch || !entry)
    {
      return null;
    }
    absPath = entry.absPath;
    created = entry.created;
    oldBuf = await readBlob(storeRoot, options.workspaceId, entry.beforeBlob);
    newBuf = await readBlob(storeRoot, options.workspaceId, entry.afterBlob);
  }
  else if (mode === "conversation")
  {
    const range = (await conversationFiles(state, options, env)).get(relPath);
    if (!range) return null;
    const { first, last } = range;
    if (range.reverted) status = "reverted";
    absPath = last.absPath;
    created = first.created;
    oldBuf = await readBlob(storeRoot, options.workspaceId, first.beforeBlob);

    isLiveLatest = range.isLiveLatest;
    if (isLiveLatest && fileState)
    {
      try
      {
        newBuf = await fs.readFile(fileState.absPath);
      }
      catch
      {
        deletedOnDisk = true;
        newBuf = null;
      }
      if (newBuf !== null)
      {
        const currentHash = sha256Buffer(newBuf);
        externallyModified = currentHash !== fileState.lastAfterBlob;
      }
    }
    else
    {
      newBuf = await readBlob(storeRoot, options.workspaceId, last.afterBlob);
    }
  }
  else
  {
    if (!fileState)
    {
      return null;
    }
    oldBuf = await readBlob(storeRoot, options.workspaceId, fileState.baselineBlob);
    try
    {
      newBuf = await fs.readFile(fileState.absPath);
    }
    catch
    {
      deletedOnDisk = true;
      newBuf = null;
    }
    if (newBuf !== null)
    {
      const currentHash = sha256Buffer(newBuf);
      externallyModified =
        fileState.status === "pending" && currentHash !== fileState.lastAfterBlob;
    }
  }

  const isBinary =
    (oldBuf !== null && isLikelyBinary(oldBuf)) ||
    (newBuf !== null && isLikelyBinary(newBuf));

  const comments = state.comments.filter((c) => c.relPath === relPath);

  if (isBinary)
  {
    return {
      workspaceId: state.workspaceId,
      workspacePath: state.workspacePath,
      relPath,
      absPath,
      mode,
      ...(options.batchId ? { batchId: options.batchId } : {}),
      ...(options.conversationId ? { conversationId: options.conversationId } : {}),
      ...(options.turnId ? { turnId: options.turnId } : {}),
      isLiveLatest,
      status,
      reviewed: status === "reverted" || (fileState?.reviewed ?? false),
      created,
      external: isExternalToWorkspace(state.workspacePath, absPath),
      deletedOnDisk,
      externallyModified,
      isBinary: true,
      unchanged: false,
      truncated: false,
      addedLines: 0,
      deletedLines: 0,
      oldTotalLines: 0,
      newTotalLines: 0,
      hunks: [],
      comments,
    };
  }

  const oldParsed = oldBuf ? parseTextLines(oldBuf) : { lines: [] as string[] };
  const newParsed = newBuf ? parseTextLines(newBuf) : { lines: [] as string[] };
  const { hunks, addedLines, deletedLines, truncated } = buildUnifiedDiffHunks(
    oldParsed.lines,
    newParsed.lines,
    contextLines,
  );

  return {
    workspaceId: state.workspaceId,
    workspacePath: state.workspacePath,
    relPath,
    absPath,
    mode,
    ...(options.batchId ? { batchId: options.batchId } : {}),
    ...(options.conversationId ? { conversationId: options.conversationId } : {}),
    ...(options.turnId ? { turnId: options.turnId } : {}),
    isLiveLatest,
    status,
    reviewed: status === "reverted" || (fileState?.reviewed ?? false),
    created,
    external: isExternalToWorkspace(state.workspacePath, absPath),
    deletedOnDisk,
    externallyModified,
    isBinary: false,
    unchanged: hunks.length === 0 && !deletedOnDisk,
    truncated,
    addedLines,
    deletedLines,
    oldTotalLines: oldParsed.lines.length,
    newTotalLines: newParsed.lines.length,
    hunks,
    comments,
  };
}

export async function revertTrackedFile(options: ReviewScope & {
  workspaceId: string;
  relPath: string;
  force?: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<RevertResult>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);

  return withWorkspaceLock(options.workspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state)
    {
      return { ok: false, message: "Workspace review state not found.", relPath };
    }
    const fileState = state.files[relPath];
    if (!fileState)
    {
      return { ok: false, message: `File not tracked: ${relPath}`, relPath };
    }
    if (!isSafeRevertTarget(fileState.absPath))
    {
      return {
        ok: false,
        message: `Refused to revert unsafe path: ${relPath}`,
        relPath,
      };
    }

    const scoped = options.conversationId || options.turnId;
    const range = scoped ? (await conversationFiles(state, options, env)).get(relPath) : undefined;
    if (scoped && !range?.isLiveLatest)
    {
      return { ok: false, message: "Historical snapshots are read-only.", relPath };
    }
    const existed = range ? range.first.beforeExisted : fileState.baselineExisted;
    const baseline = range ? range.first.beforeBlob : fileState.baselineBlob;

    // Conflict check: warn if file changed on disk since the last apply_edits write.
    let currentBuf: Buffer | null = null;
    try
    {
      currentBuf = await fs.readFile(fileState.absPath);
    }
    catch
    {
      currentBuf = null;
    }

    if (
      !options.force &&
      currentBuf !== null &&
      sha256Buffer(currentBuf) !== fileState.lastAfterBlob
    )
    {
      return {
        ok: false,
        conflict: true,
        message: `File '${relPath}' was modified outside agy-fast since the last edit. Confirm force revert to overwrite.`,
        relPath,
        fileStatus: fileState.status,
      };
    }

    if (!existed)
    {
      // Remove the single explicitly tracked file created by apply_edits.
      try
      {
        await fs.unlink(fileState.absPath);
      }
      catch (err)
      {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "ENOENT")
        {
          return {
            ok: false,
            message: `Failed to remove created file '${relPath}': ${err instanceof Error ? err.message : String(err)}`,
            relPath,
          };
        }
      }
    }
    else
    {
      const baseBuf = await readBlob(storeRoot, options.workspaceId, baseline);
      if (baseBuf === null)
      {
        return {
          ok: false,
          message: `Baseline snapshot missing for '${relPath}' (may have been pruned).`,
          relPath,
        };
      }
      await atomicWriteFile(fileState.absPath, baseBuf, fileState.baselineMode);
    }

    if (range && options.turnId) range.last.turnReverted = true;
    if (baseline) fileState.lastAfterBlob = baseline;
    if (existed && baseline && baseline !== fileState.baselineBlob)
    {
      // The earlier turn still has a pending cumulative diff.
      fileState.reviewed = false;
    }
    else
    {
      fileState.status = "reverted";
      fileState.reviewed = true;
      state.comments = state.comments.filter((c) => c.relPath !== relPath);
    }
    await writeWorkspaceState(storeRoot, state);

    return {
      ok: true,
      message: existed
        ? `Reverted '${relPath}' to pre-edit baseline.`
        : `Deleted newly created file '${relPath}'.`,
      relPath,
      fileStatus: fileState.status,
    };
  });
}

export async function revertTrackedHunk(options: ReviewScope & {
  workspaceId: string;
  relPath: string;
  hunkIndex: number;
  expectedHeader?: string;
  contextLines?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<RevertResult>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  const contextLines = Math.max(0, Math.min(20, Math.trunc(options.contextLines ?? 3)));

  return withWorkspaceLock(options.workspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state)
    {
      return { ok: false, message: "Workspace review state not found.", relPath };
    }
    const fileState = state.files[relPath];
    if (!fileState)
    {
      return { ok: false, message: `File not tracked: ${relPath}`, relPath };
    }
    if (!isSafeRevertTarget(fileState.absPath))
    {
      return {
        ok: false,
        message: `Refused to modify unsafe path: ${relPath}`,
        relPath,
      };
    }

    let currentBuf: Buffer;
    try
    {
      currentBuf = await fs.readFile(fileState.absPath);
    }
    catch
    {
      return {
        ok: false,
        message: `Cannot revert hunk: '${relPath}' no longer exists on disk.`,
        relPath,
      };
    }

    const scoped = options.conversationId || options.turnId;
    const range = scoped ? (await conversationFiles(state, options, env)).get(relPath) : undefined;
    if (scoped && !range?.isLiveLatest)
    {
      return { ok: false, message: "Historical snapshots are read-only.", relPath };
    }

    const baselineBlobHash = range ? range.first.beforeBlob : fileState.baselineBlob;
    const baseBuf = await readBlob(storeRoot, options.workspaceId, baselineBlobHash);
    if (range?.first.beforeExisted && !baseBuf)
    {
      return { ok: false, message: "Baseline snapshot missing.", relPath };
    }
    if (
      isLikelyBinary(currentBuf) ||
      (baseBuf !== null && isLikelyBinary(baseBuf))
    )
    {
      return {
        ok: false,
        message: `Hunk-level revert is not supported for binary file '${relPath}'.`,
        relPath,
      };
    }

    const oldParsed = baseBuf
      ? parseTextLines(baseBuf)
      : { lines: [] as string[], eol: "\n" as const, hasTrailingNewline: true, hasBom: false };
    const newParsed = parseTextLines(currentBuf);

    const { hunks, truncated } = buildUnifiedDiffHunks(
      oldParsed.lines,
      newParsed.lines,
      contextLines,
    );
    if (truncated)
    {
      return {
        ok: false,
        message: `Diff for '${relPath}' exceeded safe hunk-revert threshold; use full-file revert instead.`,
        relPath,
      };
    }

    const hunk = hunks[options.hunkIndex];
    if (!hunk)
    {
      return {
        ok: false,
        conflict: true,
        message: `Hunk #${options.hunkIndex} no longer exists (file changed on disk). Refresh diff and retry.`,
        relPath,
      };
    }
    if (options.expectedHeader && hunk.header !== options.expectedHeader)
    {
      return {
        ok: false,
        conflict: true,
        message: `Hunk mismatch (${hunk.header} != ${options.expectedHeader}); file changed on disk. Refresh diff and retry.`,
        relPath,
      };
    }

    // Build expected new-side lines and replacement old-side lines for this hunk.
    const expectedNewSlice: string[] = [];
    const replacementOldSlice: string[] = [];
    for (const line of hunk.lines)
    {
      if (line.type === "context")
      {
        expectedNewSlice.push(line.content);
        replacementOldSlice.push(line.content);
      }
      else if (line.type === "add")
      {
        expectedNewSlice.push(line.content);
      }
      else
      {
        replacementOldSlice.push(line.content);
      }
    }

    const startIdx = hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1;
    if (startIdx < 0 || startIdx + expectedNewSlice.length > newParsed.lines.length)
    {
      return {
        ok: false,
        conflict: true,
        message: `Hunk target range out of bounds on disk for '${relPath}'.`,
        relPath,
      };
    }

    for (let i = 0; i < expectedNewSlice.length; i++)
    {
      if (newParsed.lines[startIdx + i] !== expectedNewSlice[i])
      {
        return {
          ok: false,
          conflict: true,
          message: `Hunk context mismatch on disk for '${relPath}'. Refresh and retry.`,
          relPath,
        };
      }
    }

    const updatedLines = [
      ...newParsed.lines.slice(0, startIdx),
      ...replacementOldSlice,
      ...newParsed.lines.slice(startIdx + expectedNewSlice.length),
    ];

    const updatedBuf = serializeTextLines(
      updatedLines,
      newParsed.eol,
      newParsed.hasTrailingNewline,
      newParsed.hasBom,
    );

    await atomicWriteFile(fileState.absPath, updatedBuf, fileState.baselineMode);

    const newHash = sha256Buffer(updatedBuf);
    fileState.lastAfterBlob = await writeBlob(storeRoot, options.workspaceId, updatedBuf);
    fileState.lastTouchedAt = Date.now();
    if (range && options.turnId && newHash === baselineBlobHash) range.last.turnReverted = true;

    // Auto-mark reverted when disk content now matches baseline byte-for-byte.
    if (fileState.baselineExisted && fileState.baselineBlob && newHash === fileState.baselineBlob)
    {
      fileState.status = "reverted";
      fileState.reviewed = true;
      state.comments = state.comments.filter((c) => c.relPath !== relPath);
    }

    await writeWorkspaceState(storeRoot, state);

    return {
      ok: true,
      message: `Reverted hunk ${hunk.header} in '${relPath}'.`,
      relPath,
      fileStatus: fileState.status,
    };
  });
}

export async function setFileReviewed(options: ReviewScope & {
  workspaceId: string;
  relPath: string;
  reviewed: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; relPath: string; reviewed: boolean }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);

  return withWorkspaceLock(options.workspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state || !state.files[relPath] || ((options.conversationId || options.turnId) &&
      !(await conversationFiles(state, options, env)).get(relPath)?.isLiveLatest))
    {
      return { ok: false, relPath, reviewed: false };
    }
    state.files[relPath]!.reviewed = Boolean(options.reviewed);
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, relPath, reviewed: state.files[relPath]!.reviewed };
  });
}

export async function acceptTrackedFiles(options: ReviewScope & {
  workspaceId: string;
  relPaths?: string[];
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; acceptedCount: number }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);

  return withWorkspaceLock(options.workspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state)
    {
      return { ok: false, acceptedCount: 0 };
    }

    const targets = options.relPaths
      ? new Set(options.relPaths.map((p) => toPosixPath(p)))
      : null;
    const scope = options.conversationId || options.turnId ? await conversationFiles(state, options, env) : null;

    let acceptedCount = 0;
    const acceptedSet = new Set<string>();
    for (const file of Object.values(state.files))
    {
      if (file.status !== "pending") continue;
      if (targets && !targets.has(file.relPath)) continue;
      if (scope && !scope.get(file.relPath)?.isLiveLatest) continue;
      file.status = "accepted";
      file.reviewed = true;
      acceptedSet.add(file.relPath);
      acceptedCount++;
    }

    if (acceptedCount > 0)
    {
      state.comments = state.comments.filter((c) => !acceptedSet.has(c.relPath));
      await writeWorkspaceState(storeRoot, state);
    }

    return { ok: true, acceptedCount };
  });
}

export async function upsertReviewComment(options: {
  workspaceId: string;
  id?: string;
  relPath: string;
  side: "new" | "old" | "file";
  line: number | null;
  endLine?: number | null;
  snippet?: string;
  body: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; comment?: ReviewComment; message?: string }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  const body = options.body.trim();
  if (!body)
  {
    return { ok: false, message: "Comment body cannot be empty." };
  }

  return withWorkspaceLock(options.workspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state)
    {
      return { ok: false, message: "Workspace review state not found." };
    }
    const now = Date.now();
    if (options.id)
    {
      const existing = state.comments.find((c) => c.id === options.id);
      if (existing)
      {
        existing.body = body;
        existing.updatedAt = now;
        await writeWorkspaceState(storeRoot, state);
        return { ok: true, comment: existing };
      }
    }

    const comment: ReviewComment = {
      id: `c_${now.toString(36)}_${randomBytes(3).toString("hex")}`,
      relPath,
      side: options.side,
      line: options.line,
      endLine: options.endLine ?? options.line,
      snippet: (options.snippet ?? "").slice(0, 240),
      body,
      createdAt: now,
      updatedAt: now,
    };
    state.comments.push(comment);
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, comment };
  });
}

export async function deleteReviewComment(options: {
  workspaceId: string;
  commentId?: string;
  clearAll?: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; remainingCount: number }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);

  return withWorkspaceLock(options.workspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state)
    {
      return { ok: false, remainingCount: 0 };
    }
    if (options.clearAll)
    {
      state.comments = [];
    }
    else if (options.commentId)
    {
      state.comments = state.comments.filter((c) => c.id !== options.commentId);
    }
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, remainingCount: state.comments.length };
  });
}

export async function clearWorkspaceHistory(options: {
  workspaceId: string;
  onlyResolved?: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);

  return withWorkspaceLock(options.workspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state)
    {
      return { ok: true };
    }

    if (options.onlyResolved)
    {
      for (const [relPath, file] of Object.entries(state.files))
      {
        if (file.status !== "pending")
        {
          delete state.files[relPath];
        }
      }
      const activeBatchIds = new Set<string>();
      for (const file of Object.values(state.files))
      {
        for (const id of file.batchIds) activeBatchIds.add(id);
      }
      state.batches = state.batches.filter((b) => activeBatchIds.has(b.batchId));
    }
    else
    {
      state.files = {};
      state.batches = [];
      state.comments = [];
    }

    await writeWorkspaceState(storeRoot, state);
    await pruneStorageIfNeeded(storeRoot, getMaxStoreBytes(env));
    return { ok: true };
  });
}

async function computeDirSizeBytes(dir: string): Promise<number>
{
  let total = 0;
  let entries;
  try
  {
    entries = await fs.readdir(dir, { withFileTypes: true });
  }
  catch
  {
    return 0;
  }
  for (const entry of entries)
  {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory())
    {
      total += await computeDirSizeBytes(full);
    }
    else if (entry.isFile())
    {
      try
      {
        const st = await fs.stat(full);
        total += st.size;
      }
      catch
      {
        // Ignore vanished files.
      }
    }
  }
  return total;
}

function collectReferencedBlobs(state: WorkspaceReviewState): Set<string>
{
  const refs = new Set<string>();
  for (const file of Object.values(state.files))
  {
    if (file.baselineBlob) refs.add(file.baselineBlob);
    if (file.lastAfterBlob) refs.add(file.lastAfterBlob);
  }
  for (const batch of state.batches)
  {
    for (const f of batch.files)
    {
      if (f.beforeBlob) refs.add(f.beforeBlob);
      if (f.afterBlob) refs.add(f.afterBlob);
    }
  }
  return refs;
}

async function removeUnreferencedBlobs(
  storeRoot: string,
  state: WorkspaceReviewState,
): Promise<void>
{
  const refs = collectReferencedBlobs(state);
  const blobsDir = workspaceBlobsDir(storeRoot, state.workspaceId);
  let files: string[];
  try
  {
    files = await fs.readdir(blobsDir);
  }
  catch
  {
    return;
  }
  const graceCutoff = Date.now() - 60_000;
  for (const name of files)
  {
    if (!name.endsWith(".bin")) continue;
    const hash = name.slice(0, -4);
    if (!refs.has(hash))
    {
      try
      {
        const target = path.join(blobsDir, name);
        // Skip recently created blobs so a concurrent process's pending batch never loses its snapshot.
        const st = await fs.stat(target);
        if (st.mtimeMs >= graceCutoff) continue;
        await fs.unlink(target);
      }
      catch
      {
        // Ignore concurrent removal.
      }
    }
  }
}

/**
 * Enforces the storage budget (default 100 MB) by removing orphaned blobs first,
 * then pruning oldest archived history while preserving active pending baselines.
 */
export async function pruneStorageIfNeeded(
  storeRoot: string,
  maxBytes: number,
): Promise<void>
{
  const wsParent = path.join(storeRoot, "workspaces");
  let wsIds: string[];
  try
  {
    wsIds = await fs.readdir(wsParent);
  }
  catch
  {
    return;
  }

  const states: WorkspaceReviewState[] = [];
  for (const id of wsIds)
  {
    const st = await readWorkspaceState(storeRoot, id);
    if (st)
    {
      await removeUnreferencedBlobs(storeRoot, st);
      states.push(st);
    }
  }

  let totalBytes = await computeDirSizeBytes(wsParent);
  if (totalBytes <= maxBytes)
  {
    return;
  }

  // Sort oldest-updated workspaces first and drop resolved records + oldest batches.
  states.sort((a, b) => a.updatedAt - b.updatedAt);

  for (const st of states)
  {
    if (totalBytes <= maxBytes) break;

    let changed = false;
    for (const [relPath, file] of Object.entries(st.files))
    {
      if (file.status !== "pending")
      {
        delete st.files[relPath];
        changed = true;
      }
    }

    if (st.batches.length > 5)
    {
      st.batches = st.batches.slice(st.batches.length - 5);
      changed = true;
    }

    if (changed)
    {
      await writeWorkspaceState(storeRoot, st);
      await removeUnreferencedBlobs(storeRoot, st);
      totalBytes = await computeDirSizeBytes(wsParent);
    }
  }
}

interface StagedNativeFileEntry
{
  absPath: string;
  existed: boolean;
  mode: number | null;
  contentBase64: string | null;
}

interface StagedNativeSnapshot
{
  toolCallId: string;
  createdAt: number;
  files: StagedNativeFileEntry[];
}

function pendingNativeDir(storeRoot: string): string
{
  return path.join(storeRoot, "pending-native");
}

function pendingNativeFilePath(storeRoot: string, toolCallId: string): string
{
  const safe = createHash("sha256").update(toolCallId, "utf8").digest("hex").slice(0, 24);
  return path.join(pendingNativeDir(storeRoot), `${safe}.json`);
}

/**
 * Stages pre-edit file bytes for native edit_file / write_file calls during PreToolUse
 * so PostToolUse can unify native edits with apply_edits inside the same review store.
 */
export async function stageNativeEditSnapshot(options: {
  toolCallId: string;
  filePaths: string[];
  env?: NodeJS.ProcessEnv;
}): Promise<void>
{
  const toolCallId = options.toolCallId.trim();
  if (!toolCallId || options.filePaths.length === 0) return;
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const files: StagedNativeFileEntry[] = [];
  const seen = new Set<string>();

  for (const rawPath of options.filePaths)
  {
    const trimmed = rawPath.trim();
    if (!trimmed) continue;
    const absPath = path.resolve(trimmed);
    const key = process.platform === "win32" || process.platform === "darwin"
      ? absPath.toLowerCase()
      : absPath;
    if (seen.has(key)) continue;
    seen.add(key);

    try
    {
      const [buf, st] = await Promise.all([fs.readFile(absPath), fs.stat(absPath)]);
      // Guard memory: skip staging huge >20MB files.
      if (buf.length > 20 * 1024 * 1024) continue;
      files.push({
        absPath,
        existed: true,
        mode: st.mode,
        contentBase64: buf.toString("base64"),
      });
    }
    catch (err)
    {
      if ((err as NodeJS.ErrnoException).code === "ENOENT")
      {
        files.push({
          absPath,
          existed: false,
          mode: null,
          contentBase64: null,
        });
      }
    }
  }

  if (files.length === 0) return;

  const snapshot: StagedNativeSnapshot = {
    toolCallId,
    createdAt: Date.now(),
    files,
  };
  await atomicWriteFile(pendingNativeFilePath(storeRoot, toolCallId), JSON.stringify(snapshot));

  // Best-effort cleanup of stale pending snapshots (> 15 min old).
  try
  {
    const dir = pendingNativeDir(storeRoot);
    const entries = await fs.readdir(dir);
    const cutoff = Date.now() - 15 * 60 * 1000;
    for (const name of entries)
    {
      if (!name.endsWith(".json")) continue;
      const full = path.join(dir, name);
      const st = await fs.stat(full).catch(() => null);
      if (st && st.mtimeMs < cutoff)
      {
        await fs.unlink(full).catch(() => {});
      }
    }
  }
  catch
  {
    // Ignore maintenance failures.
  }
}

function tryReadGitHeadBlob(workspacePath: string, relPath: string, absPath?: string): Buffer | null
{
  try
  {
    const useExternalDir = Boolean(absPath && isExternalToWorkspace(workspacePath, absPath));
    const gitCwd = useExternalDir ? path.dirname(absPath!) : workspacePath;
    const gitTarget = useExternalDir ? `./${path.basename(absPath!)}` : toPosixPath(relPath);
    const out = execFileSync("git", ["show", `HEAD:${gitTarget}`], {
      cwd: gitCwd,
      timeout: 1500,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    return Buffer.isBuffer(out) ? out : Buffer.from(out);
  }
  catch
  {
    return null;
  }
}

function tryReverseNativeEditArgs(
  currentText: string,
  toolArgs?: Record<string, unknown>,
): string | null
{
  if (!toolArgs) return null;
  const pairs: Array<{ target: string; replacement: string }> = [];
  if (typeof toolArgs.Target === "string" && typeof toolArgs.Replacement === "string")
  {
    pairs.push({ target: toolArgs.Target, replacement: toolArgs.Replacement });
  }
  else if (typeof toolArgs.TargetContent === "string" && typeof toolArgs.ReplacementContent === "string")
  {
    pairs.push({ target: toolArgs.TargetContent, replacement: toolArgs.ReplacementContent });
  }
  else if (Array.isArray(toolArgs.Edits))
  {
    for (const item of toolArgs.Edits)
    {
      if (item && typeof item === "object" && !Array.isArray(item))
      {
        const rec = item as Record<string, unknown>;
        if (typeof rec.Target === "string" && typeof rec.Replacement === "string")
        {
          pairs.push({ target: rec.Target, replacement: rec.Replacement });
        }
      }
    }
  }
  if (pairs.length === 0) return null;

  let text = currentText;
  let reversedAny = false;
  for (let i = pairs.length - 1; i >= 0; i--)
  {
    const p = pairs[i]!;
    if (!p.replacement) continue;
    const idx = text.indexOf(p.replacement);
    if (idx >= 0)
    {
      text = text.slice(0, idx) + p.target + text.slice(idx + p.replacement.length);
      reversedAny = true;
    }
  }
  return reversedAny ? text : null;
}

/**
 * Records a completed native edit_file / write_file call directly in PostToolUse
 * without needing a PreToolUse hook (avoiding any pre-tool permission interference).
 */
export async function recordNativePostEdit(options: {
  toolCallId: string;
  workspacePath: string;
  conversationId: string;
  lastUserInput?: string;
  toolName: string;
  targetPaths: string[];
  toolArgs?: Record<string, unknown>;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; recordedCount: number; reviewUrl?: string }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const resolvedTarget = await resolveTargetWorkspaceAndConversation({
    storeRoot,
    baseWorkspacePath: options.workspacePath,
    conversationId: options.conversationId,
    userPrompt: options.lastUserInput,
    summary: options.toolName,
    env,
  });
  const workspacePath = resolvedTarget.workspacePath;
  const workspaceId = computeWorkspaceId(workspacePath);
  const existingState = await readWorkspaceState(storeRoot, workspaceId);

  const writes: RecordedApplyWrite[] = [];
  for (const rawPath of options.targetPaths)
  {
    const absPath = canonicalizeFilePathSync(rawPath);
    if (!isSafeRevertTarget(absPath)) continue;

    let newBuf: Buffer;
    let fileMode: number | null = null;
    try
    {
      const [buf, st] = await Promise.all([fs.readFile(absPath), fs.stat(absPath)]);
      newBuf = buf;
      fileMode = st.mode;
    }
    catch
    {
      continue;
    }

    const { relPath } = computeTrackedRelPath(workspacePath, absPath);
    const prevTracked = existingState?.files[relPath];

    let existed = true;
    let originalBuffer: Buffer | null = null;

    if (prevTracked?.lastAfterBlob && !(prevTracked.status === "reverted" && !prevTracked.baselineExisted))
    {
      // Use the last known post-edit content as the before-snapshot for this batch.
      originalBuffer = await readBlob(storeRoot, workspaceId, prevTracked.lastAfterBlob);
      existed = true;
    }
    else
    {
      // First touch by native tool: try Git HEAD first, then reverse edit_file args.
      const gitHead = tryReadGitHeadBlob(workspacePath, relPath, absPath);
      if (gitHead !== null)
      {
        originalBuffer = gitHead;
        existed = true;
      }
      else if (options.toolName === "write_file" || options.toolName === "write_to_file")
      {
        const overwrite = Boolean(options.toolArgs?.Overwrite);
        existed = overwrite;
        originalBuffer = null;
      }
      else
      {
        const reversed = tryReverseNativeEditArgs(newBuf.toString("utf8"), options.toolArgs);
        if (reversed !== null)
        {
          originalBuffer = Buffer.from(reversed, "utf8");
          existed = true;
        }
        else
        {
          existed = false;
          originalBuffer = null;
        }
      }
    }

    if (originalBuffer !== null && originalBuffer.equals(newBuf))
    {
      continue;
    }

    const oldLines = originalBuffer ? parseTextLines(originalBuffer).lines.length : 0;
    const newLines = parseTextLines(newBuf).lines.length;
    writes.push({
      relPath,
      absPath,
      existed,
      created: !existed,
      originalBuffer,
      originalMode: fileMode,
      newBuffer: newBuf,
      hunkCount: 1,
      lineDelta: newLines - oldLines,
    });
  }

  if (writes.length === 0)
  {
    return { ok: true, recordedCount: 0 };
  }

  const summary =
    writes.length === 1
      ? `${options.toolName}: ${writes[0]!.relPath}`
      : `${options.toolName}: ${writes.length} files`;

  const { reviewUrl } = await recordApplyEditsBatch({
    workspacePath,
    writes,
    summary,
    source: "native",
    conversationId: options.conversationId,
    ...(options.lastUserInput?.trim() ? { userPrompt: options.lastUserInput.trim() } : {}),
    ...(options.toolCallId.trim() ? { hookCallId: options.toolCallId.trim() } : {}),
    env,
  });

  return { ok: true, recordedCount: writes.length, reviewUrl };
}

/**
 * Commits a completed native edit_file / write_file call into the review store using
 * the snapshot staged during PreToolUse.
 */
export async function commitNativeEditSnapshot(options: {
  toolCallId: string;
  workspacePath: string;
  conversationId: string;
  lastUserInput?: string;
  toolName: string;
  fallbackPaths?: string[];
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; recordedCount: number }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const resolvedTarget = await resolveTargetWorkspaceAndConversation({
    storeRoot,
    baseWorkspacePath: options.workspacePath,
    conversationId: options.conversationId,
    userPrompt: options.lastUserInput,
    summary: options.toolName,
    env,
  });
  const workspacePath = resolvedTarget.workspacePath;
  const snapPath = options.toolCallId.trim()
    ? pendingNativeFilePath(storeRoot, options.toolCallId.trim())
    : "";

  let staged: StagedNativeSnapshot | null = null;
  if (snapPath)
  {
    try
    {
      const raw = await fs.readFile(snapPath, "utf8");
      staged = JSON.parse(raw) as StagedNativeSnapshot;
    }
    catch
    {
      staged = null;
    }
    await fs.unlink(snapPath).catch(() => {});
  }

  const entries: StagedNativeFileEntry[] = staged?.files ?? (options.fallbackPaths ?? []).map((p) => ({
    absPath: path.resolve(p),
    existed: false,
    mode: null,
    contentBase64: null,
  }));

  const writes: RecordedApplyWrite[] = [];
  for (const item of entries)
  {
    const absPath = canonicalizeFilePathSync(item.absPath);
    if (!isSafeRevertTarget(absPath)) continue;
    let newBuf: Buffer;
    try
    {
      newBuf = await fs.readFile(absPath);
    }
    catch
    {
      continue;
    }

    const originalBuffer =
      item.existed && item.contentBase64 !== null
        ? Buffer.from(item.contentBase64, "base64")
        : null;

    if (originalBuffer !== null && originalBuffer.equals(newBuf))
    {
      continue;
    }

    const { relPath } = computeTrackedRelPath(workspacePath, absPath);
    const oldLines = originalBuffer ? parseTextLines(originalBuffer).lines.length : 0;
    const newLines = parseTextLines(newBuf).lines.length;
    writes.push({
      relPath,
      absPath,
      existed: item.existed,
      created: !item.existed,
      originalBuffer,
      originalMode: item.mode,
      newBuffer: newBuf,
      hunkCount: 1,
      lineDelta: newLines - oldLines,
    });
  }

  if (writes.length === 0)
  {
    return { ok: true, recordedCount: 0 };
  }

  const summary =
    writes.length === 1
      ? `${options.toolName}: ${writes[0]!.relPath}`
      : `${options.toolName}: ${writes.length} files`;

  await recordApplyEditsBatch({
    workspacePath,
    writes,
    summary,
    source: "native",
    conversationId: options.conversationId,
    ...(options.lastUserInput?.trim() ? { userPrompt: options.lastUserInput.trim() } : {}),
    ...(options.toolCallId.trim() ? { hookCallId: options.toolCallId.trim() } : {}),
    env,
  });

  return { ok: true, recordedCount: writes.length };
}

export interface UnreportedConversationSummary
{
  workspaceId: string;
  workspacePath: string;
  conversationId: string;
  conversationTitle: string;
  totalBatchCount: number;
  newBatchCount: number;
  files: ConversationFileSummary[];
}

/**
 * Checks whether a conversation has newly recorded edits since its last turn-end report.
 * If so, advances the cursor and reports the latest turn's files.
 */
export async function consumeUnreportedConversationSummary(options: {
  conversationId: string;
  cwd?: string;
  workspacePaths?: string[];
  env?: NodeJS.ProcessEnv;
}): Promise<UnreportedConversationSummary | null>
{
  const conversationId = options.conversationId.trim();
  if (!conversationId) return null;
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);

  // Build ordered candidate workspaceIds (provided paths first, then all tracked workspaces).
  const candidateIds: string[] = [];
  const seen = new Set<string>();
  const addPath = (p?: string) =>
  {
    if (!p || !p.trim()) return;
    const id = computeWorkspaceId(p.trim());
    if (!seen.has(id))
    {
      seen.add(id);
      candidateIds.push(id);
    }
  };
  addPath(options.cwd);
  for (const wp of options.workspacePaths ?? []) addPath(wp);

  const wsParent = path.join(storeRoot, "workspaces");
  try
  {
    const allIds = await fs.readdir(wsParent);
    for (const id of allIds)
    {
      if (!seen.has(id))
      {
        seen.add(id);
        candidateIds.push(id);
      }
    }
  }
  catch
  {
    // No workspaces yet.
  }

  for (const wsId of candidateIds)
  {
    const match = await withWorkspaceLock(wsId, async () =>
    {
      const state = await readWorkspaceState(storeRoot, wsId);
      if (!state) return null;
      const convBatches = state.batches.filter((b) => (b.conversationId || "default") === conversationId);
      if (convBatches.length === 0) return null;

      const latestBatch = convBatches[convBatches.length - 1]!;
      const lastReportedId = state.reportedByConversation?.[conversationId];
      if (lastReportedId === latestBatch.batchId)
      {
        return null;
      }

      let newBatchCount = convBatches.length;
      if (lastReportedId)
      {
        const idx = convBatches.findIndex((b) => b.batchId === lastReportedId);
        if (idx >= 0)
        {
          newBatchCount = convBatches.length - 1 - idx;
        }
      }
      if (newBatchCount <= 0) return null;

      state.reportedByConversation = state.reportedByConversation ?? {};
      state.reportedByConversation[conversationId] = latestBatch.batchId;
      await writeWorkspaceState(storeRoot, state);

      return { workspaceId: wsId, totalBatchCount: convBatches.length, newBatchCount };
    });

    if (match)
    {
      const view = await getWorkspaceStateView(match.workspaceId, env);
      const conv = view?.conversations.find((c) => c.conversationId === conversationId);
      const turn = conv?.turns[0];
      if (!view || !conv || !turn?.files.length) continue;
      return {
        workspaceId: view.workspaceId,
        workspacePath: view.workspacePath,
        conversationId,
        conversationTitle: conv.title,
        totalBatchCount: match.totalBatchCount,
        newBatchCount: Math.min(match.newBatchCount, turn.batchCount),
        files: turn.files,
      };
    }
  }

  return null;
}

// Reply links select the exact batch's whole turn, even when the same
// conversation later wrote to a different workspace.
export async function findReviewContext(
  conversationId: string,
  batchId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ workspaceId: string; workspacePath: string; conversationId: string; turnId?: string } | null>
{
  const cid = conversationId.trim();
  if (!cid && !batchId) return null;
  const storeRoot = resolveReviewStoreRoot(env);
  await consolidateFragmentedWorkspaces(storeRoot, env);
  const wsParent = path.join(storeRoot, "workspaces");
  let ids: string[];
  try
  {
    ids = await fs.readdir(wsParent);
  }
  catch
  {
    return null;
  }

  let best: { workspaceId: string; workspacePath: string; updatedAt: number } | null = null;
  for (const id of ids)
  {
    const st = await readWorkspaceState(storeRoot, id);
    if (!st) continue;
    if (batchId)
    {
      const batch = st.batches.find((b) => b.batchId === batchId || b.turnId === batchId);
      if (!batch) continue;
      if (!batch.turnId) await groupLegacyBatches(st.batches, env);
      return {
        workspaceId: st.workspaceId,
        workspacePath: st.workspacePath,
        conversationId: batch.conversationId || "default",
        turnId: batch.turnId,
      };
    }
    let latestTs = 0;
    for (const b of st.batches)
    {
      if ((b.conversationId || "default") === cid && b.timestamp > latestTs)
      {
        latestTs = b.timestamp;
      }
    }
    if (latestTs > 0 && (!best || latestTs > best.updatedAt))
    {
      best = { workspaceId: st.workspaceId, workspacePath: st.workspacePath, updatedAt: latestTs };
    }
  }

  return best ? { workspaceId: best.workspaceId, workspacePath: best.workspacePath, conversationId: cid } : null;
}
