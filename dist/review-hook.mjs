// agy-fast PostToolUse Review Conversation Hook (bundled zero-dependency ESM)


// src/review-hook.ts
import { promises as fs3 } from "node:fs";
import path4 from "node:path";

// src/utils/review-store.ts
import { createHash, randomBytes } from "node:crypto";
import { promises as fs2 } from "node:fs";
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
function isLikelyBinary(buf) {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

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

// src/utils/review-store.ts
var DEFAULT_MAX_STORE_MB = 100;
var MAX_BATCHES_PER_WORKSPACE = 80;
var MAX_DIFF_LINES_FOR_MYERS = 16e3;
var MAX_MYERS_EDIT_DISTANCE = 4e3;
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
  const pluginData = env.PLUGIN_DATA?.trim();
  if (pluginData) {
    return path3.join(path3.resolve(pluginData), "review-store");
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
    const raw = await fs2.readFile(activeConversationsPath(storeRoot), "utf8");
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
    matchedBatch.conversationId = conversationId;
    matchedBatch.conversationTitle = title;
    matchedBatch.conversationBound = true;
    if (options.hookCallId) {
      matchedBatch.hookCallId = options.hookCallId;
    }
    if (options.lastUserInput?.trim()) {
      matchedBatch.userPrompt = options.lastUserInput.trim().slice(0, 240);
    }
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, batchId: matchedBatch.batchId };
  });
}
async function atomicWriteFile(filePath, data, mode) {
  const dir = path3.dirname(filePath);
  await fs2.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`;
  try {
    await fs2.writeFile(tmpPath, data);
    if (typeof mode === "number" && process.platform !== "win32") {
      try {
        await fs2.chmod(tmpPath, mode);
      } catch {
      }
    }
    await fs2.rename(tmpPath, filePath);
  } catch (err) {
    try {
      await fs2.unlink(tmpPath);
    } catch {
    }
    throw err;
  }
}
async function writeBlob(storeRoot, workspaceId, buf) {
  const hash = sha256Buffer(buf);
  const target = blobFilePath(storeRoot, workspaceId, hash);
  try {
    await fs2.access(target);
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
    return await fs2.readFile(blobFilePath(storeRoot, workspaceId, hash));
  } catch {
    return null;
  }
}
async function readWorkspaceState(storeRoot, workspaceId) {
  try {
    const raw = await fs2.readFile(workspaceStatePath(storeRoot, workspaceId), "utf8");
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
function computeLineEditScript(oldLines, newLines) {
  const nTotal = oldLines.length;
  const mTotal = newLines.length;
  let prefix = 0;
  while (prefix < nTotal && prefix < mTotal && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (suffix < nTotal - prefix && suffix < mTotal - prefix && oldLines[nTotal - 1 - suffix] === newLines[mTotal - 1 - suffix]) {
    suffix++;
  }
  const midOldStart = prefix;
  const midOldEnd = nTotal - suffix;
  const midNewStart = prefix;
  const midNewEnd = mTotal - suffix;
  const n = midOldEnd - midOldStart;
  const m = midNewEnd - midNewStart;
  const ops = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ type: "equal", oldIdx: i, newIdx: i });
  }
  let truncated = false;
  if (n === 0 && m === 0) {
  } else if (n === 0) {
    for (let j = 0; j < m; j++) {
      ops.push({ type: "add", newIdx: midNewStart + j });
    }
  } else if (m === 0) {
    for (let i = 0; i < n; i++) {
      ops.push({ type: "del", oldIdx: midOldStart + i });
    }
  } else if (n + m > MAX_DIFF_LINES_FOR_MYERS) {
    truncated = true;
    for (let i = 0; i < n; i++) {
      ops.push({ type: "del", oldIdx: midOldStart + i });
    }
    for (let j = 0; j < m; j++) {
      ops.push({ type: "add", newIdx: midNewStart + j });
    }
  } else {
    const maxD = Math.min(n + m, MAX_MYERS_EDIT_DISTANCE);
    const offset = maxD;
    const v = new Int32Array(2 * maxD + 1);
    const trace = [];
    let foundD = -1;
    for (let d = 0; d <= maxD; d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        const kIdx = k + offset;
        let x;
        if (k === -d || k !== d && (v[kIdx - 1] ?? 0) < (v[kIdx + 1] ?? 0)) {
          x = v[kIdx + 1] ?? 0;
        } else {
          x = (v[kIdx - 1] ?? 0) + 1;
        }
        let y = x - k;
        while (x < n && y < m && oldLines[midOldStart + x] === newLines[midNewStart + y]) {
          x++;
          y++;
        }
        v[kIdx] = x;
        if (x >= n && y >= m) {
          foundD = d;
          break;
        }
      }
      if (foundD >= 0) {
        break;
      }
    }
    if (foundD < 0) {
      truncated = true;
      for (let i = 0; i < n; i++) {
        ops.push({ type: "del", oldIdx: midOldStart + i });
      }
      for (let j = 0; j < m; j++) {
        ops.push({ type: "add", newIdx: midNewStart + j });
      }
    } else {
      const midOps = [];
      let x = n;
      let y = m;
      for (let d = foundD; d > 0; d--) {
        const prevV = trace[d];
        const k = x - y;
        const kIdx = k + offset;
        let prevK;
        if (k === -d || k !== d && (prevV[kIdx - 1] ?? 0) < (prevV[kIdx + 1] ?? 0)) {
          prevK = k + 1;
        } else {
          prevK = k - 1;
        }
        const prevX = prevV[prevK + offset] ?? 0;
        const prevY = prevX - prevK;
        while (x > prevX && y > prevY) {
          midOps.push({ type: "equal", oldIdx: midOldStart + x - 1, newIdx: midNewStart + y - 1 });
          x--;
          y--;
        }
        if (x === prevX) {
          midOps.push({ type: "add", newIdx: midNewStart + y - 1 });
          y--;
        } else {
          midOps.push({ type: "del", oldIdx: midOldStart + x - 1 });
          x--;
        }
      }
      while (x > 0 && y > 0) {
        midOps.push({ type: "equal", oldIdx: midOldStart + x - 1, newIdx: midNewStart + y - 1 });
        x--;
        y--;
      }
      midOps.reverse();
      ops.push(...midOps);
    }
  }
  for (let i = 0; i < suffix; i++) {
    ops.push({
      type: "equal",
      oldIdx: midOldEnd + i,
      newIdx: midNewEnd + i
    });
  }
  return { ops, truncated };
}
function buildUnifiedDiffHunks(oldLines, newLines, contextLines = 3) {
  const { ops, truncated } = computeLineEditScript(oldLines, newLines);
  let addedLines = 0;
  let deletedLines = 0;
  const changeIndices = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.type === "add") {
      addedLines++;
      changeIndices.push(i);
    } else if (op.type === "del") {
      deletedLines++;
      changeIndices.push(i);
    }
  }
  if (changeIndices.length === 0) {
    return { hunks: [], addedLines: 0, deletedLines: 0, truncated };
  }
  const ranges = [];
  let curStart = Math.max(0, changeIndices[0] - contextLines);
  let curEnd = Math.min(ops.length - 1, changeIndices[0] + contextLines);
  for (let i = 1; i < changeIndices.length; i++) {
    const idx = changeIndices[i];
    const nextStart = Math.max(0, idx - contextLines);
    const nextEnd = Math.min(ops.length - 1, idx + contextLines);
    if (nextStart <= curEnd + 1) {
      curEnd = Math.max(curEnd, nextEnd);
    } else {
      ranges.push({ start: curStart, end: curEnd });
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  ranges.push({ start: curStart, end: curEnd });
  const hunks = [];
  for (let hIdx = 0; hIdx < ranges.length; hIdx++) {
    const range = ranges[hIdx];
    const lines = [];
    let firstOld = null;
    let firstNew = null;
    let oldCount = 0;
    let newCount = 0;
    for (let i = range.start; i <= range.end; i++) {
      const op = ops[i];
      if (op.type === "equal") {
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
          content: oldLines[op.oldIdx] ?? ""
        });
      } else if (op.type === "del") {
        const oldLine = op.oldIdx + 1;
        if (firstOld === null) firstOld = oldLine;
        oldCount++;
        lines.push({
          type: "del",
          oldLine,
          newLine: null,
          content: oldLines[op.oldIdx] ?? ""
        });
      } else {
        const newLine = op.newIdx + 1;
        if (firstNew === null) firstNew = newLine;
        newCount++;
        lines.push({
          type: "add",
          oldLine: null,
          newLine,
          content: newLines[op.newIdx] ?? ""
        });
      }
    }
    let oldStart = firstOld ?? 0;
    let newStart = firstNew ?? 0;
    if (oldCount === 0) {
      let precedingOld = 0;
      for (let i = range.start - 1; i >= 0; i--) {
        const prevOp = ops[i];
        if (prevOp.type === "equal" || prevOp.type === "del") {
          precedingOld = prevOp.oldIdx + 1;
          break;
        }
      }
      oldStart = precedingOld;
    }
    if (newCount === 0) {
      let precedingNew = 0;
      for (let i = range.start - 1; i >= 0; i--) {
        const prevOp = ops[i];
        if (prevOp.type === "equal" || prevOp.type === "add") {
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
      lines
    });
  }
  return { hunks, addedLines, deletedLines, truncated };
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
      conversationId,
      conversationTitle,
      pendingCount,
      changedFiles
    };
  });
}
async function computeQuickLineDelta(oldBuf, newBuf) {
  if (oldBuf && isLikelyBinary(oldBuf) || newBuf && isLikelyBinary(newBuf)) {
    return { addedLines: 0, deletedLines: 0 };
  }
  const oldLines = oldBuf ? parseTextLines(oldBuf).lines : [];
  const newLines = newBuf ? parseTextLines(newBuf).lines : [];
  const { addedLines, deletedLines } = buildUnifiedDiffHunks(oldLines, newLines, 0);
  return { addedLines, deletedLines };
}
async function getWorkspaceStateView(workspaceId, env = process.env) {
  const storeRoot = resolveReviewStoreRoot(env);
  const state = await readWorkspaceState(storeRoot, workspaceId);
  if (!state) {
    return null;
  }
  const commentCounts = /* @__PURE__ */ new Map();
  for (const c of state.comments) {
    commentCounts.set(c.relPath, (commentCounts.get(c.relPath) ?? 0) + 1);
  }
  const diskBufCache = /* @__PURE__ */ new Map();
  const readDiskCached = async (absPath) => {
    const cached = diskBufCache.get(absPath);
    if (cached) return cached;
    try {
      const buf = await fs2.readFile(absPath);
      const entry = { buf, deletedOnDisk: false };
      diskBufCache.set(absPath, entry);
      return entry;
    } catch {
      const entry = { buf: null, deletedOnDisk: true };
      diskBufCache.set(absPath, entry);
      return entry;
    }
  };
  const fileSources = /* @__PURE__ */ new Map();
  for (const b of state.batches) {
    const src = b.source === "native" ? "native" : "fast";
    for (const f of b.files) {
      let set = fileSources.get(f.relPath);
      if (!set) {
        set = /* @__PURE__ */ new Set();
        fileSources.set(f.relPath, set);
      }
      set.add(src);
    }
  }
  const resolveMergedSource = (set) => {
    if (!set || set.size === 0) return "fast";
    if (set.size > 1) return "mixed";
    return set.has("native") ? "native" : "fast";
  };
  const fileSummaryMap = /* @__PURE__ */ new Map();
  const fileSummaries = [];
  for (const file of Object.values(state.files)) {
    const { buf: currentBuf, deletedOnDisk } = await readDiskCached(file.absPath);
    const currentHash = currentBuf ? sha256Buffer(currentBuf) : null;
    const externallyModified = file.status === "pending" && !deletedOnDisk && currentHash !== null && currentHash !== file.lastAfterBlob;
    let addedLines = 0;
    let deletedLines = 0;
    if (file.status === "pending") {
      const baseBuf = await readBlob(storeRoot, workspaceId, file.baselineBlob);
      const stats = await computeQuickLineDelta(baseBuf, currentBuf);
      addedLines = stats.addedLines;
      deletedLines = stats.deletedLines;
    }
    const summary = {
      relPath: file.relPath,
      absPath: file.absPath,
      status: file.status,
      reviewed: file.reviewed,
      created: file.created,
      source: resolveMergedSource(fileSources.get(file.relPath)),
      externallyModified,
      deletedOnDisk,
      addedLines,
      deletedLines,
      editCount: file.editCount,
      lastTouchedAt: file.lastTouchedAt,
      commentCount: commentCounts.get(file.relPath) ?? 0
    };
    fileSummaries.push(summary);
    fileSummaryMap.set(file.relPath, summary);
  }
  fileSummaries.sort((a, b) => {
    const rank = (s) => s === "pending" ? 0 : s === "accepted" ? 1 : 2;
    const rDiff = rank(a.status) - rank(b.status);
    if (rDiff !== 0) return rDiff;
    if (a.status === "pending" && a.reviewed !== b.reviewed) {
      return a.reviewed ? 1 : -1;
    }
    return b.lastTouchedAt - a.lastTouchedAt;
  });
  const latestConvByFile = /* @__PURE__ */ new Map();
  for (const b of state.batches) {
    const cid = b.conversationId || "default";
    for (const f of b.files) {
      latestConvByFile.set(f.relPath, cid);
    }
  }
  const convMap = /* @__PURE__ */ new Map();
  for (const b of state.batches) {
    const cid = b.conversationId || "default";
    const batchSource = b.source === "native" ? "native" : "fast";
    let acc = convMap.get(cid);
    if (!acc) {
      acc = {
        conversationId: cid,
        title: b.conversationTitle || formatConversationTitle(cid, b.userPrompt, b.summary),
        startedAt: b.timestamp,
        updatedAt: b.timestamp,
        batchIds: [],
        fileMap: /* @__PURE__ */ new Map()
      };
      convMap.set(cid, acc);
    } else {
      if (acc.title.startsWith("\u5BF9\u8BDD ") && b.conversationTitle && !b.conversationTitle.startsWith("\u5BF9\u8BDD ")) {
        acc.title = b.conversationTitle;
      }
      acc.updatedAt = Math.max(acc.updatedAt, b.timestamp);
    }
    acc.batchIds.push(b.batchId);
    for (const bf of b.files) {
      const existingFile = acc.fileMap.get(bf.relPath);
      if (!existingFile) {
        acc.fileMap.set(bf.relPath, {
          relPath: bf.relPath,
          absPath: bf.absPath,
          created: bf.created,
          sources: /* @__PURE__ */ new Set([batchSource]),
          firstBeforeBlob: bf.beforeBlob,
          lastAfterBlob: bf.afterBlob,
          editCount: 1,
          lastTouchedAt: b.timestamp
        });
      } else {
        existingFile.absPath = bf.absPath;
        existingFile.sources.add(batchSource);
        existingFile.lastAfterBlob = bf.afterBlob;
        existingFile.editCount += 1;
        existingFile.lastTouchedAt = Math.max(existingFile.lastTouchedAt, b.timestamp);
      }
    }
  }
  const conversations = [];
  for (const acc of convMap.values()) {
    const convFiles = [];
    for (const cf of acc.fileMap.values()) {
      const tracked = fileSummaryMap.get(cf.relPath);
      const isLiveLatest = latestConvByFile.get(cf.relPath) === acc.conversationId && tracked?.status === "pending";
      const oldBuf = await readBlob(storeRoot, workspaceId, cf.firstBeforeBlob);
      let newBuf = null;
      let deletedOnDisk = false;
      if (isLiveLatest) {
        const disk = await readDiskCached(cf.absPath);
        newBuf = disk.buf;
        deletedOnDisk = disk.deletedOnDisk;
      } else {
        newBuf = await readBlob(storeRoot, workspaceId, cf.lastAfterBlob);
      }
      const stats = await computeQuickLineDelta(oldBuf, newBuf);
      convFiles.push({
        relPath: cf.relPath,
        absPath: cf.absPath,
        status: tracked?.status ?? "accepted",
        reviewed: tracked?.reviewed ?? false,
        created: cf.created,
        source: resolveMergedSource(cf.sources),
        externallyModified: isLiveLatest ? tracked?.externallyModified ?? false : false,
        deletedOnDisk,
        isLiveLatest,
        addedLines: stats.addedLines,
        deletedLines: stats.deletedLines,
        editCount: cf.editCount,
        lastTouchedAt: cf.lastTouchedAt,
        commentCount: commentCounts.get(cf.relPath) ?? 0
      });
    }
    convFiles.sort((a, b) => {
      const rank = (s) => s === "pending" ? 0 : s === "accepted" ? 1 : 2;
      const rDiff = rank(a.status) - rank(b.status);
      if (rDiff !== 0) return rDiff;
      if (a.status === "pending" && a.reviewed !== b.reviewed) {
        return a.reviewed ? 1 : -1;
      }
      return b.lastTouchedAt - a.lastTouchedAt;
    });
    const pendingConvFiles = convFiles.filter((f) => f.status === "pending");
    conversations.push({
      conversationId: acc.conversationId,
      title: acc.title,
      startedAt: acc.startedAt,
      updatedAt: acc.updatedAt,
      batchCount: acc.batchIds.length,
      batchIds: acc.batchIds,
      fileCount: convFiles.length,
      pendingCount: pendingConvFiles.length,
      reviewedCount: pendingConvFiles.filter((f) => f.reviewed).length,
      files: convFiles
    });
  }
  conversations.sort((a, b) => b.updatedAt - a.updatedAt);
  const batches = [...state.batches].reverse().map((b) => ({
    batchId: b.batchId,
    timestamp: b.timestamp,
    summary: b.summary,
    ...b.verifyStatus ? { verifyStatus: b.verifyStatus } : {},
    source: b.source ?? "fast",
    ...b.conversationId ? { conversationId: b.conversationId } : {},
    ...b.conversationTitle ? { conversationTitle: b.conversationTitle } : {},
    fileCount: b.files.length,
    files: b.files.map((f) => ({
      relPath: f.relPath,
      absPath: f.absPath,
      created: f.created,
      hunkCount: f.hunkCount,
      lineDelta: f.lineDelta
    }))
  }));
  return {
    workspaceId: state.workspaceId,
    workspacePath: state.workspacePath,
    updatedAt: state.updatedAt,
    files: fileSummaries,
    conversations,
    batches,
    comments: state.comments
  };
}
async function computeDirSizeBytes(dir) {
  let total = 0;
  let entries;
  try {
    entries = await fs2.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path3.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await computeDirSizeBytes(full);
    } else if (entry.isFile()) {
      try {
        const st = await fs2.stat(full);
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
    files = await fs2.readdir(blobsDir);
  } catch {
    return;
  }
  for (const name of files) {
    if (!name.endsWith(".bin")) continue;
    const hash = name.slice(0, -4);
    if (!refs.has(hash)) {
      try {
        await fs2.unlink(path3.join(blobsDir, name));
      } catch {
      }
    }
  }
}
async function pruneStorageIfNeeded(storeRoot, maxBytes) {
  const wsParent = path3.join(storeRoot, "workspaces");
  let wsIds;
  try {
    wsIds = await fs2.readdir(wsParent);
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
function pendingNativeDir(storeRoot) {
  return path3.join(storeRoot, "pending-native");
}
function pendingNativeFilePath(storeRoot, toolCallId) {
  const safe = createHash("sha256").update(toolCallId, "utf8").digest("hex").slice(0, 24);
  return path3.join(pendingNativeDir(storeRoot), `${safe}.json`);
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
    const absPath = path3.resolve(trimmed);
    const key = process.platform === "win32" || process.platform === "darwin" ? absPath.toLowerCase() : absPath;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const [buf, st] = await Promise.all([fs2.readFile(absPath), fs2.stat(absPath)]);
      if (buf.length > 20 * 1024 * 1024) continue;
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
    const entries = await fs2.readdir(dir);
    const cutoff = Date.now() - 15 * 60 * 1e3;
    for (const name of entries) {
      if (!name.endsWith(".json")) continue;
      const full = path3.join(dir, name);
      const st = await fs2.stat(full).catch(() => null);
      if (st && st.mtimeMs < cutoff) {
        await fs2.unlink(full).catch(() => {
        });
      }
    }
  } catch {
  }
}
async function commitNativeEditSnapshot(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const workspacePath = canonicalizeDirSync(options.workspacePath);
  const snapPath = options.toolCallId.trim() ? pendingNativeFilePath(storeRoot, options.toolCallId.trim()) : "";
  let staged = null;
  if (snapPath) {
    try {
      const raw = await fs2.readFile(snapPath, "utf8");
      staged = JSON.parse(raw);
    } catch {
      staged = null;
    }
    await fs2.unlink(snapPath).catch(() => {
    });
  }
  const entries = staged?.files ?? (options.fallbackPaths ?? []).map((p) => ({
    absPath: path3.resolve(p),
    existed: false,
    mode: null,
    contentBase64: null
  }));
  const writes = [];
  for (const item of entries) {
    if (!isPathInsideWorkspace(workspacePath, item.absPath)) continue;
    let newBuf;
    try {
      newBuf = await fs2.readFile(item.absPath);
    } catch {
      continue;
    }
    const originalBuffer = item.existed && item.contentBase64 !== null ? Buffer.from(item.contentBase64, "base64") : null;
    if (originalBuffer !== null && originalBuffer.equals(newBuf)) {
      continue;
    }
    const relPath = toPosixPath(path3.relative(workspacePath, item.absPath));
    const oldLines = originalBuffer ? parseTextLines(originalBuffer).lines.length : 0;
    const newLines = parseTextLines(newBuf).lines.length;
    writes.push({
      relPath,
      absPath: item.absPath,
      existed: item.existed,
      created: !item.existed,
      originalBuffer,
      originalMode: item.mode,
      newBuffer: newBuf,
      hunkCount: 1,
      lineDelta: newLines - oldLines
    });
  }
  if (writes.length === 0) {
    return { ok: true, recordedCount: 0 };
  }
  const summary = writes.length === 1 ? `${options.toolName}: ${writes[0].relPath}` : `${options.toolName}: ${writes.length} files`;
  await recordApplyEditsBatch({
    workspacePath,
    writes,
    summary,
    source: "native",
    conversationId: options.conversationId,
    ...options.lastUserInput?.trim() ? { userPrompt: options.lastUserInput.trim() } : {},
    ...options.toolCallId.trim() ? { hookCallId: options.toolCallId.trim() } : {},
    env
  });
  return { ok: true, recordedCount: writes.length };
}
async function consumeUnreportedConversationSummary(options) {
  const conversationId = options.conversationId.trim();
  if (!conversationId) return null;
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const candidateIds = [];
  const seen = /* @__PURE__ */ new Set();
  const addPath = (p) => {
    if (!p || !p.trim()) return;
    const id = computeWorkspaceId(p.trim());
    if (!seen.has(id)) {
      seen.add(id);
      candidateIds.push(id);
    }
  };
  addPath(options.cwd);
  for (const wp of options.workspacePaths ?? []) addPath(wp);
  const wsParent = path3.join(storeRoot, "workspaces");
  try {
    const allIds = await fs2.readdir(wsParent);
    for (const id of allIds) {
      if (!seen.has(id)) {
        seen.add(id);
        candidateIds.push(id);
      }
    }
  } catch {
  }
  for (const wsId of candidateIds) {
    const match = await withWorkspaceLock(wsId, async () => {
      const state = await readWorkspaceState(storeRoot, wsId);
      if (!state) return null;
      const convBatches = state.batches.filter((b) => (b.conversationId || "default") === conversationId);
      if (convBatches.length === 0) return null;
      const latestBatch = convBatches[convBatches.length - 1];
      const lastReportedId = state.reportedByConversation?.[conversationId];
      if (lastReportedId === latestBatch.batchId) {
        return null;
      }
      let newBatchCount = convBatches.length;
      if (lastReportedId) {
        const idx = convBatches.findIndex((b) => b.batchId === lastReportedId);
        if (idx >= 0) {
          newBatchCount = convBatches.length - 1 - idx;
        }
      }
      if (newBatchCount <= 0) return null;
      state.reportedByConversation = state.reportedByConversation ?? {};
      state.reportedByConversation[conversationId] = latestBatch.batchId;
      await writeWorkspaceState(storeRoot, state);
      return { workspaceId: wsId, totalBatchCount: convBatches.length, newBatchCount };
    });
    if (match) {
      const view = await getWorkspaceStateView(match.workspaceId, env);
      const conv = view?.conversations.find((c) => c.conversationId === conversationId);
      if (!view || !conv || conv.files.length === 0) continue;
      return {
        workspaceId: view.workspaceId,
        workspacePath: view.workspacePath,
        conversationId,
        conversationTitle: conv.title,
        totalBatchCount: match.totalBatchCount,
        newBatchCount: match.newBatchCount,
        files: conv.files
      };
    }
  }
  return null;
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
function toFileLinkUri(absPath) {
  const norm = absPath.replace(/\\/g, "/");
  if (/^[A-Za-z]:\//.test(norm)) {
    const drive = norm.slice(0, 2);
    const rest2 = norm.slice(2).split("/").map((s) => encodeURIComponent(s)).join("/");
    return `file:///${drive}${rest2}`;
  }
  const rest = norm.split("/").map((s) => encodeURIComponent(s)).join("/");
  return `file://${rest.startsWith("/") ? "" : "/"}${rest}`;
}
async function isTurnFinalizedInTranscript(transcriptPath) {
  if (!transcriptPath || !transcriptPath.trim()) {
    return true;
  }
  try {
    const handle = await fs3.open(transcriptPath, "r");
    try {
      const st = await handle.stat();
      if (st.size === 0) return false;
      const readLen = Math.min(st.size, 64 * 1024);
      const buf = Buffer.alloc(readLen);
      await handle.read(buf, 0, readLen, st.size - readLen);
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]?.trim();
        if (!line || !line.startsWith("{") || !line.endsWith("}")) continue;
        try {
          const entry = JSON.parse(line);
          if (entry.type === "PLANNER_RESPONSE") {
            const hasTools = Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0;
            return !hasTools;
          }
        } catch {
        }
      }
      return false;
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}
function formatTurnSummaryMarkdown(summary) {
  const totalFiles = summary.files.length;
  const totalAdd = summary.files.reduce((acc, f) => acc + f.addedLines, 0);
  const totalDel = summary.files.reduce((acc, f) => acc + f.deletedLines, 0);
  const batchNote = summary.totalBatchCount > 1 ? ` \xB7 \u5408\u5E76 ${summary.totalBatchCount} \u6279` : "";
  const lines = [
    `> **\u672C\u5BF9\u8BDD\u5DF2\u4FEE\u6539 ${totalFiles} \u4E2A\u6587\u4EF6** (\`+${totalAdd} -${totalDel}\`${batchNote}) \u2014 [Review Changes](sidecar://agy-fast/review/)`,
    ">"
  ];
  const maxListed = 15;
  for (const f of summary.files.slice(0, maxListed)) {
    const kindTag = f.created ? "`NEW`" : "`MOD`";
    const sourceTag = f.source === "mixed" ? " *(fast+native)*" : f.source === "native" ? " *(native)*" : "";
    const countTag = f.editCount > 1 ? ` \xD7${f.editCount}` : "";
    const delta = `\`+${f.addedLines} -${f.deletedLines}\``;
    lines.push(`> - ${kindTag} [${f.relPath}](${toFileLinkUri(f.absPath)}) ${delta}${countTag}${sourceTag}`);
  }
  if (summary.files.length > maxListed) {
    lines.push(`> - *\u2026\u5176\u4F59 ${summary.files.length - maxListed} \u4E2A\u6587\u4EF6\u8BF7\u5728 Review \u9762\u677F\u67E5\u770B*`);
  }
  return lines.join("\n");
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
async function handlePreToolUse(payload) {
  const toolCall = payload.toolCall ?? payload.tool_call;
  const toolName = typeof toolCall?.name === "string" ? toolCall.name : "";
  if (!NATIVE_WRITE_TOOLS.has(toolName)) {
    writeAndExit("{}\n");
    return;
  }
  const toolCallId = typeof toolCall?.id === "string" ? toolCall.id.trim() : "";
  const toolArgs = toolCall?.args && typeof toolCall.args === "object" && !Array.isArray(toolCall.args) ? toolCall.args : {};
  const payloadCwd = typeof payload.cwd === "string" ? payload.cwd.trim() : "";
  const rawWs = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : Array.isArray(payload.workspace_paths) ? payload.workspace_paths : [];
  const baseCwd = payloadCwd || (typeof rawWs[0] === "string" ? rawWs[0].trim() : "");
  const targetPaths = extractNativeTargetPaths(toolArgs, baseCwd);
  if (toolCallId && targetPaths.length > 0) {
    await stageNativeEditSnapshot({
      toolCallId,
      filePaths: targetPaths,
      env: process.env
    });
  }
  writeAndExit("{}\n");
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
    if (effectiveWorkspace2) {
      await commitNativeEditSnapshot({
        toolCallId,
        workspacePath: effectiveWorkspace2,
        conversationId: conversationId.trim(),
        ...lastUserInput.trim() ? { lastUserInput: lastUserInput.trim() } : {},
        toolName,
        fallbackPaths: targetPaths2,
        env: process.env
      });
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
async function handlePostInvocation(payload) {
  const conversationId = (typeof payload.conversationId === "string" ? payload.conversationId : "") || (typeof payload.conversation_id === "string" ? payload.conversation_id : "");
  if (!conversationId.trim()) {
    writeAndExit("{}\n");
    return;
  }
  const transcriptPath = (typeof payload.transcriptPath === "string" ? payload.transcriptPath : "") || (typeof payload.transcript_path === "string" ? payload.transcript_path : "");
  const turnFinished = await isTurnFinalizedInTranscript(transcriptPath);
  if (!turnFinished) {
    writeAndExit("{}\n");
    return;
  }
  const rawWorkspacePaths = (Array.isArray(payload.workspacePaths) ? payload.workspacePaths : Array.isArray(payload.workspace_paths) ? payload.workspace_paths : []).filter((p) => typeof p === "string" && p.trim().length > 0);
  const payloadCwd = typeof payload.cwd === "string" ? payload.cwd.trim() : "";
  const summary = await consumeUnreportedConversationSummary({
    conversationId: conversationId.trim(),
    ...payloadCwd ? { cwd: payloadCwd } : {},
    workspacePaths: rawWorkspacePaths,
    env: process.env
  });
  if (!summary) {
    writeAndExit("{}\n");
    return;
  }
  const markdown = formatTurnSummaryMarkdown(summary);
  const response = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: "",
          metadata: {
            user_markdown: markdown
          }
        }
      }
    ]
  };
  writeAndExit(`${JSON.stringify(response)}
`);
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
    if (eventName === "PreToolUse") {
      await handlePreToolUse(payload);
      return;
    }
    if (eventName === "PostInvocation") {
      await handlePostInvocation(payload);
      return;
    }
    await handlePostToolUse(payload);
  } catch {
    writeAndExit("{}\n");
  }
}
void main();
