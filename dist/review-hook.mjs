// agy-fast PreToolUse + PostToolUse + Stop Review Hook (bundled zero-dependency ESM)


// src/review-hook.ts
import path5 from "node:path";

// src/utils/review-store.ts
import { createHash, randomBytes } from "node:crypto";
import { existsSync, promises as fs3, readdirSync } from "node:fs";
import os2 from "node:os";
import path4 from "node:path";

// src/utils/fs-utils.ts
import path from "node:path";
var DEFAULT_IGNORE_DIRS = /* @__PURE__ */ new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".cache",
  ".turbo",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  ".tox",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".gradle",
  ".idea",
  "vendor"
]);
function toPosixPath(p) {
  return p.split(path.sep).join("/");
}

// src/utils/mcp-cwd.ts
import os from "node:os";
import path3 from "node:path";

// src/utils/session-workspace.ts
import fs from "node:fs";
import path2 from "node:path";

// src/utils/exec-utils.ts
var DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;
var strictUtf8Decoder = new TextDecoder("utf-8", { fatal: true });

// src/utils/snapshot.ts
var SNAPSHOT_COLLAPSE_DIRS = /* @__PURE__ */ new Set([
  "tmp",
  "temp",
  "output",
  "outputs",
  "artifacts",
  "ssl",
  "SSL",
  "playwright-report",
  "test-results",
  "coverage",
  "logs"
]);
var DEFAULT_IGNORE_DIRS_LOWER = new Set(
  [...DEFAULT_IGNORE_DIRS].map((d) => d.toLowerCase())
);
var SNAPSHOT_COLLAPSE_DIRS_LOWER = new Set(
  [...SNAPSHOT_COLLAPSE_DIRS].map((d) => d.toLowerCase())
);
var TIMEOUT_SENTINEL = Symbol("snapshot-timeout");
var MANIFEST_SKIP_SUBDIRS_LOWER = new Set(
  [
    "docs",
    "doc",
    "assets",
    "scripts",
    "test",
    "tests",
    "fixtures",
    "examples",
    ...SNAPSHOT_COLLAPSE_DIRS
  ].map((d) => d.toLowerCase())
);

// src/utils/session-workspace.ts
function canonicalizeDirSync(dirPath) {
  const resolved = path2.resolve(dirPath);
  try {
    return typeof fs.realpathSync.native === "function" ? fs.realpathSync.native(resolved) : fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}
function isSameOrSubdir(candidate, root) {
  const caseInsensitive = process.platform === "win32" || process.platform === "darwin";
  const normCandidate = caseInsensitive ? candidate.toLowerCase() : candidate;
  const normRoot = caseInsensitive ? root.toLowerCase() : root;
  const rel = path2.relative(normRoot, normCandidate);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${path2.sep}`) && !path2.isAbsolute(rel);
}

// src/utils/mcp-cwd.ts
function isExplicitAbsolutePath(trimmed, platform = process.platform) {
  if (!trimmed) return false;
  if (platform === "win32") {
    return /^[A-Za-z]:[\\/]/.test(trimmed) || /^\\\\[^\\/]+\\[^\\/]+/.test(trimmed);
  }
  return path3.posix.isAbsolute(trimmed);
}
function isSameDir(a, b, platform = process.platform) {
  const caseInsensitive = platform === "win32" || platform === "darwin";
  return caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
}
function isSameOrWithinDir(targetPath, containerDir, platform = process.platform) {
  const pathMod = platform === "win32" ? path3.win32 : path3.posix;
  const caseInsensitive = platform === "win32" || platform === "darwin";
  const normTarget = caseInsensitive ? targetPath.toLowerCase() : targetPath;
  const normContainer = caseInsensitive ? containerDir.toLowerCase() : containerDir;
  const rel = pathMod.relative(normContainer, normTarget);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${pathMod.sep}`) && !pathMod.isAbsolute(rel);
}
function detectNonWorkspaceCwd(env, currentCwd, platform = process.platform) {
  const pathMod = platform === "win32" ? path3.win32 : path3.posix;
  const canonCwd = platform === process.platform ? canonicalizeDirSync(currentCwd) : pathMod.resolve(currentCwd);
  if (pathMod.parse(canonCwd).root === canonCwd) {
    return { dir: canonCwd, place: "the filesystem root" };
  }
  const driveHome = platform === "win32" && typeof env.HOMEDRIVE === "string" && typeof env.HOMEPATH === "string" && env.HOMEDRIVE.trim() && env.HOMEPATH.trim() ? `${env.HOMEDRIVE.trim()}${env.HOMEPATH.trim()}` : "";
  const homes = [env.HOME, env.USERPROFILE, driveHome].map((h) => typeof h === "string" ? h.trim() : "").filter((h) => h && isExplicitAbsolutePath(h, platform));
  if (homes.length === 0 && env === process.env && platform === process.platform) {
    try {
      const osHome = os.homedir();
      if (isExplicitAbsolutePath(osHome, platform)) homes.push(osHome);
    } catch {
    }
  }
  for (const home of homes) {
    const canonHome = platform === process.platform ? canonicalizeDirSync(home) : pathMod.resolve(home);
    if (!home || pathMod.parse(canonHome).root === canonHome) continue;
    if (isSameDir(canonCwd, canonHome, platform)) {
      return { dir: canonCwd, place: "the home directory" };
    }
    if (isSameOrWithinDir(canonHome, canonCwd, platform)) {
      return { dir: canonCwd, place: "an ancestor of the home directory" };
    }
  }
  return null;
}

// src/utils/review-turns.ts
import { promises as fs2 } from "node:fs";
function awaitsAnswer(step) {
  if (step.tool_calls?.some((call) => call.name === "ask_question")) return true;
  const text = step.content?.trim() ?? "";
  return /[?？]$/.test(text) && !text.includes("sidecar://agy-fast/review/");
}
async function readTurnTimeline(file) {
  const starts = [];
  let waiting = false;
  let canStart = true;
  const raw = file ? await fs2.readFile(file, "utf8").catch(() => "") : "";
  for (const line of raw.split("\n")) {
    if (!line.includes("USER_INPUT") && !line.includes("PLANNER_RESPONSE")) continue;
    try {
      const step = JSON.parse(line);
      if (step.type === "PLANNER_RESPONSE") {
        waiting = awaitsAnswer(step);
        canStart = !waiting && step.status === "DONE" && !step.tool_calls?.length && Boolean(step.content?.trim());
      } else if (step.type === "USER_INPUT") {
        const timestamp = Date.parse(step.created_at ?? "");
        if (canStart && Number.isFinite(timestamp)) {
          const prompt = step.content?.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)?.[1]?.trim();
          starts.push({ timestamp, prompt: prompt?.slice(0, 240) });
        }
        waiting = false;
        canStart = false;
      }
    } catch {
    }
  }
  return { starts, waiting };
}

// src/utils/review-store.ts
var DEFAULT_MAX_STORE_MB = 100;
var MAX_BATCHES_PER_WORKSPACE = 200;
var workspaceLocks = /* @__PURE__ */ new Map();
function withWorkspaceLock(key, fn) {
  const prev = workspaceLocks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(
    () => {
      if (workspaceLocks.get(key) === cleanup) {
        workspaceLocks.delete(key);
      }
    },
    () => {
      if (workspaceLocks.get(key) === cleanup) {
        workspaceLocks.delete(key);
      }
    }
  );
  workspaceLocks.set(key, cleanup);
  return next;
}
function resolveReviewStoreRoot(env = process.env) {
  const explicit = env.AGY_FAST_REVIEW_DIR?.trim();
  if (explicit) {
    return path4.resolve(explicit);
  }
  const cacheDir = env.AGY_FAST_CACHE_DIR?.trim();
  if (cacheDir) {
    return path4.join(path4.resolve(cacheDir), "review-store");
  }
  return path4.join(os2.homedir(), ".gemini", "cache", "agy-fast", "review-store");
}
function getMaxStoreBytes(env = process.env) {
  const raw = env.AGY_FAST_REVIEW_MAX_MB?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.trunc(parsed * 1024 * 1024);
    }
  }
  return DEFAULT_MAX_STORE_MB * 1024 * 1024;
}
function computeWorkspaceId(workspacePath) {
  const canonical = canonicalizeDirSync(workspacePath);
  const key = process.platform === "win32" || process.platform === "darwin" ? canonical.toLowerCase() : canonical;
  return createHash("sha256").update(key, "utf8").digest("hex").slice(0, 16);
}
function sha256Buffer(buf) {
  return createHash("sha256").update(buf).digest("hex");
}
function workspaceDirPath(storeRoot, workspaceId) {
  return path4.join(storeRoot, "workspaces", workspaceId);
}
function workspaceStatePath(storeRoot, workspaceId) {
  return path4.join(workspaceDirPath(storeRoot, workspaceId), "state.json");
}
function workspaceBlobsDir(storeRoot, workspaceId) {
  return path4.join(workspaceDirPath(storeRoot, workspaceId), "blobs");
}
function blobFilePath(storeRoot, workspaceId, hash) {
  return path4.join(workspaceBlobsDir(storeRoot, workspaceId), `${hash}.bin`);
}
function activeConversationsPath(storeRoot) {
  return path4.join(storeRoot, "active-conversations.json");
}
function formatConversationTitle(conversationId, userInput, fallbackSummary) {
  const cleaned = (userInput ?? "").replace(/\s+/g, " ").trim();
  if (cleaned) {
    return cleaned.length > 44 ? `${cleaned.slice(0, 44)}\u2026` : cleaned;
  }
  const summary = (fallbackSummary ?? "").replace(/\s+/g, " ").trim();
  if (summary) {
    return summary.length > 44 ? `${summary.slice(0, 44)}\u2026` : summary;
  }
  if (conversationId === "default") {
    return "\u9ED8\u8BA4\u5BF9\u8BDD";
  }
  return `\u5BF9\u8BDD ${conversationId.slice(0, 8)}`;
}
async function readActiveConversationFile(storeRoot) {
  try {
    const raw = await fs3.readFile(activeConversationsPath(storeRoot), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && parsed.version === 1 && parsed.byWorkspace && typeof parsed.byWorkspace === "object") {
      return parsed;
    }
  } catch {
  }
  return { version: 1, byWorkspace: {} };
}
async function recordActiveConversationContext(options) {
  const conversationId = options.conversationId.trim();
  if (!conversationId) {
    return;
  }
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const now = Date.now();
  const explicitRaw = [];
  if (options.primaryWorkspace?.trim()) {
    explicitRaw.push(options.primaryWorkspace.trim());
  }
  for (const wp of options.workspacePaths ?? []) {
    if (typeof wp === "string" && wp.trim()) {
      explicitRaw.push(wp.trim());
    }
  }
  const allRaw = [...explicitRaw];
  if (options.cwd?.trim()) {
    allRaw.push(options.cwd.trim());
  }
  const canonicalizeValid = (list) => {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const item of list) {
      if (!path4.isAbsolute(item)) continue;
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
  await withWorkspaceLock("__active_conversations__", async () => {
    const data = await readActiveConversationFile(storeRoot);
    data.byConversation = data.byConversation ?? {};
    const prevLatest = data.latest;
    const prevConv = data.byConversation[conversationId];
    const resolveTitleFor = (prev) => {
      if (prev && prev.conversationId === conversationId && prev.title && !prev.title.startsWith("\u5BF9\u8BDD ")) {
        return prev.title;
      }
      return formatConversationTitle(conversationId, options.lastUserInput);
    };
    const existingValidRoots = Object.values(data.byWorkspace).map((e) => e.workspacePath).filter((p) => typeof p === "string" && p.length > 0 && isValidProjectRoot(p, env));
    let primaryWs;
    if (prevConv?.workspacePath && isValidProjectRoot(prevConv.workspacePath, env)) {
      const prevCanon = canonicalizeDirSync(prevConv.workspacePath);
      const promoted = findShallowestStrictAncestor(prevCanon, explicitRoots, env);
      primaryWs = promoted ?? prevCanon;
    } else {
      const picked = explicitRoots[0] ?? allCandidates[0];
      if (picked) {
        const promoted = isValidProjectRoot(picked, env) ? findShallowestStrictAncestor(picked, existingValidRoots, env) : null;
        primaryWs = promoted ?? picked;
      }
    }
    const latestEntry = {
      conversationId,
      title: resolveTitleFor(prevConv ?? prevLatest),
      ...options.lastUserInput?.trim() ? { lastUserInput: options.lastUserInput.trim().slice(0, 240) } : prevConv?.lastUserInput ? { lastUserInput: prevConv.lastUserInput } : {},
      ...primaryWs ? { workspacePath: primaryWs } : {},
      updatedAt: now
    };
    data.latest = latestEntry;
    data.byConversation[conversationId] = latestEntry;
    if (primaryWs) {
      const wsId = computeWorkspaceId(primaryWs);
      const prev = data.byWorkspace[wsId];
      data.byWorkspace[wsId] = {
        ...latestEntry,
        title: resolveTitleFor(prev ?? prevConv)
      };
      for (const [k, v] of Object.entries(data.byWorkspace)) {
        if (k !== wsId && v.workspacePath && isStrictSubdir(v.workspacePath, primaryWs)) {
          delete data.byWorkspace[k];
        }
      }
    }
    const cutoff = now - 7 * 24 * 60 * 60 * 1e3;
    for (const [k, v] of Object.entries(data.byWorkspace)) {
      if (v.updatedAt < cutoff) {
        delete data.byWorkspace[k];
      }
    }
    for (const [k, v] of Object.entries(data.byConversation)) {
      if (v.updatedAt < cutoff) {
        delete data.byConversation[k];
      }
    }
    await atomicWriteFile(activeConversationsPath(storeRoot), JSON.stringify(data, null, 2));
  });
}
async function resolveActiveConversation(storeRoot, workspaceId, fallbackSummary) {
  const data = await readActiveConversationFile(storeRoot);
  const byWs = data.byWorkspace[workspaceId];
  const now = Date.now();
  if (byWs && byWs.conversationId) {
    return {
      conversationId: byWs.conversationId,
      conversationTitle: byWs.title || formatConversationTitle(byWs.conversationId, byWs.lastUserInput, fallbackSummary),
      ...byWs.lastUserInput ? { userPrompt: byWs.lastUserInput } : {}
    };
  }
  if (data.latest && data.latest.conversationId && now - data.latest.updatedAt <= 5 * 60 * 1e3) {
    return {
      conversationId: data.latest.conversationId,
      conversationTitle: data.latest.title || formatConversationTitle(data.latest.conversationId, data.latest.lastUserInput, fallbackSummary),
      ...data.latest.lastUserInput ? { userPrompt: data.latest.lastUserInput } : {}
    };
  }
  return {
    conversationId: "default",
    conversationTitle: formatConversationTitle("default", void 0, fallbackSummary)
  };
}
async function findExistingAncestorWorkspaceRoot(storeRoot, targetDir, env) {
  const wsParent = path4.join(storeRoot, "workspaces");
  let ids;
  try {
    ids = await fs3.readdir(wsParent);
  } catch {
    return null;
  }
  const candidates = [];
  for (const id of ids) {
    const st = await readWorkspaceState(storeRoot, id);
    if (st && st.workspacePath) {
      candidates.push({ workspacePath: st.workspacePath, updatedAt: st.updatedAt });
    }
  }
  return findShallowestAncestor(targetDir, candidates, env)?.workspacePath ?? null;
}
async function resolveTargetWorkspaceAndConversation(options) {
  const { storeRoot, env } = options;
  const canonicalBase = canonicalizeDirSync(options.baseWorkspacePath);
  const data = await readActiveConversationFile(storeRoot);
  const byWsEntries = Object.values(data.byWorkspace ?? {}).filter((e) => Boolean(e.workspacePath));
  const byConvEntries = Object.values(data.byConversation ?? {}).filter((e) => Boolean(e.workspacePath));
  const allActiveEntries = [...byConvEntries, ...byWsEntries];
  if (options.conversationId?.trim()) {
    const cid = options.conversationId.trim();
    const anchored = data.byConversation?.[cid]?.workspacePath;
    let targetWs = canonicalBase;
    if (anchored && isValidProjectRoot(anchored, env)) {
      const canonAnchored = canonicalizeDirSync(anchored);
      targetWs = isStrictSubdir(canonAnchored, canonicalBase) && isValidProjectRoot(canonicalBase, env) ? canonicalBase : canonAnchored;
    } else {
      const anc = findShallowestAncestor(canonicalBase, byWsEntries, env);
      if (anc) {
        targetWs = anc.workspacePath;
      }
    }
    return {
      workspacePath: targetWs,
      conversationId: cid,
      conversationTitle: options.conversationTitle?.trim() || formatConversationTitle(cid, options.userPrompt, options.summary),
      ...options.userPrompt?.trim() ? { userPrompt: options.userPrompt.trim() } : {}
    };
  }
  const activeAnc = findShallowestAncestor(canonicalBase, allActiveEntries, env);
  if (activeAnc) {
    const matchingEntry = allActiveEntries.filter((e) => normalizePathForCmp(canonicalizeDirSync(e.workspacePath)) === normalizePathForCmp(activeAnc.workspacePath)).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (matchingEntry && matchingEntry.conversationId) {
      return {
        workspacePath: activeAnc.workspacePath,
        conversationId: matchingEntry.conversationId,
        conversationTitle: matchingEntry.title || formatConversationTitle(matchingEntry.conversationId, matchingEntry.lastUserInput, options.summary),
        ...matchingEntry.lastUserInput ? { userPrompt: matchingEntry.lastUserInput } : {}
      };
    }
    const wsId = computeWorkspaceId(activeAnc.workspacePath);
    const conv2 = await resolveActiveConversation(storeRoot, wsId, options.summary);
    return { workspacePath: activeAnc.workspacePath, ...conv2 };
  }
  const now = Date.now();
  if (data.latest && data.latest.conversationId && data.latest.workspacePath && isValidProjectRoot(data.latest.workspacePath, env) && now - data.latest.updatedAt <= 5 * 60 * 1e3) {
    return {
      workspacePath: canonicalizeDirSync(data.latest.workspacePath),
      conversationId: data.latest.conversationId,
      conversationTitle: data.latest.title || formatConversationTitle(data.latest.conversationId, data.latest.lastUserInput, options.summary),
      ...data.latest.lastUserInput ? { userPrompt: data.latest.lastUserInput } : {}
    };
  }
  if (options.defaultWorkspaceRoot?.trim() && isValidProjectRoot(options.defaultWorkspaceRoot, env)) {
    const canonDefault = canonicalizeDirSync(options.defaultWorkspaceRoot);
    if (isSameOrSubdir(canonicalBase, canonDefault)) {
      const conv2 = await resolveActiveConversation(storeRoot, computeWorkspaceId(canonDefault), options.summary);
      return { workspacePath: canonDefault, ...conv2 };
    }
  }
  const trackedAnc = await findExistingAncestorWorkspaceRoot(storeRoot, canonicalBase, env);
  if (trackedAnc) {
    const conv2 = await resolveActiveConversation(storeRoot, computeWorkspaceId(trackedAnc), options.summary);
    return { workspacePath: trackedAnc, ...conv2 };
  }
  const fallbackWs = inferFallbackProjectRoot(canonicalBase, env);
  const conv = await resolveActiveConversation(storeRoot, computeWorkspaceId(fallbackWs), options.summary);
  return { workspacePath: fallbackWs, ...conv };
}
function resolveTurnId(batches, conversationId, batchId) {
  for (let i = batches.length - 1; i >= 0; i--) {
    const prev = batches[i];
    if ((prev.conversationId || "default") !== conversationId) continue;
    if (prev.turnId && !prev.turnEnded) return prev.turnId;
    break;
  }
  return batchId;
}
async function finishReviewTurn(conversationId, transcriptPath, env = process.env) {
  const storeRoot = resolveReviewStoreRoot(env);
  const ids = await fs3.readdir(path4.join(storeRoot, "workspaces")).catch(() => []);
  let timeline;
  for (const id of ids) {
    await withWorkspaceLock(id, async () => {
      const state = await readWorkspaceState(storeRoot, id);
      if (!state) return;
      const batches = state.batches.filter((b) => b.conversationId === conversationId);
      const last = batches.at(-1);
      if (!last?.turnId || last.turnEnded) return;
      timeline ??= await readTurnTimeline(transcriptPath);
      if (timeline.waiting) return;
      const turn = batches.filter((b) => b.turnId === last.turnId);
      const first = turn[0];
      const request = timeline.starts.filter((s) => s.timestamp <= first.timestamp).at(-1);
      if (request?.prompt) first.userPrompt = request.prompt;
      for (const batch of turn) batch.turnEnded = true;
      await writeWorkspaceState(storeRoot, state);
    });
  }
}
async function copyBlobBetweenWorkspaces(storeRoot, fromWsId, toWsId, hash) {
  if (!hash || fromWsId === toWsId) {
    return;
  }
  const dest = blobFilePath(storeRoot, toWsId, hash);
  try {
    await fs3.access(dest);
    return;
  } catch {
  }
  const buf = await readBlob(storeRoot, fromWsId, hash);
  if (buf !== null) {
    await atomicWriteFile(dest, buf);
  }
}
async function withDualWorkspaceLocks(idA, idB, fn) {
  if (idA === idB) {
    return withWorkspaceLock(idA, fn);
  }
  const [first, second] = [idA, idB].sort();
  return withWorkspaceLock(first, () => withWorkspaceLock(second, fn));
}
async function removeEmptyWorkspaceDir(storeRoot, workspaceId) {
  const wsDir = workspaceDirPath(storeRoot, workspaceId);
  const blobsDir = workspaceBlobsDir(storeRoot, workspaceId);
  try {
    const blobFiles = await fs3.readdir(blobsDir);
    for (const name of blobFiles) {
      await fs3.unlink(path4.join(blobsDir, name)).catch(() => {
      });
    }
    await fs3.rmdir(blobsDir).catch(() => {
    });
  } catch {
  }
  await fs3.unlink(workspaceStatePath(storeRoot, workspaceId)).catch(() => {
  });
  await fs3.rmdir(wsDir).catch(() => {
  });
}
function mergeTrackedFileIntoState(targetState, relPath, absPath, incoming) {
  const existing = targetState.files[relPath];
  if (!existing) {
    targetState.files[relPath] = {
      ...incoming,
      relPath,
      absPath,
      batchIds: [...incoming.batchIds]
    };
    return;
  }
  const keepIncomingBaseline = incoming.firstTouchedAt < existing.firstTouchedAt;
  const keepIncomingLatest = incoming.lastTouchedAt >= existing.lastTouchedAt;
  const mergedBatchIds = /* @__PURE__ */ new Set([...existing.batchIds, ...incoming.batchIds]);
  const status = existing.status === "pending" || incoming.status === "pending" ? "pending" : keepIncomingLatest ? incoming.status : existing.status;
  const reviewed = status === "pending" ? existing.reviewed && incoming.reviewed : true;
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
    batchIds: [...mergedBatchIds]
  };
}
function matchBatchByTargets(state, now, absTargets, relTargets) {
  for (let i = state.batches.length - 1; i >= 0; i--) {
    const b = state.batches[i];
    if (now - b.timestamp > 3e4) break;
    if (b.conversationBound) continue;
    if (absTargets.size === 0 && relTargets.size === 0) {
      return b;
    }
    const overlap = b.files.some(
      (f) => absTargets.has(normalizePathForCmp(canonicalizeFilePathSync(f.absPath))) || relTargets.has(toPosixPath(f.relPath).toLowerCase())
    );
    if (overlap) {
      return b;
    }
  }
  return void 0;
}
async function bindLatestBatchToConversation(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const conversationId = options.conversationId.trim();
  if (!conversationId) {
    return { ok: false };
  }
  const incomingWs = canonicalizeDirSync(options.workspacePath);
  const activeBefore = await readActiveConversationFile(storeRoot);
  const anchoredWs = activeBefore.byConversation?.[conversationId]?.workspacePath;
  let targetWorkspacePath = incomingWs;
  if (anchoredWs && isValidProjectRoot(anchoredWs, env)) {
    const canonAnchored = canonicalizeDirSync(anchoredWs);
    targetWorkspacePath = isStrictSubdir(canonAnchored, incomingWs) && isValidProjectRoot(incomingWs, env) ? incomingWs : canonAnchored;
  }
  await recordActiveConversationContext({
    conversationId,
    lastUserInput: options.lastUserInput,
    cwd: targetWorkspacePath,
    primaryWorkspace: targetWorkspacePath,
    env
  });
  const targetWorkspaceId = computeWorkspaceId(targetWorkspacePath);
  const absTargets = /* @__PURE__ */ new Set();
  const relTargets = /* @__PURE__ */ new Set();
  for (const p of options.targetPaths ?? []) {
    if (!p || !p.trim()) continue;
    const trimmed = p.trim();
    if (path4.isAbsolute(trimmed)) {
      const canonAbs = canonicalizeFilePathSync(trimmed);
      absTargets.add(normalizePathForCmp(canonAbs));
      const { relPath } = computeTrackedRelPath(targetWorkspacePath, canonAbs);
      relTargets.add(relPath.toLowerCase());
      const { relPath: incomingRel } = computeTrackedRelPath(incomingWs, canonAbs);
      relTargets.add(incomingRel.toLowerCase());
    } else {
      const relPosix = toPosixPath(trimmed).toLowerCase();
      relTargets.add(relPosix);
      absTargets.add(normalizePathForCmp(canonicalizeFilePathSync(path4.resolve(incomingWs, trimmed))));
      absTargets.add(normalizePathForCmp(canonicalizeFilePathSync(path4.resolve(targetWorkspacePath, trimmed))));
    }
  }
  const bindInState = (state, matchedBatch) => {
    const existingConvBatch = state.batches.find(
      (b) => b.conversationId === conversationId && b.conversationTitle && !b.conversationTitle.startsWith("\u5BF9\u8BDD ")
    );
    const title = existingConvBatch?.conversationTitle ?? formatConversationTitle(conversationId, options.lastUserInput, matchedBatch.summary);
    const previous = state.batches.slice(0, state.batches.indexOf(matchedBatch));
    matchedBatch.turnId = resolveTurnId(previous, conversationId, matchedBatch.batchId);
    matchedBatch.conversationId = conversationId;
    matchedBatch.conversationTitle = title;
    matchedBatch.conversationBound = true;
    if (options.hookCallId) {
      matchedBatch.hookCallId = options.hookCallId;
    }
    matchedBatch.userPrompt = options.lastUserInput?.trim().slice(0, 240) || void 0;
  };
  const now = Date.now();
  const inPrimary = await withWorkspaceLock(targetWorkspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, targetWorkspaceId);
    if (!state || state.batches.length === 0) {
      return null;
    }
    if (options.hookCallId) {
      const alreadyBound = state.batches.find((b) => b.hookCallId === options.hookCallId);
      if (alreadyBound) {
        return { ok: true, batchId: alreadyBound.batchId };
      }
    }
    const matchedBatch = matchBatchByTargets(state, now, absTargets, relTargets);
    if (!matchedBatch) {
      return null;
    }
    bindInState(state, matchedBatch);
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, batchId: matchedBatch.batchId };
  });
  if (inPrimary) {
    return inPrimary;
  }
  const wsParent = path4.join(storeRoot, "workspaces");
  const allIds = await fs3.readdir(wsParent).catch(() => []);
  for (const sourceWorkspaceId of allIds) {
    if (sourceWorkspaceId === targetWorkspaceId) continue;
    const probe = await readWorkspaceState(storeRoot, sourceWorkspaceId);
    if (!probe || probe.batches.length === 0) continue;
    if (options.hookCallId) {
      const alreadyBound = probe.batches.find((b) => b.hookCallId === options.hookCallId);
      if (alreadyBound) {
        return { ok: true, batchId: alreadyBound.batchId };
      }
    }
    const candidate = matchBatchByTargets(probe, now, absTargets, relTargets);
    if (!candidate) continue;
    const relocated = await withDualWorkspaceLocks(sourceWorkspaceId, targetWorkspaceId, async () => {
      const sourceState = await readWorkspaceState(storeRoot, sourceWorkspaceId);
      if (!sourceState) return null;
      if (options.hookCallId) {
        const already = sourceState.batches.find((b) => b.hookCallId === options.hookCallId);
        if (already) return { ok: true, batchId: already.batchId };
      }
      const batchIdx = sourceState.batches.findIndex((b) => b.batchId === candidate.batchId);
      if (batchIdx < 0) return null;
      const batch = sourceState.batches[batchIdx];
      if (batch.conversationBound) return null;
      const existingTarget = await readWorkspaceState(storeRoot, targetWorkspaceId);
      const targetState = existingTarget ?? {
        version: 1,
        workspaceId: targetWorkspaceId,
        workspacePath: targetWorkspacePath,
        updatedAt: now,
        files: {},
        batches: [],
        comments: []
      };
      targetState.workspacePath = targetWorkspacePath;
      const movedFiles = [];
      for (const bf of batch.files) {
        await copyBlobBetweenWorkspaces(storeRoot, sourceWorkspaceId, targetWorkspaceId, bf.beforeBlob);
        await copyBlobBetweenWorkspaces(storeRoot, sourceWorkspaceId, targetWorkspaceId, bf.afterBlob);
        const { relPath: newRel } = computeTrackedRelPath(targetWorkspacePath, bf.absPath);
        movedFiles.push({ ...bf, relPath: newRel });
        const oldTracked = sourceState.files[bf.relPath];
        if (oldTracked) {
          await copyBlobBetweenWorkspaces(storeRoot, sourceWorkspaceId, targetWorkspaceId, oldTracked.baselineBlob);
          await copyBlobBetweenWorkspaces(storeRoot, sourceWorkspaceId, targetWorkspaceId, oldTracked.lastAfterBlob);
          const remainingIds = oldTracked.batchIds.filter((id) => id !== batch.batchId);
          mergeTrackedFileIntoState(targetState, newRel, bf.absPath, {
            ...oldTracked,
            batchIds: [batch.batchId],
            editCount: 1
          });
          if (remainingIds.length === 0) {
            delete sourceState.files[bf.relPath];
          } else {
            oldTracked.batchIds = remainingIds;
          }
        }
      }
      const movedBatch = { ...batch, files: movedFiles };
      if (!targetState.batches.some((b) => b.batchId === movedBatch.batchId)) {
        targetState.batches.push(movedBatch);
        targetState.batches.sort((a, b) => a.timestamp - b.timestamp);
      }
      bindInState(targetState, movedBatch);
      trimBatches(targetState, MAX_BATCHES_PER_WORKSPACE);
      await writeWorkspaceState(storeRoot, targetState);
      sourceState.batches.splice(batchIdx, 1);
      if (sourceState.batches.length === 0 && Object.keys(sourceState.files).length === 0) {
        await removeEmptyWorkspaceDir(storeRoot, sourceWorkspaceId);
      } else {
        await writeWorkspaceState(storeRoot, sourceState);
      }
      return { ok: true, batchId: movedBatch.batchId };
    });
    if (relocated) {
      return relocated;
    }
  }
  return { ok: false };
}
async function atomicWriteFile(filePath, data, mode) {
  const dir = path4.dirname(filePath);
  await fs3.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`;
  try {
    await fs3.writeFile(tmpPath, data);
    if (typeof mode === "number" && process.platform !== "win32") {
      try {
        await fs3.chmod(tmpPath, mode);
      } catch {
      }
    }
    for (let attempt = 0; ; attempt++) {
      try {
        await fs3.rename(tmpPath, filePath);
        break;
      } catch (err) {
        const code = err.code;
        const retryable = process.platform === "win32" && (code === "EPERM" || code === "EACCES" || code === "EBUSY");
        if (!retryable || attempt >= 5) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)));
      }
    }
  } catch (err) {
    try {
      await fs3.unlink(tmpPath);
    } catch {
    }
    throw err;
  }
}
async function writeBlob(storeRoot, workspaceId, buf) {
  const hash = sha256Buffer(buf);
  const target = blobFilePath(storeRoot, workspaceId, hash);
  try {
    await fs3.access(target);
    return hash;
  } catch {
    await atomicWriteFile(target, buf);
    return hash;
  }
}
async function readBlob(storeRoot, workspaceId, hash) {
  if (!hash) {
    return null;
  }
  try {
    return await fs3.readFile(blobFilePath(storeRoot, workspaceId, hash));
  } catch {
    return null;
  }
}
async function readWorkspaceState(storeRoot, workspaceId) {
  try {
    const raw = await fs3.readFile(workspaceStatePath(storeRoot, workspaceId), "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1 || typeof parsed.workspacePath !== "string") {
      return null;
    }
    recoverPendingFiles(parsed);
    const owners = new Map(parsed.batches.map((b) => [b.batchId, b]));
    for (const c of parsed.comments) {
      const owner = c.batchId && owners.get(c.batchId);
      if (owner && c.afterBlob) {
        c.conversationId = owner.conversationId || "default";
        c.turnId = owner.turnId ?? c.turnId;
      } else c.archived ??= "legacy";
    }
    return parsed;
  } catch {
    return null;
  }
}
function recoverPendingFiles(state) {
  const known = new Map(state.batches.map((b) => [b.batchId, b]));
  const missing = /* @__PURE__ */ new Map();
  for (const file of Object.values(state.files)) {
    const id = file.batchIds.at(-1);
    if (file.status !== "pending" || !id) continue;
    let group = known.get(id) ?? missing.get(id);
    if (group?.files.some((entry) => entry.relPath === file.relPath)) continue;
    if (!group) {
      group = {
        batchId: id,
        turnId: "pending-history",
        turnEnded: true,
        conversationId: "pending-history",
        conversationTitle: "\u5386\u53F2\u7F3A\u5931\u7684\u5F85\u5BA1\u6587\u4EF6",
        timestamp: file.lastTouchedAt,
        summary: "\u5386\u53F2\u7F3A\u5931\u7684\u5F85\u5BA1\u6587\u4EF6",
        files: []
      };
      missing.set(id, group);
    }
    group.files.push({
      relPath: file.relPath,
      absPath: file.absPath,
      beforeKnown: false,
      beforeExisted: file.baselineExisted,
      beforeBlob: file.baselineBlob,
      created: false,
      afterBlob: file.lastAfterBlob,
      hunkCount: 0,
      lineDelta: 0
    });
  }
  state.batches.unshift(...missing.values());
}
function trimBatches(state, limit) {
  if (state.batches.length <= limit) return;
  const old = state.batches.slice(0, -limit);
  const keep = old.flatMap((batch) => {
    const files = batch.files.filter((entry) => {
      const file = state.files[entry.relPath];
      return file?.status === "pending" && (file.batchIds.at(-1) === batch.batchId || state.comments.some((c) => !c.archived && c.batchId === batch.batchId && c.relPath === entry.relPath));
    });
    return files.length ? [{ ...batch, files }] : [];
  });
  state.batches = [...keep, ...state.batches.slice(-limit)];
}
async function writeWorkspaceState(storeRoot, state) {
  state.updatedAt = Date.now();
  await atomicWriteFile(
    workspaceStatePath(storeRoot, state.workspaceId),
    JSON.stringify(state, null, 2)
  );
}
function bomLength(buf) {
  return buf[0] === 239 && buf[1] === 187 && buf[2] === 191 ? 3 : 0;
}
function parseTextLines(buf) {
  const text = buf.toString("utf8", bomLength(buf));
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}
function normalizePathForCmp(p) {
  return process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p;
}
function canonicalizeFilePathSync(filePath) {
  const resolved = path4.resolve(filePath);
  const dir = path4.dirname(resolved);
  const base = path4.basename(resolved);
  if (!base || dir === resolved) {
    return resolved;
  }
  return path4.join(canonicalizeDirSync(dir), base);
}
function isStrictSubdir(candidate, ancestor) {
  const canonCand = canonicalizeDirSync(candidate);
  const canonAnc = canonicalizeDirSync(ancestor);
  if (normalizePathForCmp(canonCand) === normalizePathForCmp(canonAnc)) {
    return false;
  }
  return isSameOrSubdir(canonCand, canonAnc);
}
function isValidProjectRoot(dirPath, env) {
  if (!dirPath || !path4.isAbsolute(dirPath)) {
    return false;
  }
  const canon = canonicalizeDirSync(dirPath);
  return detectNonWorkspaceCwd(env, canon) === null;
}
function findShallowestAncestor(targetDir, candidates, env) {
  const canonTarget = canonicalizeDirSync(targetDir);
  let best = null;
  for (const cand of candidates) {
    if (!isValidProjectRoot(cand.workspacePath, env)) continue;
    const canonCand = canonicalizeDirSync(cand.workspacePath);
    if (!isSameOrSubdir(canonTarget, canonCand)) continue;
    const len = canonCand.length;
    if (!best || len < best.len || len === best.len && cand.updatedAt > best.updatedAt) {
      best = { workspacePath: canonCand, updatedAt: cand.updatedAt, len };
    }
  }
  return best ? { workspacePath: best.workspacePath, updatedAt: best.updatedAt } : null;
}
function findShallowestStrictAncestor(targetDir, candidates, env) {
  const canonTarget = canonicalizeDirSync(targetDir);
  let best = null;
  for (const cand of candidates) {
    if (!isValidProjectRoot(cand, env)) continue;
    const canonCand = canonicalizeDirSync(cand);
    if (!isStrictSubdir(canonTarget, canonCand)) continue;
    if (!best || canonCand.length < best.length) {
      best = canonCand;
    }
  }
  return best;
}
function isSafeRevertTarget(absPath) {
  if (!absPath || !path4.isAbsolute(absPath)) {
    return false;
  }
  const canon = canonicalizeFilePathSync(absPath);
  if (path4.parse(canon).root === canon) {
    return false;
  }
  const segments = toPosixPath(canon).split("/");
  if (segments.includes(".git")) {
    return false;
  }
  return true;
}
function computeTrackedRelPath(workspacePath, absPath) {
  const canonRoot = canonicalizeDirSync(workspacePath);
  const canonTarget = canonicalizeFilePathSync(absPath);
  const rel = path4.relative(normalizePathForCmp(canonRoot), normalizePathForCmp(canonTarget));
  if (rel && rel !== "." && !rel.startsWith("..") && !path4.isAbsolute(rel)) {
    const exactRel = path4.relative(canonRoot, canonTarget);
    return { relPath: toPosixPath(exactRel), external: false };
  }
  return { relPath: toPosixPath(canonTarget), external: true };
}
function hasUprojectFile(dirPath) {
  try {
    const entries = readdirSync(dirPath, { withFileTypes: true });
    return entries.some((e) => e.isFile() && e.name.toLowerCase().endsWith(".uproject"));
  } catch {
    return false;
  }
}
function inferFallbackProjectRoot(dirPath, env) {
  const startDir = canonicalizeDirSync(dirPath);
  if (detectNonWorkspaceCwd(env, startDir) !== null) {
    return startDir;
  }
  let cur = startDir;
  let foundUproject = null;
  let foundGit = null;
  for (let depth = 0; depth < 32; depth++) {
    if (detectNonWorkspaceCwd(env, cur) !== null) break;
    if (hasUprojectFile(cur)) {
      foundUproject = cur;
    }
    try {
      if (existsSync(path4.join(cur, ".git"))) {
        foundGit = cur;
      }
    } catch {
    }
    const parent = path4.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return foundUproject ?? foundGit ?? startDir;
}
async function recordApplyEditsBatch(options) {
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
    env
  });
  const workspacePath = resolved.workspacePath;
  const workspaceId = computeWorkspaceId(workspacePath);
  return withWorkspaceLock(workspaceId, async () => {
    const now = Date.now();
    const existing = await readWorkspaceState(storeRoot, workspaceId);
    const state = existing ?? {
      version: 1,
      workspaceId,
      workspacePath,
      updatedAt: now,
      files: {},
      batches: [],
      comments: []
    };
    state.workspacePath = workspacePath;
    const priorSameConv = state.batches.find(
      (b) => b.conversationId === resolved.conversationId && b.conversationTitle && !b.conversationTitle.startsWith("\u5BF9\u8BDD ")
    );
    const conversationId = resolved.conversationId;
    const conversationTitle = priorSameConv?.conversationTitle ?? resolved.conversationTitle;
    const batchId = `b_${now.toString(36)}_${randomBytes(3).toString("hex")}`;
    const batchFiles = [];
    const changedFiles = [];
    for (const w of options.writes) {
      const canonAbs = canonicalizeFilePathSync(w.absPath);
      const { relPath } = computeTrackedRelPath(workspacePath, canonAbs);
      const beforeBlob = w.existed && w.originalBuffer !== null ? await writeBlob(storeRoot, workspaceId, w.originalBuffer) : null;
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
        lineDelta: w.lineDelta
      });
      changedFiles.push({
        relPath,
        absPath: canonAbs,
        created: w.created,
        lineDelta: w.lineDelta
      });
      const prevFile = state.files[relPath];
      if (!prevFile || prevFile.status !== "pending") {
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
          batchIds: [batchId]
        };
      } else {
        prevFile.absPath = canonAbs;
        prevFile.lastAfterBlob = afterBlob;
        prevFile.lastTouchedAt = now;
        prevFile.editCount += 1;
        prevFile.reviewed = false;
        if (!prevFile.batchIds.includes(batchId)) {
          prevFile.batchIds.push(batchId);
        }
      }
    }
    state.batches.push({
      batchId,
      turnId: resolveTurnId(state.batches, conversationId, batchId),
      timestamp: now,
      summary: options.summary,
      ...options.verifyStatus ? { verifyStatus: options.verifyStatus } : {},
      source: options.source ?? "fast",
      conversationId,
      conversationTitle,
      ...resolved.userPrompt ? { userPrompt: resolved.userPrompt } : {},
      ...options.conversationId?.trim() ? { conversationBound: true } : {},
      ...options.hookCallId ? { hookCallId: options.hookCallId } : {},
      files: batchFiles
    });
    trimBatches(state, MAX_BATCHES_PER_WORKSPACE);
    await writeWorkspaceState(storeRoot, state);
    if (state.batches.length >= 20 && state.batches.length % 10 === 0) {
      await pruneStorageIfNeeded(storeRoot, getMaxStoreBytes(env)).catch(() => {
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
      changedFiles
    };
  });
}
async function computeDirSizeBytes(dir) {
  let total = 0;
  let entries;
  try {
    entries = await fs3.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path4.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await computeDirSizeBytes(full);
    } else if (entry.isFile()) {
      try {
        const st = await fs3.stat(full);
        total += st.size;
      } catch {
      }
    }
  }
  return total;
}
function collectReferencedBlobs(state, keepArchived) {
  const refs = /* @__PURE__ */ new Set();
  for (const file of Object.values(state.files)) {
    if (file.baselineBlob) refs.add(file.baselineBlob);
    if (file.lastAfterBlob) refs.add(file.lastAfterBlob);
  }
  for (const batch of state.batches) {
    for (const f of batch.files) {
      if (f.beforeBlob) refs.add(f.beforeBlob);
      if (f.afterBlob) refs.add(f.afterBlob);
    }
  }
  for (const c of state.comments) {
    if (c.archived && !keepArchived) continue;
    if (c.beforeBlob) refs.add(c.beforeBlob);
    if (c.afterBlob) refs.add(c.afterBlob);
  }
  return refs;
}
async function removeUnreferencedBlobs(storeRoot, state, keepArchived = true) {
  const refs = collectReferencedBlobs(state, keepArchived);
  const blobsDir = workspaceBlobsDir(storeRoot, state.workspaceId);
  let files;
  try {
    files = await fs3.readdir(blobsDir);
  } catch {
    return;
  }
  const graceCutoff = Date.now() - 6e4;
  for (const name of files) {
    if (!name.endsWith(".bin")) continue;
    const hash = name.slice(0, -4);
    if (!refs.has(hash)) {
      try {
        const target = path4.join(blobsDir, name);
        const st = await fs3.stat(target);
        if (st.mtimeMs >= graceCutoff) continue;
        await fs3.unlink(target);
      } catch {
      }
    }
  }
}
async function pruneStorageIfNeeded(storeRoot, maxBytes) {
  const wsParent = path4.join(storeRoot, "workspaces");
  let wsIds;
  try {
    wsIds = await fs3.readdir(wsParent);
  } catch {
    return;
  }
  const states = [];
  for (const id of wsIds) {
    const st = await readWorkspaceState(storeRoot, id);
    if (st) {
      await removeUnreferencedBlobs(storeRoot, st);
      states.push(st);
    }
  }
  let totalBytes = await computeDirSizeBytes(wsParent);
  if (totalBytes <= maxBytes) {
    return;
  }
  states.sort((a, b) => a.updatedAt - b.updatedAt);
  for (const st of states) {
    if (totalBytes <= maxBytes) break;
    let changed = false;
    for (const [relPath, file] of Object.entries(st.files)) {
      if (file.status !== "pending") {
        delete st.files[relPath];
        changed = true;
      }
    }
    if (st.batches.length > 5) {
      trimBatches(st, 5);
      changed = true;
    }
    if (changed) await writeWorkspaceState(storeRoot, st);
    if (changed || st.comments.some((c) => c.archived)) {
      await removeUnreferencedBlobs(storeRoot, st, false);
      totalBytes = await computeDirSizeBytes(wsParent);
    }
  }
}
function pendingNativeDir(storeRoot) {
  return path4.join(storeRoot, "pending-native");
}
function pendingNativeFilePath(storeRoot, toolCallId) {
  const safe = createHash("sha256").update(toolCallId, "utf8").digest("hex").slice(0, 24);
  return path4.join(pendingNativeDir(storeRoot), `${safe}.json`);
}
async function stageNativeEditSnapshot(options) {
  const toolCallId = options.toolCallId.trim();
  if (!toolCallId || options.filePaths.length === 0) return;
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const files = [];
  const seen = /* @__PURE__ */ new Set();
  for (const rawPath of options.filePaths) {
    const trimmed = rawPath.trim();
    if (!trimmed) continue;
    const absPath = canonicalizeFilePathSync(trimmed);
    if (!isSafeRevertTarget(absPath)) continue;
    const key = process.platform === "win32" || process.platform === "darwin" ? absPath.toLowerCase() : absPath;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const st = await fs3.stat(absPath);
      if (!st.isFile() || st.size > 20 * 1024 * 1024) continue;
      const buf = await fs3.readFile(absPath);
      files.push({
        absPath,
        existed: true,
        mode: st.mode,
        contentBase64: buf.toString("base64")
      });
    } catch (err) {
      if (err.code === "ENOENT") {
        files.push({
          absPath,
          existed: false,
          mode: null,
          contentBase64: null
        });
      }
    }
  }
  if (files.length === 0) return;
  const snapshot = {
    toolCallId,
    createdAt: Date.now(),
    files
  };
  await atomicWriteFile(pendingNativeFilePath(storeRoot, toolCallId), JSON.stringify(snapshot));
  try {
    const dir = pendingNativeDir(storeRoot);
    const entries = await fs3.readdir(dir);
    const cutoff = Date.now() - 15 * 60 * 1e3;
    for (const name of entries) {
      if (!name.endsWith(".json")) continue;
      const full = path4.join(dir, name);
      const st = await fs3.stat(full).catch(() => null);
      if (st && st.mtimeMs < cutoff) {
        await fs3.unlink(full).catch(() => {
        });
      }
    }
  } catch {
  }
}
async function recordNativePostEdit(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const id = options.toolCallId.trim();
  const snapshots = /* @__PURE__ */ new Map();
  if (id) {
    const file = pendingNativeFilePath(storeRoot, id);
    try {
      const staged = JSON.parse(await fs3.readFile(file, "utf8"));
      if (staged.toolCallId === id && Date.now() - staged.createdAt < 15 * 60 * 1e3) {
        for (const item of staged.files) snapshots.set(normalizePathForCmp(item.absPath), item);
      }
    } catch {
    }
    await fs3.unlink(file).catch(() => {
    });
  }
  const writes = [];
  for (const target of new Set(options.targetPaths.map((p) => canonicalizeFilePathSync(p)))) {
    if (!isSafeRevertTarget(target)) continue;
    const newBuffer = await fs3.readFile(target).catch(() => null);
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
      lineDelta: parseTextLines(newBuffer).length - (originalBuffer ? parseTextLines(originalBuffer).length : 0)
    });
  }
  if (!writes.length) return { ok: true, recordedCount: 0 };
  const { reviewUrl } = await recordApplyEditsBatch({
    workspacePath: options.workspacePath,
    writes,
    summary: options.toolName + ": " + (writes.length === 1 ? writes[0].relPath : writes.length + " files"),
    source: "native",
    conversationId: options.conversationId,
    userPrompt: options.lastUserInput,
    hookCallId: id || void 0,
    env
  });
  return { ok: true, recordedCount: writes.length, reviewUrl };
}

// src/review-hook.ts
var MAX_STDIN_BYTES = 512 * 1024;
var NATIVE_WRITE_TOOLS = /* @__PURE__ */ new Set([
  "edit_file",
  "write_file",
  "replace_file_content",
  "multi_replace_file_content",
  "write_to_file"
]);
async function readStdin(timeoutMs = 1e3) {
  return new Promise((resolve) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("close", onEnd);
      process.stdin.off("error", onEnd);
      process.stdin.on("error", () => {
      });
      process.stdin.pause();
      if (typeof process.stdin.unref === "function") {
        process.stdin.unref();
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    };
    const onData = (chunk) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      const remaining = MAX_STDIN_BYTES - totalBytes;
      if (remaining <= 0) {
        finish();
        return;
      }
      if (buf.length > remaining) {
        chunks.push(buf.subarray(0, remaining));
        totalBytes += remaining;
        finish();
        return;
      }
      chunks.push(buf);
      totalBytes += buf.length;
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (text.startsWith("{") && text.endsWith("}")) {
        try {
          JSON.parse(text);
          finish();
        } catch {
        }
      }
    };
    const onEnd = () => finish();
    const timer = setTimeout(finish, timeoutMs);
    timer.unref();
    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.on("close", onEnd);
    process.stdin.on("error", onEnd);
  });
}
function writeAndExit(payload) {
  let exited = false;
  const done = () => {
    if (exited) return;
    exited = true;
    process.exit(0);
  };
  const failsafe = setTimeout(done, 150);
  failsafe.unref();
  process.stdout.on("error", done);
  try {
    process.stdout.write(payload, done);
  } catch {
    done();
  }
}
function extractEditTargetPaths(rawEdits, baseCwd) {
  let list = null;
  if (Array.isArray(rawEdits)) {
    list = rawEdits;
  } else if (typeof rawEdits === "string" && rawEdits.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(rawEdits);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = null;
    }
  }
  if (!list) return [];
  const out = [];
  for (const item of list) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const p = item.path;
      if (typeof p === "string" && p.trim()) {
        const trimmed = p.trim();
        out.push(
          path5.isAbsolute(trimmed) ? path5.resolve(trimmed) : baseCwd ? path5.resolve(baseCwd, trimmed) : trimmed
        );
      }
    }
  }
  return out;
}
function extractNativeTargetPaths(args, baseCwd) {
  if (args.ArtifactMetadata !== void 0 && args.ArtifactMetadata !== null) {
    return [];
  }
  const candidates = [
    args.Path,
    args.TargetFile,
    args.path,
    args.file_path,
    args.filePath
  ];
  const out = [];
  for (const val of candidates) {
    if (typeof val === "string" && val.trim()) {
      const trimmed = val.trim();
      const resolved = path5.isAbsolute(trimmed) ? trimmed : baseCwd ? path5.resolve(baseCwd, trimmed) : "";
      if (resolved) out.push(resolved);
    }
  }
  return out;
}
function resolveEffectiveWorkspace(argCwd, payloadCwd, workspacePaths, targetPaths) {
  const validWs = workspacePaths.filter((w) => w && path5.isAbsolute(w));
  const normalize = (p) => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p).replace(/[\\/]+$/, "");
  if (validWs.length > 0) {
    for (const ws of validWs) {
      const normWs = normalize(ws);
      const containsTarget = targetPaths.some((tp) => {
        if (!path5.isAbsolute(tp)) return false;
        const normTp = normalize(tp);
        return normTp === normWs || normTp.startsWith(normWs + path5.sep) || normTp.startsWith(normWs + "/");
      });
      if (containsTarget) return ws;
      if (argCwd && path5.isAbsolute(argCwd)) {
        const normArg = normalize(argCwd);
        if (normArg === normWs || normArg.startsWith(normWs + path5.sep) || normArg.startsWith(normWs + "/")) {
          return ws;
        }
      }
    }
    return validWs[0];
  }
  if (payloadCwd && path5.isAbsolute(payloadCwd)) return payloadCwd;
  if (argCwd && path5.isAbsolute(argCwd)) return argCwd;
  return "";
}
async function handleToolUse(payload, before) {
  const conversationId = (typeof payload.conversationId === "string" ? payload.conversationId : "") || (typeof payload.conversation_id === "string" ? payload.conversation_id : "");
  if (!conversationId.trim()) {
    writeAndExit("{}\n");
    return;
  }
  const lastUserInput = (typeof payload.lastUserInput === "string" ? payload.lastUserInput : "") || (typeof payload.last_user_input === "string" ? payload.last_user_input : "");
  const toolCall = payload.toolCall ?? payload.tool_call;
  const toolName = typeof toolCall?.name === "string" ? toolCall.name : "";
  const toolCallId = typeof toolCall?.id === "string" ? toolCall.id.trim() : "";
  let toolArgs = toolCall?.args && typeof toolCall.args === "object" && !Array.isArray(toolCall.args) ? toolCall.args : {};
  const rawWorkspacePaths = (Array.isArray(payload.workspacePaths) ? payload.workspacePaths : Array.isArray(payload.workspace_paths) ? payload.workspace_paths : []).filter((p) => typeof p === "string" && p.trim().length > 0);
  const payloadCwd = typeof payload.cwd === "string" && payload.cwd.trim() ? payload.cwd.trim() : "";
  if (before) {
    if (NATIVE_WRITE_TOOLS.has(toolName) && toolCallId) {
      await stageNativeEditSnapshot({
        toolCallId,
        filePaths: extractNativeTargetPaths(toolArgs, payloadCwd || rawWorkspacePaths[0] || "")
      });
    }
    writeAndExit("{}\n");
    return;
  }
  if (NATIVE_WRITE_TOOLS.has(toolName)) {
    if (payload.error && payload.error.trim()) {
      writeAndExit("{}\n");
      return;
    }
    const baseCwd = payloadCwd || rawWorkspacePaths[0] || "";
    const targetPaths2 = extractNativeTargetPaths(toolArgs, baseCwd);
    const effectiveWorkspace2 = resolveEffectiveWorkspace("", payloadCwd, rawWorkspacePaths, targetPaths2);
    let reviewUrl;
    if (effectiveWorkspace2 && targetPaths2.length > 0) {
      const recorded = await recordNativePostEdit({
        toolCallId,
        workspacePath: effectiveWorkspace2,
        conversationId: conversationId.trim(),
        ...lastUserInput.trim() ? { lastUserInput: lastUserInput.trim() } : {},
        toolName,
        targetPaths: targetPaths2,
        env: process.env
      });
      reviewUrl = recorded.reviewUrl;
    }
    await recordActiveConversationContext({
      conversationId: conversationId.trim(),
      ...lastUserInput.trim() ? { lastUserInput: lastUserInput.trim() } : {},
      cwd: effectiveWorkspace2 || payloadCwd || void 0,
      primaryWorkspace: rawWorkspacePaths[0] || effectiveWorkspace2 || void 0,
      workspacePaths: rawWorkspacePaths,
      env: process.env
    });
    if (reviewUrl && typeof payload.result === "string") {
      const result = payload.result ? payload.result + "\n" : "";
      writeAndExit(JSON.stringify({ overwriteResult: `${result}Review URL: ${reviewUrl}` }) + "\n");
      return;
    }
    writeAndExit("{}\n");
    return;
  }
  if (toolName === "call_mcp_tool") {
    const innerTool = typeof toolArgs.ToolName === "string" ? toolArgs.ToolName : "";
    if (innerTool !== "apply_edits") {
      writeAndExit("{}\n");
      return;
    }
    if (toolArgs.Arguments && typeof toolArgs.Arguments === "object" && !Array.isArray(toolArgs.Arguments)) {
      toolArgs = toolArgs.Arguments;
    }
  } else if (toolName && !toolName.includes("apply_edits") && toolName !== "mcp_tool") {
    writeAndExit("{}\n");
    return;
  }
  const argCwd = typeof toolArgs.cwd === "string" && toolArgs.cwd.trim() ? toolArgs.cwd.trim() : "";
  const resolveBase = argCwd || payloadCwd || rawWorkspacePaths[0] || "";
  const targetPaths = extractEditTargetPaths(toolArgs.edits, resolveBase);
  const effectiveWorkspace = resolveEffectiveWorkspace(
    argCwd,
    payloadCwd,
    rawWorkspacePaths,
    targetPaths
  );
  if (effectiveWorkspace) {
    await bindLatestBatchToConversation({
      workspacePath: effectiveWorkspace,
      conversationId: conversationId.trim(),
      ...lastUserInput.trim() ? { lastUserInput: lastUserInput.trim() } : {},
      targetPaths,
      ...toolCallId ? { hookCallId: toolCallId } : {},
      env: process.env
    });
  } else {
    await recordActiveConversationContext({
      conversationId: conversationId.trim(),
      ...lastUserInput.trim() ? { lastUserInput: lastUserInput.trim() } : {},
      cwd: payloadCwd || void 0,
      workspacePaths: rawWorkspacePaths,
      env: process.env
    });
  }
  writeAndExit("{}\n");
}
async function main() {
  try {
    if (process.env.AGY_FAST_REVIEW_APP === "0") {
      writeAndExit("{}\n");
      return;
    }
    const raw = (await readStdin()).trim();
    if (!raw) {
      writeAndExit("{}\n");
      return;
    }
    const payload = JSON.parse(raw);
    const eventName = (typeof payload.hookEventName === "string" ? payload.hookEventName : "") || (typeof payload.hook_event_name === "string" ? payload.hook_event_name : "");
    if (eventName === "Stop") {
      const conversationId = (payload.conversationId || payload.conversation_id || "").trim();
      if (conversationId && (payload.fullyIdle ?? payload.fully_idle) !== false) {
        const reason = payload.terminationReason ?? payload.termination_reason;
        const canceled = reason === "USER_CANCELED" || reason === "ERROR";
        await finishReviewTurn(conversationId, canceled ? void 0 : payload.transcriptPath ?? payload.transcript_path);
      }
      writeAndExit("{}\n");
      return;
    }
    if (eventName && eventName !== "PostToolUse" && eventName !== "PreToolUse") {
      writeAndExit("{}\n");
      return;
    }
    await handleToolUse(payload, eventName === "PreToolUse");
  } catch {
    writeAndExit("{}\n");
  }
}
void main();
