// agy-fast Review Sidecar Backend (bundled ESM; runtime provides sidecar_sdk)


// src/sidecar-review.ts
import { readFileSync } from "node:fs";
import path5 from "node:path";
import { fileURLToPath } from "node:url";
import { Response, SidecarApp } from "sidecar_sdk";

// src/utils/review-store.ts
import { createHash, randomBytes } from "node:crypto";
import { promises as fs3 } from "node:fs";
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
function isLikelyBinary(buf) {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

// src/utils/review-turns.ts
import { promises as fs } from "node:fs";
import os from "node:os";
import path2 from "node:path";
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
async function legacyTurnStarts(conversationId, env) {
  if (conversationId === "default" || !/^[\w-]+$/.test(conversationId)) return [];
  const home = env.GEMINI_HOME || path2.join(os.homedir(), ".gemini");
  for (const client of ["antigravity", "antigravity-ide", "antigravity-cli"]) {
    const file = path2.join(home, client, "brain", conversationId, ".system_generated", "logs", "transcript.jsonl");
    const { starts } = await readTurnTimeline(file);
    if (starts.length) return starts;
  }
  return [];
}
async function groupLegacyBatches(batches, env) {
  const legacy = /* @__PURE__ */ new Map();
  for (const batch of batches) {
    if (batch.turnId) continue;
    const cid = batch.conversationId || "default";
    const group = legacy.get(cid) ?? [];
    group.push(batch);
    legacy.set(cid, group);
  }
  for (const [cid, group] of legacy) {
    const starts = group.length > 1 ? await legacyTurnStarts(cid, env) : [];
    let turnId = group[0].batchId;
    let index = -1;
    for (const batch of group) {
      while (index + 1 < starts.length && starts[index + 1].timestamp <= batch.timestamp) {
        index++;
        turnId = batch.batchId;
      }
      batch.turnId = turnId;
      const prompt = starts[index]?.prompt;
      if (prompt) batch.userPrompt = prompt;
    }
  }
}

// src/utils/session-workspace.ts
import fs2 from "node:fs";
import path3 from "node:path";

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
  const resolved = path3.resolve(dirPath);
  try {
    return typeof fs2.realpathSync.native === "function" ? fs2.realpathSync.native(resolved) : fs2.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

// src/utils/review-store.ts
var DEFAULT_MAX_STORE_MB = 100;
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
function serializeTextLines(lines, eol, hasTrailingNewline, hasBom) {
  let text = lines.join(eol);
  if (lines.length > 0 && hasTrailingNewline) {
    text += eol;
  }
  const body = Buffer.from(text, "utf8");
  return hasBom ? Buffer.concat([Buffer.from([239, 187, 191]), body]) : body;
}
function findLineEditDistance(oldLines, newLines, prefix, suffix, trace) {
  const n = oldLines.length - prefix - suffix;
  const m = newLines.length - prefix - suffix;
  if (n + m > MAX_DIFF_LINES_FOR_MYERS || Math.abs(n - m) > MAX_MYERS_EDIT_DISTANCE) return void 0;
  const maxD = Math.min(n + m, MAX_MYERS_EDIT_DISTANCE);
  const v = new Int32Array(2 * maxD + 1);
  for (let d = 0; d <= maxD; d++) {
    trace?.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      const kIdx = k + maxD;
      let x;
      if (k === -d || k !== d && (v[kIdx - 1] ?? 0) < (v[kIdx + 1] ?? 0)) {
        x = v[kIdx + 1] ?? 0;
      } else {
        x = (v[kIdx - 1] ?? 0) + 1;
      }
      let y = x - k;
      while (x < n && y < m && oldLines[prefix + x] === newLines[prefix + y]) {
        x++;
        y++;
      }
      v[kIdx] = x;
      if (x >= n && y >= m) return d;
    }
  }
  return void 0;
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
  } else {
    const trace = [];
    const foundD = findLineEditDistance(oldLines, newLines, prefix, suffix, trace);
    if (foundD === void 0) {
      truncated = true;
      for (let i = 0; i < n; i++) {
        ops.push({ type: "del", oldIdx: midOldStart + i });
      }
      for (let j = 0; j < m; j++) {
        ops.push({ type: "add", newIdx: midNewStart + j });
      }
    } else {
      const offset = Math.min(n + m, MAX_MYERS_EDIT_DISTANCE);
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
  const resolvedTarget = path4.resolve(targetPath);
  const normRoot = process.platform === "win32" || process.platform === "darwin" ? canonRoot.toLowerCase() : canonRoot;
  const normTarget = process.platform === "win32" || process.platform === "darwin" ? resolvedTarget.toLowerCase() : resolvedTarget;
  const rel = path4.relative(normRoot, normTarget);
  if (!rel || rel === ".") {
    return false;
  }
  if (rel.startsWith("..") || path4.isAbsolute(rel)) {
    return false;
  }
  const segments = toPosixPath(rel).split("/");
  if (segments.includes(".git")) {
    return false;
  }
  return true;
}
async function listTrackedWorkspaces(env = process.env) {
  const storeRoot = resolveReviewStoreRoot(env);
  const wsParent = path4.join(storeRoot, "workspaces");
  let entries;
  try {
    entries = await fs3.readdir(wsParent);
  } catch {
    return [];
  }
  const summaries = [];
  for (const id of entries) {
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
      batchCount: state.batches.length
    });
  }
  summaries.sort((a, b) => b.updatedAt - a.updatedAt);
  return summaries;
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
      const buf = await fs3.readFile(absPath);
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
  await groupLegacyBatches(state.batches, env);
  const summarize = async (batches2, title, perTurn) => {
    const ranges = collectFileRanges(state, batches2, perTurn);
    const convFiles = [];
    for (const { first, last, sources, editCount, lastTouchedAt, isLiveLatest, reverted } of ranges.values()) {
      const tracked = fileSummaryMap.get(last.relPath);
      const oldBuf = await readBlob(storeRoot, workspaceId, first.beforeBlob);
      let newBuf = null;
      let deletedOnDisk = false;
      if (isLiveLatest) {
        const disk = await readDiskCached(last.absPath);
        newBuf = disk.buf;
        deletedOnDisk = disk.deletedOnDisk;
      } else {
        newBuf = await readBlob(storeRoot, workspaceId, last.afterBlob);
      }
      const stats = await computeQuickLineDelta(oldBuf, newBuf);
      convFiles.push({
        relPath: last.relPath,
        absPath: last.absPath,
        status: reverted ? "reverted" : tracked?.status ?? "accepted",
        reviewed: reverted || (tracked?.reviewed ?? false),
        created: first.created,
        source: resolveMergedSource(sources),
        externallyModified: isLiveLatest ? tracked?.externallyModified ?? false : false,
        deletedOnDisk,
        isLiveLatest,
        addedLines: stats.addedLines,
        deletedLines: stats.deletedLines,
        editCount,
        lastTouchedAt,
        commentCount: commentCounts.get(last.relPath) ?? 0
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
    return {
      title,
      startedAt: batches2[0].timestamp,
      updatedAt: batches2[batches2.length - 1].timestamp,
      batchCount: batches2.length,
      batchIds: batches2.map((b) => b.batchId),
      fileCount: convFiles.length,
      pendingCount: pendingConvFiles.length,
      reviewedCount: pendingConvFiles.filter((f) => f.reviewed).length,
      files: convFiles
    };
  };
  const groups = /* @__PURE__ */ new Map();
  for (const batch of state.batches) {
    const cid = batch.conversationId || "default";
    const tid = batch.turnId;
    let group = groups.get(cid);
    if (!group) {
      group = { session: [], turns: /* @__PURE__ */ new Map() };
      groups.set(cid, group);
    }
    group.session.push(batch);
    const turn = group.turns.get(tid) ?? [];
    turn.push(batch);
    group.turns.set(tid, turn);
  }
  const conversations = [];
  for (const [conversationId, { session, turns }] of groups) {
    const first = session[0];
    const title = session.find((b) => b.conversationTitle && !b.conversationTitle.startsWith("\u5BF9\u8BDD "))?.conversationTitle || first.conversationTitle || formatConversationTitle(conversationId, first.userPrompt, first.summary);
    const summary = await summarize(session, title, false);
    const turnViews = [];
    for (const [turnId, turn] of turns) {
      const turnTitle = formatConversationTitle(conversationId, turn[0].userPrompt, turn[0].summary);
      const view = turns.size === 1 && !turn.some((b) => b.files.some((f) => f.turnReverted)) ? summary : await summarize(turn, turnTitle, true);
      turnViews.push({ ...view, turnId, title: turnTitle });
    }
    conversations.push({ ...summary, conversationId, turns: turnViews.reverse() });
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
    turnId: b.turnId,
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
function reviewScopeFromArgs(args) {
  return {
    conversationId: typeof args.conversationId === "string" ? args.conversationId : void 0,
    turnId: typeof args.turnId === "string" ? args.turnId : void 0
  };
}
function collectFileRanges(state, batches, perTurn) {
  const ranges = /* @__PURE__ */ new Map();
  const last = batches.at(-1);
  if (!last) return ranges;
  const historical = perTurn && state.batches.filter((b) => (b.conversationId || "default") === (last.conversationId || "default")).at(-1)?.batchId !== last.batchId;
  for (const batch of batches) {
    for (const file of batch.files) {
      const prev = ranges.get(file.relPath);
      const tracked = state.files[file.relPath];
      const reverted = perTurn && Boolean(file.turnReverted);
      ranges.set(file.relPath, {
        first: prev?.first ?? file,
        last: file,
        sources: (prev?.sources ?? /* @__PURE__ */ new Set()).add(batch.source ?? "fast"),
        editCount: (prev?.editCount ?? 0) + 1,
        lastTouchedAt: batch.timestamp,
        isLiveLatest: !historical && !reverted && tracked?.status === "pending" && tracked.batchIds.at(-1) === batch.batchId,
        reverted
      });
    }
  }
  return ranges;
}
async function conversationFiles(state, scope, env) {
  const cid = scope.conversationId || "default";
  const batches = state.batches.filter((b) => (b.conversationId || "default") === cid);
  if (!scope.turnId) return collectFileRanges(state, batches, false);
  const recorded = batches.filter((b) => b.turnId === scope.turnId);
  if (recorded.length) return collectFileRanges(state, recorded, true);
  const resolved = batches.map((b) => ({ ...b }));
  await groupLegacyBatches(resolved, env);
  return collectFileRanges(state, resolved.filter((b) => b.turnId === scope.turnId), true);
}
async function getFileDiff(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const state = await readWorkspaceState(storeRoot, options.workspaceId);
  if (!state) {
    return null;
  }
  const relPath = toPosixPath(options.relPath);
  const mode = options.mode === "batch" ? "batch" : options.mode === "conversation" ? "conversation" : "cumulative";
  const contextLines = Math.max(0, Math.min(20, Math.trunc(options.contextLines ?? 3)));
  const fileState = state.files[relPath];
  let oldBuf = null;
  let newBuf = null;
  let absPath = fileState?.absPath ?? path4.resolve(state.workspacePath, relPath);
  let created = fileState?.created ?? false;
  let deletedOnDisk = false;
  let externallyModified = false;
  let isLiveLatest = mode === "cumulative";
  let status = fileState?.status ?? "accepted";
  if (mode === "batch") {
    const batch = state.batches.find((b) => b.batchId === options.batchId);
    const entry = batch?.files.find((f) => f.relPath === relPath);
    if (!batch || !entry) {
      return null;
    }
    absPath = entry.absPath;
    created = entry.created;
    oldBuf = await readBlob(storeRoot, options.workspaceId, entry.beforeBlob);
    newBuf = await readBlob(storeRoot, options.workspaceId, entry.afterBlob);
  } else if (mode === "conversation") {
    const range = (await conversationFiles(state, options, env)).get(relPath);
    if (!range) return null;
    const { first, last } = range;
    if (range.reverted) status = "reverted";
    absPath = last.absPath;
    created = first.created;
    oldBuf = await readBlob(storeRoot, options.workspaceId, first.beforeBlob);
    isLiveLatest = range.isLiveLatest;
    if (isLiveLatest && fileState) {
      try {
        newBuf = await fs3.readFile(fileState.absPath);
      } catch {
        deletedOnDisk = true;
        newBuf = null;
      }
      if (newBuf !== null) {
        const currentHash = sha256Buffer(newBuf);
        externallyModified = currentHash !== fileState.lastAfterBlob;
      }
    } else {
      newBuf = await readBlob(storeRoot, options.workspaceId, last.afterBlob);
    }
  } else {
    if (!fileState) {
      return null;
    }
    oldBuf = await readBlob(storeRoot, options.workspaceId, fileState.baselineBlob);
    try {
      newBuf = await fs3.readFile(fileState.absPath);
    } catch {
      deletedOnDisk = true;
      newBuf = null;
    }
    if (newBuf !== null) {
      const currentHash = sha256Buffer(newBuf);
      externallyModified = fileState.status === "pending" && currentHash !== fileState.lastAfterBlob;
    }
  }
  const isBinary = oldBuf !== null && isLikelyBinary(oldBuf) || newBuf !== null && isLikelyBinary(newBuf);
  const comments = state.comments.filter((c) => c.relPath === relPath);
  if (isBinary) {
    return {
      workspaceId: state.workspaceId,
      workspacePath: state.workspacePath,
      relPath,
      absPath,
      mode,
      ...options.batchId ? { batchId: options.batchId } : {},
      ...options.conversationId ? { conversationId: options.conversationId } : {},
      ...options.turnId ? { turnId: options.turnId } : {},
      isLiveLatest,
      status,
      reviewed: status === "reverted" || (fileState?.reviewed ?? false),
      created,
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
      comments
    };
  }
  const oldParsed = oldBuf ? parseTextLines(oldBuf) : { lines: [] };
  const newParsed = newBuf ? parseTextLines(newBuf) : { lines: [] };
  const { hunks, addedLines, deletedLines, truncated } = buildUnifiedDiffHunks(
    oldParsed.lines,
    newParsed.lines,
    contextLines
  );
  return {
    workspaceId: state.workspaceId,
    workspacePath: state.workspacePath,
    relPath,
    absPath,
    mode,
    ...options.batchId ? { batchId: options.batchId } : {},
    ...options.conversationId ? { conversationId: options.conversationId } : {},
    ...options.turnId ? { turnId: options.turnId } : {},
    isLiveLatest,
    status,
    reviewed: status === "reverted" || (fileState?.reviewed ?? false),
    created,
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
    comments
  };
}
async function revertTrackedFile(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  return withWorkspaceLock(options.workspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state) {
      return { ok: false, message: "Workspace review state not found.", relPath };
    }
    const fileState = state.files[relPath];
    if (!fileState) {
      return { ok: false, message: `File not tracked: ${relPath}`, relPath };
    }
    if (!isPathInsideWorkspace(state.workspacePath, fileState.absPath)) {
      return {
        ok: false,
        message: `Refused to revert path outside workspace boundary: ${relPath}`,
        relPath
      };
    }
    const scoped = options.conversationId || options.turnId;
    const range = scoped ? (await conversationFiles(state, options, env)).get(relPath) : void 0;
    if (scoped && !range?.isLiveLatest) {
      return { ok: false, message: "Historical snapshots are read-only.", relPath };
    }
    const existed = range ? range.first.beforeExisted : fileState.baselineExisted;
    const baseline = range ? range.first.beforeBlob : fileState.baselineBlob;
    let currentBuf = null;
    try {
      currentBuf = await fs3.readFile(fileState.absPath);
    } catch {
      currentBuf = null;
    }
    if (!options.force && currentBuf !== null && sha256Buffer(currentBuf) !== fileState.lastAfterBlob) {
      return {
        ok: false,
        conflict: true,
        message: `File '${relPath}' was modified outside agy-fast since the last edit. Confirm force revert to overwrite.`,
        relPath,
        fileStatus: fileState.status
      };
    }
    if (!existed) {
      try {
        await fs3.unlink(fileState.absPath);
      } catch (err) {
        const code = err.code;
        if (code !== "ENOENT") {
          return {
            ok: false,
            message: `Failed to remove created file '${relPath}': ${err instanceof Error ? err.message : String(err)}`,
            relPath
          };
        }
      }
    } else {
      const baseBuf = await readBlob(storeRoot, options.workspaceId, baseline);
      if (baseBuf === null) {
        return {
          ok: false,
          message: `Baseline snapshot missing for '${relPath}' (may have been pruned).`,
          relPath
        };
      }
      await atomicWriteFile(fileState.absPath, baseBuf, fileState.baselineMode);
    }
    if (range && options.turnId) range.last.turnReverted = true;
    if (baseline) fileState.lastAfterBlob = baseline;
    if (existed && baseline && baseline !== fileState.baselineBlob) {
      fileState.reviewed = false;
    } else {
      fileState.status = "reverted";
      fileState.reviewed = true;
      state.comments = state.comments.filter((c) => c.relPath !== relPath);
    }
    await writeWorkspaceState(storeRoot, state);
    return {
      ok: true,
      message: existed ? `Reverted '${relPath}' to pre-edit baseline.` : `Deleted newly created file '${relPath}'.`,
      relPath,
      fileStatus: fileState.status
    };
  });
}
async function revertTrackedHunk(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  const contextLines = Math.max(0, Math.min(20, Math.trunc(options.contextLines ?? 3)));
  return withWorkspaceLock(options.workspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state) {
      return { ok: false, message: "Workspace review state not found.", relPath };
    }
    const fileState = state.files[relPath];
    if (!fileState) {
      return { ok: false, message: `File not tracked: ${relPath}`, relPath };
    }
    if (!isPathInsideWorkspace(state.workspacePath, fileState.absPath)) {
      return {
        ok: false,
        message: `Refused to modify path outside workspace boundary: ${relPath}`,
        relPath
      };
    }
    let currentBuf;
    try {
      currentBuf = await fs3.readFile(fileState.absPath);
    } catch {
      return {
        ok: false,
        message: `Cannot revert hunk: '${relPath}' no longer exists on disk.`,
        relPath
      };
    }
    const scoped = options.conversationId || options.turnId;
    const range = scoped ? (await conversationFiles(state, options, env)).get(relPath) : void 0;
    if (scoped && !range?.isLiveLatest) {
      return { ok: false, message: "Historical snapshots are read-only.", relPath };
    }
    const baselineBlobHash = range ? range.first.beforeBlob : fileState.baselineBlob;
    const baseBuf = await readBlob(storeRoot, options.workspaceId, baselineBlobHash);
    if (range?.first.beforeExisted && !baseBuf) {
      return { ok: false, message: "Baseline snapshot missing.", relPath };
    }
    if (isLikelyBinary(currentBuf) || baseBuf !== null && isLikelyBinary(baseBuf)) {
      return {
        ok: false,
        message: `Hunk-level revert is not supported for binary file '${relPath}'.`,
        relPath
      };
    }
    const oldParsed = baseBuf ? parseTextLines(baseBuf) : { lines: [], eol: "\n", hasTrailingNewline: true, hasBom: false };
    const newParsed = parseTextLines(currentBuf);
    const { hunks, truncated } = buildUnifiedDiffHunks(
      oldParsed.lines,
      newParsed.lines,
      contextLines
    );
    if (truncated) {
      return {
        ok: false,
        message: `Diff for '${relPath}' exceeded safe hunk-revert threshold; use full-file revert instead.`,
        relPath
      };
    }
    const hunk = hunks[options.hunkIndex];
    if (!hunk) {
      return {
        ok: false,
        conflict: true,
        message: `Hunk #${options.hunkIndex} no longer exists (file changed on disk). Refresh diff and retry.`,
        relPath
      };
    }
    if (options.expectedHeader && hunk.header !== options.expectedHeader) {
      return {
        ok: false,
        conflict: true,
        message: `Hunk mismatch (${hunk.header} != ${options.expectedHeader}); file changed on disk. Refresh diff and retry.`,
        relPath
      };
    }
    const expectedNewSlice = [];
    const replacementOldSlice = [];
    for (const line of hunk.lines) {
      if (line.type === "context") {
        expectedNewSlice.push(line.content);
        replacementOldSlice.push(line.content);
      } else if (line.type === "add") {
        expectedNewSlice.push(line.content);
      } else {
        replacementOldSlice.push(line.content);
      }
    }
    const startIdx = hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1;
    if (startIdx < 0 || startIdx + expectedNewSlice.length > newParsed.lines.length) {
      return {
        ok: false,
        conflict: true,
        message: `Hunk target range out of bounds on disk for '${relPath}'.`,
        relPath
      };
    }
    for (let i = 0; i < expectedNewSlice.length; i++) {
      if (newParsed.lines[startIdx + i] !== expectedNewSlice[i]) {
        return {
          ok: false,
          conflict: true,
          message: `Hunk context mismatch on disk for '${relPath}'. Refresh and retry.`,
          relPath
        };
      }
    }
    const updatedLines = [
      ...newParsed.lines.slice(0, startIdx),
      ...replacementOldSlice,
      ...newParsed.lines.slice(startIdx + expectedNewSlice.length)
    ];
    const updatedBuf = serializeTextLines(
      updatedLines,
      newParsed.eol,
      newParsed.hasTrailingNewline,
      newParsed.hasBom
    );
    await atomicWriteFile(fileState.absPath, updatedBuf, fileState.baselineMode);
    const newHash = sha256Buffer(updatedBuf);
    fileState.lastAfterBlob = await writeBlob(storeRoot, options.workspaceId, updatedBuf);
    fileState.lastTouchedAt = Date.now();
    if (range && options.turnId && newHash === baselineBlobHash) range.last.turnReverted = true;
    if (fileState.baselineExisted && fileState.baselineBlob && newHash === fileState.baselineBlob) {
      fileState.status = "reverted";
      fileState.reviewed = true;
      state.comments = state.comments.filter((c) => c.relPath !== relPath);
    }
    await writeWorkspaceState(storeRoot, state);
    return {
      ok: true,
      message: `Reverted hunk ${hunk.header} in '${relPath}'.`,
      relPath,
      fileStatus: fileState.status
    };
  });
}
async function setFileReviewed(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  return withWorkspaceLock(options.workspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state || !state.files[relPath] || (options.conversationId || options.turnId) && !(await conversationFiles(state, options, env)).get(relPath)?.isLiveLatest) {
      return { ok: false, relPath, reviewed: false };
    }
    state.files[relPath].reviewed = Boolean(options.reviewed);
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, relPath, reviewed: state.files[relPath].reviewed };
  });
}
async function acceptTrackedFiles(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  return withWorkspaceLock(options.workspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state) {
      return { ok: false, acceptedCount: 0 };
    }
    const targets = options.relPaths ? new Set(options.relPaths.map((p) => toPosixPath(p))) : null;
    const scope = options.conversationId || options.turnId ? await conversationFiles(state, options, env) : null;
    let acceptedCount = 0;
    const acceptedSet = /* @__PURE__ */ new Set();
    for (const file of Object.values(state.files)) {
      if (file.status !== "pending") continue;
      if (targets && !targets.has(file.relPath)) continue;
      if (scope && !scope.get(file.relPath)?.isLiveLatest) continue;
      file.status = "accepted";
      file.reviewed = true;
      acceptedSet.add(file.relPath);
      acceptedCount++;
    }
    if (acceptedCount > 0) {
      state.comments = state.comments.filter((c) => !acceptedSet.has(c.relPath));
      await writeWorkspaceState(storeRoot, state);
    }
    return { ok: true, acceptedCount };
  });
}
async function upsertReviewComment(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  const body = options.body.trim();
  if (!body) {
    return { ok: false, message: "Comment body cannot be empty." };
  }
  return withWorkspaceLock(options.workspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state) {
      return { ok: false, message: "Workspace review state not found." };
    }
    const now = Date.now();
    if (options.id) {
      const existing = state.comments.find((c) => c.id === options.id);
      if (existing) {
        existing.body = body;
        existing.updatedAt = now;
        await writeWorkspaceState(storeRoot, state);
        return { ok: true, comment: existing };
      }
    }
    const comment = {
      id: `c_${now.toString(36)}_${randomBytes(3).toString("hex")}`,
      relPath,
      side: options.side,
      line: options.line,
      endLine: options.endLine ?? options.line,
      snippet: (options.snippet ?? "").slice(0, 240),
      body,
      createdAt: now,
      updatedAt: now
    };
    state.comments.push(comment);
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, comment };
  });
}
async function deleteReviewComment(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  return withWorkspaceLock(options.workspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state) {
      return { ok: false, remainingCount: 0 };
    }
    if (options.clearAll) {
      state.comments = [];
    } else if (options.commentId) {
      state.comments = state.comments.filter((c) => c.id !== options.commentId);
    }
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, remainingCount: state.comments.length };
  });
}
async function clearWorkspaceHistory(options) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  return withWorkspaceLock(options.workspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state) {
      return { ok: true };
    }
    if (options.onlyResolved) {
      for (const [relPath, file] of Object.entries(state.files)) {
        if (file.status !== "pending") {
          delete state.files[relPath];
        }
      }
      const activeBatchIds = /* @__PURE__ */ new Set();
      for (const file of Object.values(state.files)) {
        for (const id of file.batchIds) activeBatchIds.add(id);
      }
      state.batches = state.batches.filter((b) => activeBatchIds.has(b.batchId));
    } else {
      state.files = {};
      state.batches = [];
      state.comments = [];
    }
    await writeWorkspaceState(storeRoot, state);
    await pruneStorageIfNeeded(storeRoot, getMaxStoreBytes(env));
    return { ok: true };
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
        await fs3.unlink(path4.join(blobsDir, name));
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
async function findReviewContext(conversationId, batchId, env = process.env) {
  const cid = conversationId.trim();
  if (!cid && !batchId) return null;
  const storeRoot = resolveReviewStoreRoot(env);
  const wsParent = path4.join(storeRoot, "workspaces");
  let ids;
  try {
    ids = await fs3.readdir(wsParent);
  } catch {
    return null;
  }
  let best = null;
  for (const id of ids) {
    const st = await readWorkspaceState(storeRoot, id);
    if (!st) continue;
    if (batchId) {
      const batch = st.batches.find((b) => b.batchId === batchId || b.turnId === batchId);
      if (!batch) continue;
      if (!batch.turnId) await groupLegacyBatches(st.batches, env);
      return {
        workspaceId: st.workspaceId,
        workspacePath: st.workspacePath,
        conversationId: batch.conversationId || "default",
        turnId: batch.turnId
      };
    }
    let latestTs = 0;
    for (const b of st.batches) {
      if ((b.conversationId || "default") === cid && b.timestamp > latestTs) {
        latestTs = b.timestamp;
      }
    }
    if (latestTs > 0 && (!best || latestTs > best.updatedAt)) {
      best = { workspaceId: st.workspaceId, workspacePath: st.workspacePath, updatedAt: latestTs };
    }
  }
  return best ? { workspaceId: best.workspaceId, workspacePath: best.workspacePath, conversationId: cid } : null;
}

// src/sidecar-review.ts
var __dirname = path5.dirname(fileURLToPath(import.meta.url));
var HTML_PATH = path5.join(__dirname, "review-sidecar.html");
function normalizePayload(raw) {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return {};
    }
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw;
    if (typeof obj.body === "string" && obj.body.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(obj.body);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return { ...obj, ...parsed };
        }
      } catch {
      }
    }
    return obj;
  }
  return {};
}
async function dispatchReviewMethod(method, args) {
  switch (method) {
    case "review_list_workspaces":
      return { workspaces: await listTrackedWorkspaces(process.env) };
    case "review_get_state": {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      if (!workspaceId) return { error: "workspaceId is required" };
      return { state: await getWorkspaceStateView(workspaceId, process.env) };
    }
    case "review_get_diff": {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      if (!workspaceId || !relPath) return { error: "workspaceId and relPath are required" };
      const mode = args.mode === "batch" ? "batch" : args.mode === "conversation" ? "conversation" : "cumulative";
      const batchId = typeof args.batchId === "string" ? args.batchId : void 0;
      const contextLines = typeof args.contextLines === "number" ? args.contextLines : 3;
      const diff = await getFileDiff({
        workspaceId,
        relPath,
        mode,
        ...batchId ? { batchId } : {},
        ...reviewScopeFromArgs(args),
        contextLines,
        env: process.env
      });
      return { diff };
    }
    case "review_revert_file": {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const force = Boolean(args.force);
      return await revertTrackedFile({
        workspaceId,
        relPath,
        force,
        ...reviewScopeFromArgs(args),
        env: process.env
      });
    }
    case "review_revert_hunk": {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const hunkIndex = typeof args.hunkIndex === "number" ? Math.trunc(args.hunkIndex) : -1;
      const expectedHeader = typeof args.expectedHeader === "string" ? args.expectedHeader : void 0;
      const contextLines = typeof args.contextLines === "number" ? args.contextLines : 3;
      return await revertTrackedHunk({
        workspaceId,
        relPath,
        hunkIndex,
        ...expectedHeader ? { expectedHeader } : {},
        ...reviewScopeFromArgs(args),
        contextLines,
        env: process.env
      });
    }
    case "review_set_reviewed": {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const reviewed = Boolean(args.reviewed);
      return await setFileReviewed({
        workspaceId,
        relPath,
        reviewed,
        ...reviewScopeFromArgs(args),
        env: process.env
      });
    }
    case "review_accept": {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPaths = Array.isArray(args.relPaths) ? args.relPaths.filter((p) => typeof p === "string") : void 0;
      return await acceptTrackedFiles({
        workspaceId,
        ...relPaths ? { relPaths } : {},
        ...reviewScopeFromArgs(args),
        env: process.env
      });
    }
    case "review_comment_upsert": {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const side = args.side === "old" || args.side === "file" ? args.side : "new";
      const line = typeof args.line === "number" ? Math.trunc(args.line) : null;
      const endLine = typeof args.endLine === "number" ? Math.trunc(args.endLine) : line;
      const snippet = typeof args.snippet === "string" ? args.snippet : "";
      const body = typeof args.body === "string" ? args.body : "";
      const id = typeof args.id === "string" ? args.id : void 0;
      return await upsertReviewComment({
        workspaceId,
        ...id ? { id } : {},
        relPath,
        side,
        line,
        endLine,
        snippet,
        body,
        env: process.env
      });
    }
    case "review_comment_delete": {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const commentId = typeof args.commentId === "string" ? args.commentId : void 0;
      const clearAll = Boolean(args.clearAll);
      return await deleteReviewComment({
        workspaceId,
        ...commentId ? { commentId } : {},
        clearAll,
        env: process.env
      });
    }
    case "review_clear_workspace": {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const onlyResolved = Boolean(args.onlyResolved);
      return await clearWorkspaceHistory({
        workspaceId,
        onlyResolved,
        env: process.env
      });
    }
    default:
      return { error: `Unknown review RPC method: ${method}` };
  }
}
var app = new SidecarApp();
app.page("/", () => {
  try {
    const overridePath = process.env.AGY_FAST_REVIEW_SIDECAR_HTML?.trim();
    const target = overridePath ? path5.resolve(overridePath) : HTML_PATH;
    return readFileSync(target, "utf8");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(
      `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:16px;"><h3>agy-fast Review Sidecar HTML missing</h3><pre>${msg}</pre></body></html>`,
      { status: 500, contentType: "text/html; charset=utf-8" }
    );
  }
});
app.api("/api/context", async (rawData) => {
  const data = normalizePayload(rawData);
  const convId = (typeof data.conversationId === "string" ? data.conversationId.trim() : "") || (typeof app.config?.conversationId === "string" ? app.config.conversationId.trim() : "");
  const batchId = typeof data.batchId === "string" ? data.batchId.trim() : "";
  const matched = await findReviewContext(convId, batchId);
  return {
    conversationId: matched?.conversationId ?? (convId || null),
    turnId: matched?.turnId ?? null,
    workspaceId: matched?.workspaceId ?? null,
    workspacePath: matched?.workspacePath ?? null
  };
}, "GET");
app.api("/api/rpc", async (rawData) => {
  const data = normalizePayload(rawData);
  const method = typeof data.method === "string" ? data.method : "";
  const args = data.args && typeof data.args === "object" && !Array.isArray(data.args) ? data.args : {};
  if (!method) {
    return new Response(JSON.stringify({ error: "Missing RPC method" }), {
      status: 400,
      contentType: "application/json"
    });
  }
  try {
    return await dispatchReviewMethod(method, args);
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, contentType: "application/json" }
    );
  }
}, "POST");
app.run();
