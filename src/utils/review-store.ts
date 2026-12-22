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
  baselineKnown?: boolean;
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
  beforeKnown?: boolean;
  beforeMode?: number | null;
  accepted?: boolean;
  beforeBlob: string | null;
  afterBlob: string;
  // Keep the recorded snapshot immutable when part of this change has been undone.
  remainingAfterBlob?: string;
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
  conversationId?: string;
  turnId?: string;
  batchId?: string;
  beforeBlob?: string | null;
  afterBlob?: string;
  beforeUnknown?: boolean;
  // Preserve the original jump target while subsequent hunk reverts shift line numbers.
  remainingLine?: { afterBlob: string; line: number };
  archived?: "sent" | "accepted" | "reverted" | "legacy";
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
  beforeKnown?: boolean;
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
  version: string;
  limited?: boolean;
  otherSources?: boolean;
  multipleTurns?: boolean;
  incompleteHistory?: boolean;
  interveningEdits?: boolean;
  commentId?: string;
  beforeUnknown?: boolean;
  revertBlocked?: string;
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
    baselineKnown: keepIncomingBaseline ? incoming.baselineKnown : existing.baselineKnown,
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
      trimBatches(targetState, MAX_BATCHES_PER_WORKSPACE);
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
    recoverPendingFiles(parsed);
    // Stable batch IDs survive turn regrouping. Never infer a legacy comment's owner from its path.
    const owners = new Map(parsed.batches.map((b) => [b.batchId, b]));
    for (const c of parsed.comments)
    {
      const owner = c.batchId && owners.get(c.batchId);
      if (owner && c.afterBlob)
      {
        c.conversationId = owner.conversationId || "default";
        c.turnId = owner.turnId ?? c.turnId;
      }
      else c.archived ??= "legacy";
    }
    return parsed;
  }
  catch
  {
    return null;
  }
}

// An older store may have trimmed a pending file's last batch. Keep it reachable
// without inventing a writer or trusting a missing undo boundary.
function recoverPendingFiles(state: WorkspaceReviewState): void
{
  const known = new Map(state.batches.map((b) => [b.batchId, b]));
  const missing = new Map<string, BatchRecord>();
  for (const file of Object.values(state.files))
  {
    const id = file.batchIds.at(-1);
    if (file.status !== "pending" || !id) continue;
    // Trimming a mixed batch may have kept the ID but dropped this particular path.
    let group = known.get(id) ?? missing.get(id);
    if (group?.files.some((entry) => entry.relPath === file.relPath)) continue;
    if (!group)
    {
      group = {
        batchId: id, turnId: "pending-history", turnEnded: true,
        conversationId: "pending-history", conversationTitle: "历史缺失的待审文件",
        timestamp: file.lastTouchedAt, summary: "历史缺失的待审文件", files: [],
      };
      missing.set(id, group);
    }
    group.files.push({
      relPath: file.relPath, absPath: file.absPath, beforeKnown: false,
      beforeExisted: file.baselineExisted, beforeBlob: file.baselineBlob,
      created: false, afterBlob: file.lastAfterBlob, hunkCount: 0, lineDelta: 0,
    });
  }
  state.batches.unshift(...missing.values());
}

// Keep pending paths and the active comments' owners reachable after history trimming.
function trimBatches(state: WorkspaceReviewState, limit: number): void
{
  if (state.batches.length <= limit) return;
  const old = state.batches.slice(0, -limit);
  const keep = old.flatMap((batch) =>
  {
    const files = batch.files.filter((entry) =>
    {
      const file = state.files[entry.relPath];
      return file?.status === "pending" && (file.batchIds.at(-1) === batch.batchId ||
        state.comments.some((c) => !c.archived && c.batchId === batch.batchId && c.relPath === entry.relPath));
    });
    return files.length ? [{ ...batch, files }] : [];
  });
  state.batches = [...keep, ...state.batches.slice(-limit)];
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

function bomLength(buf: Buffer): number
{
  return buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0;
}

function parseTextLines(buf: Buffer): string[]
{
  const text = buf.toString("utf8", bomLength(buf));
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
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
        beforeKnown: w.beforeKnown ?? true,
        beforeMode: w.originalMode,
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
          baselineKnown: w.beforeKnown ?? true,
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

    trimBatches(state, MAX_BATCHES_PER_WORKSPACE);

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
          parentState.batches = allBatches;
          trimBatches(parentState, MAX_BATCHES_PER_WORKSPACE);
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
      commentCount: state.comments.filter((c) => !c.archived).length,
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
  const oldLines = oldBuf ? parseTextLines(oldBuf) : [];
  const newLines = newBuf ? parseTextLines(newBuf) : [];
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
    if (!c.archived) commentCounts.set(c.relPath, (commentCounts.get(c.relPath) ?? 0) + 1);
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
    const ids = new Set(batches.map((b) => b.batchId));
    const convFiles: ConversationFileSummary[] = [];
    for (const { first, last, sources, editCount, lastTouchedAt, isLiveLatest, reverted, beforeKnown } of ranges.values())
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
        status: reverted ? "reverted" : last.accepted ? "accepted" : tracked?.status ?? "accepted",
        reviewed: reverted || last.accepted || (tracked?.reviewed ?? false),
        created: beforeKnown && first.created,
        external: isExternalToWorkspace(state.workspacePath, last.absPath),
        source: resolveMergedSource(sources),
        externallyModified: isLiveLatest ? (tracked?.externallyModified ?? false) : false,
        deletedOnDisk,
        isLiveLatest,
        addedLines: stats.addedLines,
        deletedLines: stats.deletedLines,
        editCount,
        lastTouchedAt,
        commentCount: state.comments.filter((c) =>
          !c.archived && c.relPath === last.relPath && c.batchId && ids.has(c.batchId)).length,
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

export function acceptArgs(args: Record<string, unknown>)
{
  const versions: Record<string, string> = Object.create(null);
  if (args.versions && typeof args.versions === "object")
  {
    for (const [relPath, version] of Object.entries(args.versions))
    {
      if (typeof version === "string") versions[relPath] = version;
    }
  }
  const relPaths = Array.isArray(args.relPaths)
    ? args.relPaths.filter((p): p is string => typeof p === "string")
    : Object.keys(versions);
  return { ...reviewScopeFromArgs(args), relPaths, versions };
}

export function commentSelection(args: Record<string, unknown>)
{
  return {
    commentId: typeof args.commentId === "string" ? args.commentId : undefined,
    commentIds: Array.isArray(args.commentIds) ? args.commentIds.filter((id): id is string => typeof id === "string") : [],
    archiveSent: args.archiveSent === true,
  };
}

interface FileRange
{
  first: BatchFileEntry;
  last: BatchFileEntry;
  batchIds: string[];
  sources: Set<EditSource>;
  editCount: number;
  lastTouchedAt: number;
  isLiveLatest: boolean;
  reverted: boolean;
  limited: boolean;
  beforeKnown: boolean;
}

// A scope selects files. Only the uninterrupted tail of each live file can be undone.
function collectFileRanges(state: WorkspaceReviewState, batches: BatchRecord[], perTurn: boolean): Map<string, FileRange>
{
  const ranges = new Map<string, FileRange>();
  const last = batches.at(-1);
  if (!last) return ranges;
  const historical = perTurn && state.batches
    .filter((b) => (b.conversationId || "default") === (last.conversationId || "default"))
    .at(-1)?.batchId !== last.batchId;
  const byFile = new Map<string, Array<{ batch: BatchRecord; entry: BatchFileEntry }>>();
  for (const batch of batches)
  {
    for (const entry of batch.files)
    {
      const items = byFile.get(entry.relPath) ?? [];
      items.push({ batch, entry });
      byFile.set(entry.relPath, items);
    }
  }

  for (const [relPath, items] of byFile)
  {
    const file = state.files[relPath];
    const latest = file?.batchIds.at(-1);
    const end = items.findIndex((x) => x.batch.batchId === latest && !x.entry.turnReverted);
    const live = !historical && file?.status === "pending" && end >= 0;
    const tail = live ? end : items.length - 1;
    let start = live ? tail : 0;
    let pos = (file?.batchIds.length ?? 0) - 1;
    while (start > 0 && pos > 0)
    {
      const previous = items[start - 1]!;
      const next = items[start]!;
      // Interleaved writers are invisible after filtering by conversation. Check the
      // full per-file sequence as well as the bytes on both sides of each write.
      if (previous.batch.batchId !== file!.batchIds[pos - 1] ||
          previous.batch.conversationId !== next.batch.conversationId ||
          previous.entry.turnReverted || previous.entry.accepted ||
          (previous.entry.remainingAfterBlob ?? previous.entry.afterBlob) !== next.entry.beforeBlob ||
          !(previous.entry.beforeKnown ?? previous.batch.source !== "native") ||
          !(next.entry.beforeKnown ?? next.batch.source !== "native")) break;
      start--;
      pos--;
    }

    const head = items[start]!;
    const final = items[tail]!;
    const included = items.slice(start, tail + 1);
    ranges.set(relPath, {
      first: head.entry,
      last: final.entry,
      batchIds: included.map((x) => x.batch.batchId),
      sources: new Set(included.map((x) => x.batch.source ?? "fast")),
      editCount: included.length,
      lastTouchedAt: final.batch.timestamp,
      isLiveLatest: live,
      reverted: Boolean(final.entry.turnReverted),
      limited: live && pos > 0,
      // Pre-optimization native records may have inferred "created" from missing data.
      beforeKnown: head.entry.beforeKnown ?? head.batch.source !== "native",
    });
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

interface PreviewOptions extends ReviewScope
{
  workspaceId: string;
  relPath: string;
  mode?: "conversation" | "cumulative" | "batch";
  batchId?: string;
  commentId?: string;
  contextLines?: number;
  env?: NodeJS.ProcessEnv;
}

function versionFor(file: TrackedFileState, scope: ReviewScope, baseline: string | null, disk: string | null): string
{
  return sha256Buffer(Buffer.from(JSON.stringify([
    scope.conversationId, scope.turnId, file.relPath, file.batchIds.at(-1),
    file.baselineBlob, file.baselineExisted, baseline, disk,
  ])));
}

async function readPreview(state: WorkspaceReviewState, options: PreviewOptions)
{
  const env = options.env ?? process.env;
  const store = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  const mode = options.mode ?? "cumulative";
  const file = state.files[relPath];
  const comment = options.commentId
    ? state.comments.find((c) => c.id === options.commentId && c.relPath === relPath)
    : undefined;
  if (options.commentId && !comment?.afterBlob) return null;

  const scoped = options.conversationId || options.turnId;
  const range = mode === "batch" || comment ? undefined
    : scoped || mode === "conversation"
      ? (await conversationFiles(state, options, env)).get(relPath)
      : collectFileRanges(state, state.batches, false).get(relPath);
  const batch = mode === "batch" ? state.batches.find((b) => b.batchId === options.batchId) : undefined;
  const entry = batch?.files.find((e) => e.relPath === relPath);
  if (!comment && (mode === "batch" ? !entry : mode === "conversation" ? !range : !file)) return null;

  const cumulative = mode === "cumulative" && !comment;
  const first = entry ?? range?.first;
  const last = entry ?? range?.last;
  const batchId = comment?.batchId ?? batch?.batchId ?? range?.batchIds.at(-1);
  const absPath = last?.absPath ?? file?.absPath ?? path.resolve(state.workspacePath, relPath);
  const live = Boolean(!comment && file?.status === "pending" && range?.isLiveLatest);
  const before = comment ? comment.beforeBlob ?? null : cumulative ? file!.baselineBlob : first!.beforeBlob;
  const oldBuf = await readBlob(store, state.workspaceId, before);
  const created = comment ? !before : cumulative ? !file!.baselineExisted : first!.created;
  const known = comment ? !comment.beforeUnknown : cumulative ? file!.baselineKnown ?? range?.beforeKnown
    : entry ? entry.beforeKnown ?? batch?.source !== "native" : range?.beforeKnown;
  const beforeUnknown = !known || (!created && oldBuf === null);
  const current = live || (cumulative && !scoped);
  const newBuf = current
    ? await fs.readFile(absPath).catch(() => null)
    : await readBlob(store, state.workspaceId, comment?.afterBlob ?? last?.afterBlob ?? null);
  if (comment && (!newBuf || (before && !oldBuf))) return null;
  const after = newBuf ? sha256Buffer(newBuf) : null;
  const externallyModified = live && after !== file?.lastAfterBlob;
  const version = file && current
    ? versionFor(file, options, before, after)
    : JSON.stringify([batchId, before, after]);
  const status = last?.turnReverted ? "reverted" : last?.accepted ? "accepted" : file?.status ?? "accepted";
  const revertBlocked = !live ? "历史快照只读" : beforeUnknown || !range?.beforeKnown ? "缺少可靠的改前快照"
    : externallyModified ? "磁盘内容已变化，已保留外部修改"
    : cumulative && range.limited ? "请在对应会话中查看可撤销的修改" : undefined;
  const pendingIds = new Set(cumulative ? file!.batchIds : []);
  const pending = cumulative ? state.batches.filter((b) => pendingIds.has(b.batchId)) : [];
  const otherSources = pending.some((b) => (b.conversationId || "default") !== options.conversationId);
  const multipleTurns = new Set(pending.map((b) => b.turnId ?? b.batchId)).size > 1;
  const entries = pending.map((b) => b.files.find((e) => e.relPath === relPath));
  const incompleteHistory = pendingIds.size > pending.length || entries.some((entry) => !entry);
  const interveningEdits = entries.some((entry, index) =>
  {
    const previous = entries[index - 1];
    return previous && entry && (previous.remainingAfterBlob ?? previous.afterBlob) !== entry.beforeBlob;
  });
  return {
    file, range, oldBuf, newBuf, before, after,
    meta: {
      workspaceId: state.workspaceId, workspacePath: state.workspacePath,
      relPath, absPath, mode, batchId, commentId: comment?.id, conversationId: options.conversationId, turnId: options.turnId,
      version, isLiveLatest: live, status, reviewed: status !== "pending" || Boolean(file?.reviewed),
      created: created && !beforeUnknown, beforeUnknown, limited: range?.limited, revertBlocked,
      otherSources, multipleTurns, incompleteHistory, interveningEdits,
      external: isExternalToWorkspace(state.workspacePath, absPath),
      deletedOnDisk: current && !newBuf, externallyModified,
    },
  };
}

export async function getFileDiff(options: PreviewOptions): Promise<FileDiffResult | null>
{
  const env = options.env ?? process.env;
  const state = await readWorkspaceState(resolveReviewStoreRoot(env), options.workspaceId);
  if (!state) return null;
  const preview = await readPreview(state, options);
  if (!preview) return null;
  const { meta, oldBuf, newBuf, before, after } = preview;
  const isBinary = Boolean((oldBuf && isLikelyBinary(oldBuf)) || (newBuf && isLikelyBinary(newBuf)));
  const oldLines = oldBuf && !isBinary ? parseTextLines(oldBuf) : [];
  const newLines = newBuf && !isBinary ? parseTextLines(newBuf) : [];
  const context = Math.max(0, Math.min(20, Math.trunc(options.contextLines ?? 3)));
  const diff = buildUnifiedDiffHunks(oldLines, newLines, context);
  const comments = state.comments.filter((c) => options.commentId ? c.id === options.commentId :
    !c.archived && c.relPath === meta.relPath &&
    c.conversationId === options.conversationId && (!options.turnId || c.turnId === options.turnId) &&
    c.batchId === meta.batchId && c.beforeBlob === before && c.afterBlob === after);

  return {
    ...meta, ...diff, comments, isBinary,
    unchanged: Boolean(newBuf && oldBuf?.equals(newBuf)),
    oldTotalLines: oldLines.length, newTotalLines: newLines.length,
  };
}

type RevertOptions = ReviewScope & {
  workspaceId: string;
  relPath: string;
  expectedVersion?: string;
  env?: NodeJS.ProcessEnv;
};

interface HunkOptions
{
  hunkIndex: number;
  expectedHeader?: string;
  contextLines?: number;
}

// Keep the original bytes of untouched lines, including mixed endings and a missing final LF.
function rawLines(buf: Buffer): Buffer[]
{
  const lines: Buffer[] = [];
  let start = bomLength(buf);
  while (start < buf.length)
  {
    const lf = buf.indexOf(10, start);
    const end = lf < 0 ? buf.length : lf + 1;
    lines.push(buf.subarray(start, end));
    start = end;
  }
  return lines;
}

function restoreHunk(oldBuf: Buffer, current: Buffer, hunk: DiffHunk): Buffer
{
  const old = rawLines(oldBuf);
  const lines = rawLines(current);
  const bom = current.subarray(0, bomLength(current));
  const start = hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1;
  const replacement: Buffer[] = [];
  for (const line of hunk.lines)
  {
    if (line.type === "del") replacement.push(old[line.oldLine! - 1]!);
    if (line.type === "context") replacement.push(lines[line.newLine! - 1]!);
  }
  lines.splice(start, hunk.newCount, ...replacement);
  // An insertion at EOF can change the separator after the preceding context line.
  const previous = hunk.lines.find((l) => l.type !== "context");
  if (previous && lines.length)
  {
    const edge = Math.min(lines.length, start + hunk.lines.indexOf(previous)) - 1;
    const original = old[(hunk.oldCount ? hunk.oldStart - 1 : hunk.oldStart) + edge - start];
    if (edge >= 0 && original)
    {
      const hasSeparator = lines[edge]!.at(-1) === 10;
      const needsSeparator = edge < lines.length - 1 || original.at(-1) === 10;
      if (hasSeparator !== needsSeparator) lines[edge] = original;
    }
  }
  return Buffer.concat([bom, ...lines]);
}

function archiveComments(state: WorkspaceReviewState, status: "sent" | "accepted" | "reverted",
  matches: (c: ReviewComment) => boolean): void
{
  for (const c of state.comments)
  {
    if (!c.archived && c.batchId && matches(c))
    {
      c.archived = status;
      delete c.remainingLine;
      c.updatedAt = Date.now();
    }
  }
}

export function revertTrackedFile(options: RevertOptions): Promise<RevertResult>
{
  return revertSelection(options);
}

export function revertTrackedHunk(options: RevertOptions & HunkOptions): Promise<RevertResult>
{
  return revertSelection(options, options);
}

async function revertSelection(options: RevertOptions, part?: HunkOptions): Promise<RevertResult>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  const fail = (message: string, conflict = false): RevertResult => ({ ok: false, conflict, message, relPath });
  return withWorkspaceLock(options.workspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state) return fail("找不到审阅记录");
    const preview = await readPreview(state, {
      ...options, mode: options.conversationId || options.turnId ? "conversation" : "cumulative",
    });
    if (!preview?.file || !preview.range) return fail("找不到当前文件的审阅记录");
    const { meta, file, range, newBuf, oldBuf, before, after } = preview;
    if (!isSafeRevertTarget(file.absPath)) return fail("不能撤销此路径");
    if (meta.revertBlocked) return fail(meta.revertBlocked, meta.externallyModified);
    if (!newBuf || options.expectedVersion !== meta.version)
    {
      return fail("预览已过期，请重新检查差异。", true);
    }

    let hunk: DiffHunk | undefined;
    let restored = oldBuf;
    if (part)
    {
      if (meta.created || !oldBuf || isLikelyBinary(oldBuf) || isLikelyBinary(newBuf))
      {
        return fail("此文件仅支持整文件撤销");
      }
      const context = Math.max(0, Math.min(20, Math.trunc(part.contextLines ?? 3)));
      const diff = buildUnifiedDiffHunks(parseTextLines(oldBuf), parseTextLines(newBuf), context);
      hunk = diff.hunks[part.hunkIndex];
      if (diff.truncated || !hunk || part.expectedHeader !== hunk.header)
      {
        return fail("差异块已变化，请重新预览。", true);
      }
      restored = restoreHunk(oldBuf, newBuf, hunk);
    }

    if (restored)
    {
      await atomicWriteFile(file.absPath, restored, range.first.beforeMode ?? file.baselineMode);
    }
    else if (meta.created)
    {
      await fs.unlink(file.absPath);
    }
    else return fail("缺少可还原的原文");

    const hash = restored ? await writeBlob(storeRoot, options.workspaceId, restored) : null;
    const complete = hash === before;
    const affected = new Set(range.batchIds);
    archiveComments(state, "reverted", (c) =>
    {
      if (c.relPath !== relPath || !affected.has(c.batchId!)) return false;
      if (!hunk || complete) return true;
      if (!hash || c.line === null || c.beforeBlob !== before || (c.remainingLine?.afterBlob ?? c.afterBlob) !== after) return false;
      const line = c.remainingLine?.line ?? c.line;
      if (hunk.lines.some((l) => l.type !== "context" &&
          (c.side === "old" ? l.oldLine : l.newLine) === line)) return true;
      const shifted = c.side === "new" && line > hunk.newStart + Math.max(0, hunk.newCount - 1);
      c.remainingLine = { afterBlob: hash, line: shifted ? line + hunk.oldCount - hunk.newCount : line };
      return false;
    });
    file.reviewed = false;
    file.lastTouchedAt = Date.now();
    if (hash) file.lastAfterBlob = hash;
    if (hash && !complete) range.last.remainingAfterBlob = hash;
    if (complete)
    {
      for (const batch of state.batches)
      {
        if (!affected.has(batch.batchId)) continue;
        const item = batch.files.find((f) => f.relPath === relPath);
        if (item) item.turnReverted = true;
      }
      file.batchIds = file.batchIds.filter((id) => !affected.has(id));
      if (!file.batchIds.length || hash === file.baselineBlob)
      {
        file.status = "reverted";
        file.reviewed = true;
      }
      else
      {
        // A previous, still-pending edit may be separated from this one by a hand edit.
        const prior = state.batches.find((b) => b.batchId === file.batchIds.at(-1));
        const entry = prior?.files.find((f) => f.relPath === relPath);
        if (entry) file.lastAfterBlob = entry.remainingAfterBlob ?? entry.afterBlob;
      }
    }
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, message: hunk ? "已撤销选中差异块" : "已撤销本次预览中的修改", relPath, fileStatus: file.status };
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
  relPaths: string[];
  versions: Record<string, string>;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; acceptedCount: number; accepted: string[]; skipped: Array<{ relPath: string; reason: string }> }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  return withWorkspaceLock(options.workspaceId, async () =>
  {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    const accepted: string[] = [];
    const skipped: Array<{ relPath: string; reason: string }> = [];
    if (!state) return { ok: false, acceptedCount: 0, accepted, skipped };
    const scope = options.conversationId || options.turnId ? await conversationFiles(state, options, env) : null;

    // Validate each preview independently. A stale file keeps its pending state and comments.
    for (const relPath of new Set(options.relPaths.map(toPosixPath)))
    {
      const file = state.files[relPath];
      if (!file || file.status !== "pending" || (scope && !scope.get(relPath)?.isLiveLatest))
      {
        skipped.push({ relPath, reason: "审阅范围已变化" });
        continue;
      }
      const disk = await fs.readFile(file.absPath).catch(() => null);
      const hash = disk ? sha256Buffer(disk) : null;
      if (!disk || options.versions[relPath] !== versionFor(file, options, file.baselineBlob, hash))
      {
        skipped.push({ relPath, reason: disk ? "预览已过期" : "文件不可读取" });
        continue;
      }
      const ids = new Set(file.batchIds);
      for (const b of state.batches)
      {
        if (!ids.has(b.batchId)) continue;
        const entry = b.files.find((e) => e.relPath === relPath);
        if (entry) entry.accepted = true;
      }
      archiveComments(state, "accepted", (c) => c.relPath === relPath && ids.has(c.batchId!) &&
        (!options.conversationId || c.conversationId === options.conversationId));
      file.status = "accepted";
      file.reviewed = true;
      file.lastAfterBlob = await writeBlob(storeRoot, options.workspaceId, disk);
      file.baselineBlob = file.lastAfterBlob;
      file.baselineKnown = true;
      file.baselineExisted = true;
      file.created = false;
      accepted.push(relPath);
    }

    if (accepted.length) await writeWorkspaceState(storeRoot, state);
    return { ok: true, acceptedCount: accepted.length, accepted, skipped };
  });
}

export async function upsertReviewComment(options: ReviewScope & {
  expectedVersion?: string;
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
      if (!existing || existing.archived) return { ok: false, message: "批注已处理或已删除" };
      existing.body = body;
      existing.updatedAt = now;
      await writeWorkspaceState(storeRoot, state);
      return { ok: true, comment: existing };
    }

    const preview = await readPreview(state, {
      ...options, mode: options.conversationId ? "conversation" : "cumulative",
    });
    const owner = state.batches.find((b) => b.batchId === preview?.meta.batchId);
    if (!owner || !preview?.newBuf || (options.expectedVersion && options.expectedVersion !== preview.meta.version))
    {
      return { ok: false, message: "批注对应的版本已变化，请重新查看差异。" };
    }
    const comment: ReviewComment = {
      id: `c_${now.toString(36)}_${randomBytes(3).toString("hex")}`,
      conversationId: owner.conversationId || "default",
      turnId: options.turnId || owner.turnId || owner.batchId,
      batchId: owner.batchId,
      beforeBlob: preview.before,
      beforeUnknown: preview.meta.beforeUnknown,
      afterBlob: await writeBlob(storeRoot, state.workspaceId, preview.newBuf),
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
  commentIds?: string[];
  archiveSent?: boolean;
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
    // The client passes the exact IDs that were displayed or successfully sent.
    const ids = new Set(options.commentIds ?? []);
    if (options.commentId) ids.add(options.commentId);
    if (options.archiveSent)
    {
      archiveComments(state, "sent", (c) => ids.has(c.id));
    }
    else
    {
      state.comments = state.comments.filter((c) => !ids.has(c.id));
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
      // Mixed batches must drop resolved paths without hiding their pending siblings.
      state.batches = state.batches.filter((batch) =>
      {
        batch.files = batch.files.filter((item) => state.files[item.relPath]?.batchIds.includes(batch.batchId));
        return batch.files.length > 0;
      });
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

function collectReferencedBlobs(state: WorkspaceReviewState, keepArchived: boolean): Set<string>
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
  for (const c of state.comments)
  {
    if (c.archived && !keepArchived) continue;
    if (c.beforeBlob) refs.add(c.beforeBlob);
    if (c.afterBlob) refs.add(c.afterBlob);
  }
  return refs;
}

async function removeUnreferencedBlobs(
  storeRoot: string,
  state: WorkspaceReviewState,
  keepArchived = true,
): Promise<void>
{
  const refs = collectReferencedBlobs(state, keepArchived);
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
      trimBatches(st, 5);
      changed = true;
    }

    if (changed) await writeWorkspaceState(storeRoot, st);
    if (changed || st.comments.some((c) => c.archived))
    {
      // Under storage pressure an archived note still keeps its text and excerpt.
      await removeUnreferencedBlobs(storeRoot, st, false);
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
    const absPath = canonicalizeFilePathSync(trimmed);
    if (!isSafeRevertTarget(absPath)) continue;
    const key = process.platform === "win32" || process.platform === "darwin"
      ? absPath.toLowerCase()
      : absPath;
    if (seen.has(key)) continue;
    seen.add(key);

    try
    {
      const st = await fs.stat(absPath);
      if (!st.isFile() || st.size > 20 * 1024 * 1024) continue;
      const buf = await fs.readFile(absPath);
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

// A post-write event alone cannot prove a path was absent before the tool ran.
export async function recordNativePostEdit(options: {
  toolCallId: string;
  workspacePath: string;
  conversationId: string;
  lastUserInput?: string;
  toolName: string;
  targetPaths: string[];
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; recordedCount: number; reviewUrl?: string }>
{
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const id = options.toolCallId.trim();
  const snapshots = new Map<string, StagedNativeFileEntry>();
  if (id)
  {
    const file = pendingNativeFilePath(storeRoot, id);
    try
    {
      const staged = JSON.parse(await fs.readFile(file, "utf8")) as StagedNativeSnapshot;
      if (staged.toolCallId === id && Date.now() - staged.createdAt < 15 * 60 * 1000)
      {
        for (const item of staged.files) snapshots.set(normalizePathForCmp(item.absPath), item);
      }
    }
    catch
    {
      // Missing or unreadable preimages are reviewable but never revertible.
    }
    await fs.unlink(file).catch(() => {});
  }

  const writes: RecordedApplyWrite[] = [];
  for (const target of new Set(options.targetPaths.map((p) => canonicalizeFilePathSync(p))))
  {
    if (!isSafeRevertTarget(target)) continue;
    const newBuffer = await fs.readFile(target).catch(() => null);
    if (!newBuffer) continue;
    const item = snapshots.get(normalizePathForCmp(target));
    const originalBuffer = item?.contentBase64 != null ? Buffer.from(item.contentBase64, "base64") : null;
    if (originalBuffer?.equals(newBuffer)) continue;
    const created = item?.existed === false;
    writes.push({
      relPath: computeTrackedRelPath(options.workspacePath, target).relPath,
      absPath: target,
      existed: !created,
      created,
      beforeKnown: created || originalBuffer !== null,
      originalBuffer,
      originalMode: item?.mode ?? null,
      newBuffer,
      hunkCount: 1,
      lineDelta: parseTextLines(newBuffer).length - (originalBuffer ? parseTextLines(originalBuffer).length : 0),
    });
  }

  if (!writes.length) return { ok: true, recordedCount: 0 };
  const { reviewUrl } = await recordApplyEditsBatch({
    workspacePath: options.workspacePath,
    writes,
    summary: options.toolName + ": " + (writes.length === 1 ? writes[0]!.relPath : writes.length + " files"),
    source: "native",
    conversationId: options.conversationId,
    userPrompt: options.lastUserInput,
    hookCallId: id || undefined,
    env,
  });
  return { ok: true, recordedCount: writes.length, reviewUrl };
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
