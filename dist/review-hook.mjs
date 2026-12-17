// agy-fast PostToolUse + Stop Review Hook (bundled zero-dependency ESM)


// src/review-hook.ts
import path4 from "node:path";

// src/utils/review-store.ts
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { promises as fs3 } from "node:fs";
import os from "node:os";
import path3 from "node:path";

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

// src/utils/review-turns.ts
import { promises as fs } from "node:fs";
function awaitsAnswer(step) {
  if (step.tool_calls?.some((call) => call.name === "ask_question")) return true;
  const text = step.content?.trim() ?? "";
  return /[?？]$/.test(text) && !text.includes("sidecar://agy-fast/review/");
}
async function readTurnTimeline(file) {
  const starts = [];
  let waiting = false;
  let canStart = true;
  const raw = file ? await fs.readFile(file, "utf8").catch(() => "") : "";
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

// src/utils/session-workspace.ts
import fs2 from "node:fs";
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
    return typeof fs2.realpathSync.native === "function" ? fs2.realpathSync.native(resolved) : fs2.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

// src/utils/review-store.ts
var DEFAULT_MAX_STORE_MB = 100;
var MAX_BATCHES_PER_WORKSPACE = 80;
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
    return path3.resolve(explicit);
  }
  const cacheDir = env.AGY_FAST_CACHE_DIR?.trim();
  if (cacheDir) {
    return path3.join(path3.resolve(cacheDir), "review-store");
  }
  return path3.join(os.homedir(), ".gemini", "cache", "agy-fast", "review-store");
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
  return path3.join(storeRoot, "workspaces", workspaceId);
}
function workspaceStatePath(storeRoot, workspaceId) {
  return path3.join(workspaceDirPath(storeRoot, workspaceId), "state.json");
}
function workspaceBlobsDir(storeRoot, workspaceId) {
  return path3.join(workspaceDirPath(storeRoot, workspaceId), "blobs");
}
function blobFilePath(storeRoot, workspaceId, hash) {
  return path3.join(workspaceBlobsDir(storeRoot, workspaceId), `${hash}.bin`);
}
function activeConversationsPath(storeRoot) {
  return path3.join(storeRoot, "active-conversations.json");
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
  const candidates = /* @__PURE__ */ new Set();
  if (options.cwd?.trim()) {
    candidates.add(canonicalizeDirSync(options.cwd.trim()));
  }
  for (const wp of options.workspacePaths ?? []) {
    if (typeof wp === "string" && wp.trim()) {
      candidates.add(canonicalizeDirSync(wp.trim()));
    }
  }
  await withWorkspaceLock("__active_conversations__", async () => {
    const data = await readActiveConversationFile(storeRoot);
    const prevLatest = data.latest;
    const resolveTitleFor = (prev) => {
      if (prev && prev.conversationId === conversationId && prev.title && !prev.title.startsWith("\u5BF9\u8BDD ")) {
        return prev.title;
      }
      return formatConversationTitle(conversationId, options.lastUserInput);
    };
    const primaryWs = [...candidates][0];
    const latestEntry = {
      conversationId,
      title: resolveTitleFor(prevLatest),
      ...options.lastUserInput?.trim() ? { lastUserInput: options.lastUserInput.trim().slice(0, 240) } : {},
      ...primaryWs ? { workspacePath: primaryWs } : {},
      updatedAt: now
    };
    data.latest = latestEntry;
    for (const wsPath of candidates) {
      const wsId = computeWorkspaceId(wsPath);
      const prev = data.byWorkspace[wsId];
      data.byWorkspace[wsId] = {
        conversationId,
        title: resolveTitleFor(prev),
        ...options.lastUserInput?.trim() ? { lastUserInput: options.lastUserInput.trim().slice(0, 240) } : {},
        workspacePath: wsPath,
        updatedAt: now
      };
    }
    const cutoff = now - 7 * 24 * 60 * 60 * 1e3;
    for (const [k, v] of Object.entries(data.byWorkspace)) {
      if (v.updatedAt < cutoff) {
        delete data.byWorkspace[k];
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
  const ids = await fs3.readdir(path3.join(storeRoot, "workspaces")).catch(() => []);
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
async function bindLatestBatchToConversation(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const workspacePath = canonicalizeDirSync(options.workspacePath);
  const workspaceId = computeWorkspaceId(workspacePath);
  const conversationId = options.conversationId.trim();
  if (!conversationId) {
    return { ok: false };
  }
  await recordActiveConversationContext({
    conversationId,
    lastUserInput: options.lastUserInput,
    cwd: workspacePath,
    env
  });
  const normalizedTargets = new Set(
    (options.targetPaths ?? []).map((p) => {
      const rel = path3.isAbsolute(p) ? path3.relative(workspacePath, p) : p;
      return toPosixPath(rel).toLowerCase();
    })
  );
  return withWorkspaceLock(workspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, workspaceId);
    if (!state || state.batches.length === 0) {
      return { ok: false };
    }
    const now = Date.now();
    if (options.hookCallId) {
      const alreadyBound = state.batches.find((b) => b.hookCallId === options.hookCallId);
      if (alreadyBound) {
        return { ok: true, batchId: alreadyBound.batchId };
      }
    }
    let matchedBatch;
    for (let i = state.batches.length - 1; i >= 0; i--) {
      const b = state.batches[i];
      if (now - b.timestamp > 3e4) break;
      if (b.conversationBound) continue;
      if (normalizedTargets.size === 0) {
        matchedBatch = b;
        break;
      }
      const overlap = b.files.some((f) => normalizedTargets.has(f.relPath.toLowerCase()));
      if (overlap) {
        matchedBatch = b;
        break;
      }
    }
    if (!matchedBatch) {
      return { ok: false };
    }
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
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, batchId: matchedBatch.batchId };
  });
}
async function atomicWriteFile(filePath, data, mode) {
  const dir = path3.dirname(filePath);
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
    await fs3.rename(tmpPath, filePath);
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
    return parsed;
  } catch {
    return null;
  }
}
async function writeWorkspaceState(storeRoot, state) {
  state.updatedAt = Date.now();
  await atomicWriteFile(
    workspaceStatePath(storeRoot, state.workspaceId),
    JSON.stringify(state, null, 2)
  );
}
function parseTextLines(buf) {
  const hasBom = buf.length >= 3 && buf[0] === 239 && buf[1] === 187 && buf[2] === 191;
  const raw = (hasBom ? buf.subarray(3) : buf).toString("utf8");
  const crlfCount = (raw.match(/\r\n/g) ?? []).length;
  const lfCount = (raw.match(/(?<!\r)\n/g) ?? []).length;
  const eol = crlfCount > lfCount ? "\r\n" : "\n";
  if (raw.length === 0) {
    return { lines: [], eol, hasTrailingNewline: false, hasBom };
  }
  const normalized = raw.replace(/\r\n/g, "\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  const stripped = hasTrailingNewline ? normalized.slice(0, -1) : normalized;
  const lines = stripped.split("\n");
  return { lines, eol, hasTrailingNewline, hasBom };
}
function isPathInsideWorkspace(workspacePath, targetPath) {
  const canonRoot = canonicalizeDirSync(workspacePath);
  const resolvedTarget = path3.resolve(targetPath);
  const normRoot = process.platform === "win32" || process.platform === "darwin" ? canonRoot.toLowerCase() : canonRoot;
  const normTarget = process.platform === "win32" || process.platform === "darwin" ? resolvedTarget.toLowerCase() : resolvedTarget;
  const rel = path3.relative(normRoot, normTarget);
  if (!rel || rel === ".") {
    return false;
  }
  if (rel.startsWith("..") || path3.isAbsolute(rel)) {
    return false;
  }
  const segments = toPosixPath(rel).split("/");
  if (segments.includes(".git")) {
    return false;
  }
  return true;
}
async function recordApplyEditsBatch(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const workspacePath = canonicalizeDirSync(options.workspacePath);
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
    const resolvedConv = options.conversationId?.trim() ? {
      conversationId: options.conversationId.trim(),
      conversationTitle: options.conversationTitle?.trim() || formatConversationTitle(options.conversationId.trim(), options.userPrompt, options.summary),
      ...options.userPrompt?.trim() ? { userPrompt: options.userPrompt.trim() } : {}
    } : await resolveActiveConversation(storeRoot, workspaceId, options.summary);
    const priorSameConv = state.batches.find(
      (b) => b.conversationId === resolvedConv.conversationId && b.conversationTitle && !b.conversationTitle.startsWith("\u5BF9\u8BDD ")
    );
    const conversationId = resolvedConv.conversationId;
    const conversationTitle = priorSameConv?.conversationTitle ?? resolvedConv.conversationTitle;
    const batchId = `b_${now.toString(36)}_${randomBytes(3).toString("hex")}`;
    const batchFiles = [];
    const changedFiles = [];
    for (const w of options.writes) {
      const relPath = toPosixPath(w.relPath);
      const beforeBlob = w.existed && w.originalBuffer !== null ? await writeBlob(storeRoot, workspaceId, w.originalBuffer) : null;
      const afterBlob = await writeBlob(storeRoot, workspaceId, w.newBuffer);
      batchFiles.push({
        relPath,
        absPath: w.absPath,
        created: w.created,
        beforeExisted: w.existed,
        beforeBlob,
        afterBlob,
        hunkCount: w.hunkCount,
        lineDelta: w.lineDelta
      });
      changedFiles.push({
        relPath,
        absPath: w.absPath,
        created: w.created,
        lineDelta: w.lineDelta
      });
      const prevFile = state.files[relPath];
      if (!prevFile || prevFile.status !== "pending") {
        state.files[relPath] = {
          relPath,
          absPath: w.absPath,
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
          batchIds: [batchId]
        };
      } else {
        prevFile.absPath = w.absPath;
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
      ...resolvedConv.userPrompt ? { userPrompt: resolvedConv.userPrompt } : {},
      ...options.conversationId?.trim() ? { conversationBound: true } : {},
      ...options.hookCallId ? { hookCallId: options.hookCallId } : {},
      files: batchFiles
    });
    if (state.batches.length > MAX_BATCHES_PER_WORKSPACE) {
      state.batches = state.batches.slice(state.batches.length - MAX_BATCHES_PER_WORKSPACE);
    }
    await writeWorkspaceState(storeRoot, state);
    pruneStorageIfNeeded(storeRoot, getMaxStoreBytes(env)).catch(() => {
    });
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
    const full = path3.join(dir, entry.name);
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
function collectReferencedBlobs(state) {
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
  return refs;
}
async function removeUnreferencedBlobs(storeRoot, state) {
  const refs = collectReferencedBlobs(state);
  const blobsDir = workspaceBlobsDir(storeRoot, state.workspaceId);
  let files;
  try {
    files = await fs3.readdir(blobsDir);
  } catch {
    return;
  }
  for (const name of files) {
    if (!name.endsWith(".bin")) continue;
    const hash = name.slice(0, -4);
    if (!refs.has(hash)) {
      try {
        await fs3.unlink(path3.join(blobsDir, name));
      } catch {
      }
    }
  }
}
async function pruneStorageIfNeeded(storeRoot, maxBytes) {
  const wsParent = path3.join(storeRoot, "workspaces");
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
      st.batches = st.batches.slice(st.batches.length - 5);
      changed = true;
    }
    if (changed) {
      await writeWorkspaceState(storeRoot, st);
      await removeUnreferencedBlobs(storeRoot, st);
      totalBytes = await computeDirSizeBytes(wsParent);
    }
  }
}
function tryReadGitHeadBlob(workspacePath, relPath) {
  try {
    const posixRel = toPosixPath(relPath);
    const out = execFileSync("git", ["show", `HEAD:${posixRel}`], {
      cwd: workspacePath,
      timeout: 1500,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true
    });
    return Buffer.isBuffer(out) ? out : Buffer.from(out);
  } catch {
    return null;
  }
}
function tryReverseNativeEditArgs(currentText, toolArgs) {
  if (!toolArgs) return null;
  const pairs = [];
  if (typeof toolArgs.Target === "string" && typeof toolArgs.Replacement === "string") {
    pairs.push({ target: toolArgs.Target, replacement: toolArgs.Replacement });
  } else if (typeof toolArgs.TargetContent === "string" && typeof toolArgs.ReplacementContent === "string") {
    pairs.push({ target: toolArgs.TargetContent, replacement: toolArgs.ReplacementContent });
  } else if (Array.isArray(toolArgs.Edits)) {
    for (const item of toolArgs.Edits) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const rec = item;
        if (typeof rec.Target === "string" && typeof rec.Replacement === "string") {
          pairs.push({ target: rec.Target, replacement: rec.Replacement });
        }
      }
    }
  }
  if (pairs.length === 0) return null;
  let text = currentText;
  let reversedAny = false;
  for (let i = pairs.length - 1; i >= 0; i--) {
    const p = pairs[i];
    if (!p.replacement) continue;
    const idx = text.indexOf(p.replacement);
    if (idx >= 0) {
      text = text.slice(0, idx) + p.target + text.slice(idx + p.replacement.length);
      reversedAny = true;
    }
  }
  return reversedAny ? text : null;
}
async function recordNativePostEdit(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const workspacePath = canonicalizeDirSync(options.workspacePath);
  const workspaceId = computeWorkspaceId(workspacePath);
  const existingState = await readWorkspaceState(storeRoot, workspaceId);
  const writes = [];
  for (const rawPath of options.targetPaths) {
    const absPath = path3.resolve(rawPath);
    if (!isPathInsideWorkspace(workspacePath, absPath)) continue;
    let newBuf;
    let fileMode = null;
    try {
      const [buf, st] = await Promise.all([fs3.readFile(absPath), fs3.stat(absPath)]);
      newBuf = buf;
      fileMode = st.mode;
    } catch {
      continue;
    }
    const relPath = toPosixPath(path3.relative(workspacePath, absPath));
    const prevTracked = existingState?.files[relPath];
    let existed = true;
    let originalBuffer = null;
    if (prevTracked?.lastAfterBlob && !(prevTracked.status === "reverted" && !prevTracked.baselineExisted)) {
      originalBuffer = await readBlob(storeRoot, workspaceId, prevTracked.lastAfterBlob);
      existed = true;
    } else {
      const gitHead = tryReadGitHeadBlob(workspacePath, relPath);
      if (gitHead !== null) {
        originalBuffer = gitHead;
        existed = true;
      } else if (options.toolName === "write_file" || options.toolName === "write_to_file") {
        const overwrite = Boolean(options.toolArgs?.Overwrite);
        existed = overwrite;
        originalBuffer = null;
      } else {
        const reversed = tryReverseNativeEditArgs(newBuf.toString("utf8"), options.toolArgs);
        if (reversed !== null) {
          originalBuffer = Buffer.from(reversed, "utf8");
          existed = true;
        } else {
          existed = false;
          originalBuffer = null;
        }
      }
    }
    if (originalBuffer !== null && originalBuffer.equals(newBuf)) {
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
      lineDelta: newLines - oldLines
    });
  }
  if (writes.length === 0) {
    return { ok: true, recordedCount: 0 };
  }
  const summary = writes.length === 1 ? `${options.toolName}: ${writes[0].relPath}` : `${options.toolName}: ${writes.length} files`;
  const { reviewUrl } = await recordApplyEditsBatch({
    workspacePath,
    writes,
    summary,
    source: "native",
    conversationId: options.conversationId,
    ...options.lastUserInput?.trim() ? { userPrompt: options.lastUserInput.trim() } : {},
    ...options.toolCallId.trim() ? { hookCallId: options.toolCallId.trim() } : {},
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
function extractEditTargetPaths(rawEdits) {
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
        out.push(p.trim());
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
      const resolved = path4.isAbsolute(trimmed) ? trimmed : baseCwd ? path4.resolve(baseCwd, trimmed) : "";
      if (resolved) out.push(resolved);
    }
  }
  return out;
}
function resolveEffectiveWorkspace(argCwd, payloadCwd, workspacePaths, targetPaths) {
  if (argCwd && path4.isAbsolute(argCwd)) return argCwd;
  for (const ws of workspacePaths) {
    if (!ws || !path4.isAbsolute(ws)) continue;
    const normWs = (process.platform === "win32" || process.platform === "darwin" ? ws.toLowerCase() : ws).replace(/[\\/]+$/, "");
    for (const tp of targetPaths) {
      const normTp = process.platform === "win32" || process.platform === "darwin" ? tp.toLowerCase() : tp;
      if (normTp.startsWith(normWs + path4.sep) || normTp.startsWith(normWs + "/")) {
        return ws;
      }
    }
  }
  if (payloadCwd && path4.isAbsolute(payloadCwd)) return payloadCwd;
  const firstWs = workspacePaths.find((w) => w && path4.isAbsolute(w));
  return firstWs ?? "";
}
async function handlePostToolUse(payload) {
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
        toolArgs,
        env: process.env
      });
      reviewUrl = recorded.reviewUrl;
    }
    await recordActiveConversationContext({
      conversationId: conversationId.trim(),
      ...lastUserInput.trim() ? { lastUserInput: lastUserInput.trim() } : {},
      cwd: effectiveWorkspace2 || payloadCwd || void 0,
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
  const targetPaths = extractEditTargetPaths(toolArgs.edits);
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
    if (eventName && eventName !== "PostToolUse") {
      writeAndExit("{}\n");
      return;
    }
    await handlePostToolUse(payload);
  } catch {
    writeAndExit("{}\n");
  }
}
void main();
