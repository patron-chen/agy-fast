// agy-fast Review Sidecar Backend (bundled ESM; runtime provides sidecar_sdk)


// src/sidecar-review.ts
import { readFileSync } from "node:fs";
import path6 from "node:path";
import { fileURLToPath } from "node:url";
import { Response, SidecarApp } from "sidecar_sdk";

// src/utils/review-store.ts
import { createHash, randomBytes } from "node:crypto";
import { existsSync, promises as fs3, readdirSync } from "node:fs";
import os3 from "node:os";
import path5 from "node:path";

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
import os2 from "node:os";
import path4 from "node:path";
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
async function legacyTurnStarts(conversationId, env) {
  if (conversationId === "default" || !/^[\w-]+$/.test(conversationId)) return [];
  const home = env.GEMINI_HOME || path4.join(os2.homedir(), ".gemini");
  for (const client of ["antigravity", "antigravity-ide", "antigravity-cli"]) {
    const file = path4.join(home, client, "brain", conversationId, ".system_generated", "logs", "transcript.jsonl");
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

// src/utils/review-store.ts
var DEFAULT_MAX_STORE_MB = 100;
var MAX_BATCHES_PER_WORKSPACE = 200;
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
    return path5.resolve(explicit);
  }
  const cacheDir = env.AGY_FAST_CACHE_DIR?.trim();
  if (cacheDir) {
    return path5.join(path5.resolve(cacheDir), "review-store");
  }
  return path5.join(os3.homedir(), ".gemini", "cache", "agy-fast", "review-store");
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
  return path5.join(storeRoot, "workspaces", workspaceId);
}
function workspaceStatePath(storeRoot, workspaceId) {
  return path5.join(workspaceDirPath(storeRoot, workspaceId), "state.json");
}
function workspaceBlobsDir(storeRoot, workspaceId) {
  return path5.join(workspaceDirPath(storeRoot, workspaceId), "blobs");
}
function blobFilePath(storeRoot, workspaceId, hash) {
  return path5.join(workspaceBlobsDir(storeRoot, workspaceId), `${hash}.bin`);
}
function activeConversationsPath(storeRoot) {
  return path5.join(storeRoot, "active-conversations.json");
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
async function removeEmptyWorkspaceDir(storeRoot, workspaceId) {
  const wsDir = workspaceDirPath(storeRoot, workspaceId);
  const blobsDir = workspaceBlobsDir(storeRoot, workspaceId);
  try {
    const blobFiles = await fs3.readdir(blobsDir);
    for (const name of blobFiles) {
      await fs3.unlink(path5.join(blobsDir, name)).catch(() => {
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
async function atomicWriteFile(filePath, data, mode) {
  const dir = path5.dirname(filePath);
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
function normalizePathForCmp(p) {
  return process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p;
}
function canonicalizeFilePathSync(filePath) {
  const resolved = path5.resolve(filePath);
  const dir = path5.dirname(resolved);
  const base = path5.basename(resolved);
  if (!base || dir === resolved) {
    return resolved;
  }
  return path5.join(canonicalizeDirSync(dir), base);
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
  if (!dirPath || !path5.isAbsolute(dirPath)) {
    return false;
  }
  const canon = canonicalizeDirSync(dirPath);
  return detectNonWorkspaceCwd(env, canon) === null;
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
  if (!absPath || !path5.isAbsolute(absPath)) {
    return false;
  }
  const canon = canonicalizeFilePathSync(absPath);
  if (path5.parse(canon).root === canon) {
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
  const rel = path5.relative(normalizePathForCmp(canonRoot), normalizePathForCmp(canonTarget));
  if (rel && rel !== "." && !rel.startsWith("..") && !path5.isAbsolute(rel)) {
    const exactRel = path5.relative(canonRoot, canonTarget);
    return { relPath: toPosixPath(exactRel), external: false };
  }
  return { relPath: toPosixPath(canonTarget), external: true };
}
function isExternalToWorkspace(workspacePath, absPath) {
  const canonRoot = canonicalizeDirSync(workspacePath);
  const canonTarget = canonicalizeFilePathSync(absPath);
  const rel = path5.relative(normalizePathForCmp(canonRoot), normalizePathForCmp(canonTarget));
  return !rel || rel === "." || rel.startsWith("..") || path5.isAbsolute(rel);
}
var consolidationFingerprints = /* @__PURE__ */ new Map();
async function unifyMergedConversationTurns(batches, batchOriginWs, env) {
  const byConv = /* @__PURE__ */ new Map();
  for (const b of batches) {
    const cid = b.conversationId || "default";
    const list = byConv.get(cid) ?? [];
    list.push(b);
    byConv.set(cid, list);
  }
  for (const [cid, convBatches] of byConv) {
    const origins = new Set(convBatches.map((b) => batchOriginWs.get(b.batchId) ?? ""));
    if (origins.size <= 1 || convBatches.length <= 1) continue;
    convBatches.sort((a, b) => a.timestamp - b.timestamp);
    const starts = await legacyTurnStarts(cid, env);
    if (starts.length > 0) {
      let currentTurnId2 = convBatches[0].batchId;
      let startIdx = -1;
      for (const b of convBatches) {
        while (startIdx + 1 < starts.length && starts[startIdx + 1].timestamp <= b.timestamp) {
          startIdx++;
          currentTurnId2 = b.batchId;
        }
        b.turnId = currentTurnId2;
        const prompt = starts[startIdx]?.prompt;
        if (prompt && b.batchId === currentTurnId2) {
          b.userPrompt = prompt;
        }
      }
      continue;
    }
    let currentTurnId = convBatches[0].batchId;
    let prevEnded = Boolean(convBatches[0].turnEnded);
    const originTurnMap = /* @__PURE__ */ new Map();
    for (let i = 0; i < convBatches.length; i++) {
      const b = convBatches[i];
      const originKey = `${batchOriginWs.get(b.batchId) ?? ""}:${b.turnId ?? b.batchId}`;
      const mapped = originTurnMap.get(originKey);
      if (i > 0 && !mapped && prevEnded) {
        currentTurnId = b.batchId;
      } else if (mapped) {
        currentTurnId = mapped;
      }
      originTurnMap.set(originKey, currentTurnId);
      b.turnId = currentTurnId;
      prevEnded = Boolean(b.turnEnded);
    }
  }
}
async function consolidateFragmentedWorkspaces(storeRoot, env) {
  const wsParent = path5.join(storeRoot, "workspaces");
  const wsIds = await fs3.readdir(wsParent).catch(() => []);
  if (wsIds.length === 0) {
    return;
  }
  const activeStat = await fs3.stat(activeConversationsPath(storeRoot)).catch(() => null);
  const fingerprint = `${[...wsIds].sort().join(",")}|${activeStat?.mtimeMs ?? 0}`;
  if (consolidationFingerprints.get(storeRoot) === fingerprint) {
    return;
  }
  await withWorkspaceLock("__consolidate__", async () => {
    const currentIds = await fs3.readdir(wsParent).catch(() => []);
    const states = [];
    for (const id of currentIds) {
      const st = await readWorkspaceState(storeRoot, id);
      if (st && st.workspacePath) {
        states.push(st);
      }
    }
    const activeData = await readActiveConversationFile(storeRoot);
    const activeWsPaths = Object.values(activeData.byWorkspace ?? {}).map((e) => e.workspacePath).filter((p) => typeof p === "string" && p.length > 0 && isValidProjectRoot(p, env));
    const activeConvPaths = Object.values(activeData.byConversation ?? {}).map((e) => e.workspacePath).filter((p) => typeof p === "string" && p.length > 0 && isValidProjectRoot(p, env));
    const statePaths = states.map((s) => s.workspacePath).filter((p) => isValidProjectRoot(p, env));
    const allValidRoots = [.../* @__PURE__ */ new Set([...statePaths, ...activeWsPaths, ...activeConvPaths])];
    const childrenByParent = /* @__PURE__ */ new Map();
    for (const st of states) {
      if (!isValidProjectRoot(st.workspacePath, env)) continue;
      const parentPath = findShallowestStrictAncestor(st.workspacePath, allValidRoots, env);
      if (!parentPath) continue;
      const parentId = computeWorkspaceId(parentPath);
      if (parentId === st.workspaceId) continue;
      const group = childrenByParent.get(parentId) ?? { parentPath, children: [] };
      group.children.push(st);
      childrenByParent.set(parentId, group);
    }
    for (const [parentId, { parentPath, children }] of childrenByParent) {
      const childIds = children.map((c) => c.workspaceId).sort();
      const lockIds = [parentId, ...childIds].sort();
      const runWithLocks = async (idx) => {
        if (idx >= lockIds.length) {
          const existingParent = await readWorkspaceState(storeRoot, parentId);
          const parentState = existingParent ?? {
            version: 1,
            workspaceId: parentId,
            workspacePath: parentPath,
            updatedAt: Date.now(),
            files: {},
            batches: [],
            comments: []
          };
          parentState.workspacePath = parentPath;
          const batchOriginWs = /* @__PURE__ */ new Map();
          const batchById = /* @__PURE__ */ new Map();
          for (const b of parentState.batches) {
            batchOriginWs.set(b.batchId, parentId);
            batchById.set(b.batchId, b);
          }
          const commentById = /* @__PURE__ */ new Map();
          for (const c of parentState.comments) {
            commentById.set(c.id, c);
          }
          const mergedChildren = [];
          for (const childRef of children) {
            const child = await readWorkspaceState(storeRoot, childRef.workspaceId);
            if (!child) continue;
            mergedChildren.push(child);
            const childBlobsDir = workspaceBlobsDir(storeRoot, child.workspaceId);
            const blobNames = await fs3.readdir(childBlobsDir).catch(() => []);
            for (const name of blobNames) {
              if (!name.endsWith(".bin")) continue;
              const hash = name.slice(0, -4);
              await copyBlobBetweenWorkspaces(storeRoot, child.workspaceId, parentId, hash);
            }
            for (const b of child.batches) {
              if (batchById.has(b.batchId)) continue;
              const remappedFiles = b.files.map((f) => {
                const canonAbs = canonicalizeFilePathSync(f.absPath);
                const { relPath } = computeTrackedRelPath(parentPath, canonAbs);
                return { ...f, absPath: canonAbs, relPath };
              });
              const remappedBatch = { ...b, files: remappedFiles };
              batchOriginWs.set(remappedBatch.batchId, child.workspaceId);
              batchById.set(remappedBatch.batchId, remappedBatch);
            }
            for (const file of Object.values(child.files)) {
              const canonAbs = canonicalizeFilePathSync(file.absPath);
              const { relPath } = computeTrackedRelPath(parentPath, canonAbs);
              mergeTrackedFileIntoState(parentState, relPath, canonAbs, file);
            }
            for (const c of child.comments) {
              if (commentById.has(c.id)) continue;
              const absCandidate = path5.isAbsolute(c.relPath) ? c.relPath : path5.resolve(child.workspacePath, c.relPath);
              const { relPath } = computeTrackedRelPath(parentPath, absCandidate);
              commentById.set(c.id, { ...c, relPath });
            }
            if (child.reportedByConversation) {
              parentState.reportedByConversation = parentState.reportedByConversation ?? {};
              for (const [cid, batchId] of Object.entries(child.reportedByConversation)) {
                if (!parentState.reportedByConversation[cid]) {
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
          for (const child of mergedChildren) {
            await removeEmptyWorkspaceDir(storeRoot, child.workspaceId);
          }
          return;
        }
        await withWorkspaceLock(lockIds[idx], () => runWithLocks(idx + 1));
      };
      await runWithLocks(0);
    }
    await withWorkspaceLock("__active_conversations__", async () => {
      const data = await readActiveConversationFile(storeRoot);
      data.byConversation = data.byConversation ?? {};
      let dirty = false;
      const wsRootCandidates = [
        ...Object.values(data.byWorkspace).map((e) => e.workspacePath).filter((p) => typeof p === "string" && p.length > 0 && isValidProjectRoot(p, env)),
        ...allValidRoots
      ];
      for (const [k, entry] of Object.entries(data.byWorkspace)) {
        if (!entry.workspacePath || !isValidProjectRoot(entry.workspacePath, env)) continue;
        const anc = findShallowestStrictAncestor(entry.workspacePath, wsRootCandidates, env);
        if (anc) {
          const ancId = computeWorkspaceId(anc);
          const existing = data.byWorkspace[ancId];
          if (!existing || entry.updatedAt > existing.updatedAt) {
            data.byWorkspace[ancId] = {
              ...entry,
              title: existing?.title && !existing.title.startsWith("\u5BF9\u8BDD ") ? existing.title : entry.title,
              workspacePath: anc
            };
          }
          delete data.byWorkspace[k];
          dirty = true;
        }
      }
      for (const entry of Object.values(data.byWorkspace)) {
        if (!entry.conversationId || !entry.workspacePath) continue;
        const existingConv = data.byConversation[entry.conversationId];
        if (!existingConv || existingConv.workspacePath && isStrictSubdir(existingConv.workspacePath, entry.workspacePath)) {
          data.byConversation[entry.conversationId] = entry;
          dirty = true;
        }
      }
      if (data.latest?.workspacePath && isValidProjectRoot(data.latest.workspacePath, env)) {
        const anc = findShallowestStrictAncestor(data.latest.workspacePath, wsRootCandidates, env);
        if (anc) {
          data.latest = { ...data.latest, workspacePath: anc };
          dirty = true;
        }
      }
      if (dirty) {
        await atomicWriteFile(activeConversationsPath(storeRoot), JSON.stringify(data, null, 2));
      }
    });
    const finalIds = await fs3.readdir(wsParent).catch(() => []);
    const finalStat = await fs3.stat(activeConversationsPath(storeRoot)).catch(() => null);
    consolidationFingerprints.set(storeRoot, `${[...finalIds].sort().join(",")}|${finalStat?.mtimeMs ?? 0}`);
  });
}
async function listTrackedWorkspaces(env = process.env) {
  const storeRoot = resolveReviewStoreRoot(env);
  await consolidateFragmentedWorkspaces(storeRoot, env);
  const wsParent = path5.join(storeRoot, "workspaces");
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
      commentCount: state.comments.filter((c) => !c.archived).length,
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
  const oldLines = oldBuf ? parseTextLines(oldBuf) : [];
  const newLines = newBuf ? parseTextLines(newBuf) : [];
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
    if (!c.archived) commentCounts.set(c.relPath, (commentCounts.get(c.relPath) ?? 0) + 1);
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
      external: isExternalToWorkspace(state.workspacePath, file.absPath),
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
    const ids = new Set(batches2.map((b) => b.batchId));
    const convFiles = [];
    for (const { first, last, sources, editCount, lastTouchedAt, isLiveLatest, reverted, beforeKnown } of ranges.values()) {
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
        status: reverted ? "reverted" : last.accepted ? "accepted" : tracked?.status ?? "accepted",
        reviewed: reverted || last.accepted || (tracked?.reviewed ?? false),
        created: beforeKnown && first.created,
        external: isExternalToWorkspace(state.workspacePath, last.absPath),
        source: resolveMergedSource(sources),
        externallyModified: isLiveLatest ? tracked?.externallyModified ?? false : false,
        deletedOnDisk,
        isLiveLatest,
        addedLines: stats.addedLines,
        deletedLines: stats.deletedLines,
        editCount,
        lastTouchedAt,
        commentCount: state.comments.filter((c) => !c.archived && c.relPath === last.relPath && c.batchId && ids.has(c.batchId)).length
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
function acceptArgs(args) {
  const versions = /* @__PURE__ */ Object.create(null);
  if (args.versions && typeof args.versions === "object") {
    for (const [relPath, version] of Object.entries(args.versions)) {
      if (typeof version === "string") versions[relPath] = version;
    }
  }
  const relPaths = Array.isArray(args.relPaths) ? args.relPaths.filter((p) => typeof p === "string") : Object.keys(versions);
  return { ...reviewScopeFromArgs(args), relPaths, versions };
}
function commentSelection(args) {
  return {
    commentId: typeof args.commentId === "string" ? args.commentId : void 0,
    commentIds: Array.isArray(args.commentIds) ? args.commentIds.filter((id) => typeof id === "string") : [],
    archiveSent: args.archiveSent === true
  };
}
function collectFileRanges(state, batches, perTurn) {
  const ranges = /* @__PURE__ */ new Map();
  const last = batches.at(-1);
  if (!last) return ranges;
  const historical = perTurn && state.batches.filter((b) => (b.conversationId || "default") === (last.conversationId || "default")).at(-1)?.batchId !== last.batchId;
  const byFile = /* @__PURE__ */ new Map();
  for (const batch of batches) {
    for (const entry of batch.files) {
      const items = byFile.get(entry.relPath) ?? [];
      items.push({ batch, entry });
      byFile.set(entry.relPath, items);
    }
  }
  for (const [relPath, items] of byFile) {
    const file = state.files[relPath];
    const latest = file?.batchIds.at(-1);
    const end = items.findIndex((x) => x.batch.batchId === latest && !x.entry.turnReverted);
    const live = !historical && file?.status === "pending" && end >= 0;
    const tail = live ? end : items.length - 1;
    let start = live ? tail : 0;
    let pos = (file?.batchIds.length ?? 0) - 1;
    while (start > 0 && pos > 0) {
      const previous = items[start - 1];
      const next = items[start];
      if (previous.batch.batchId !== file.batchIds[pos - 1] || previous.batch.conversationId !== next.batch.conversationId || previous.entry.turnReverted || previous.entry.accepted || (previous.entry.remainingAfterBlob ?? previous.entry.afterBlob) !== next.entry.beforeBlob || !(previous.entry.beforeKnown ?? previous.batch.source !== "native") || !(next.entry.beforeKnown ?? next.batch.source !== "native")) break;
      start--;
      pos--;
    }
    const head = items[start];
    const final = items[tail];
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
      beforeKnown: head.entry.beforeKnown ?? head.batch.source !== "native"
    });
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
function versionFor(file, scope, baseline, disk) {
  return sha256Buffer(Buffer.from(JSON.stringify([
    scope.conversationId,
    scope.turnId,
    file.relPath,
    file.batchIds.at(-1),
    file.baselineBlob,
    file.baselineExisted,
    baseline,
    disk
  ])));
}
async function readPreview(state, options) {
  const env = options.env ?? process.env;
  const store = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  const mode = options.mode ?? "cumulative";
  const file = state.files[relPath];
  const comment = options.commentId ? state.comments.find((c) => c.id === options.commentId && c.relPath === relPath) : void 0;
  if (options.commentId && !comment?.afterBlob) return null;
  const scoped = options.conversationId || options.turnId;
  const range = mode === "batch" || comment ? void 0 : scoped || mode === "conversation" ? (await conversationFiles(state, options, env)).get(relPath) : collectFileRanges(state, state.batches, false).get(relPath);
  const batch = mode === "batch" ? state.batches.find((b) => b.batchId === options.batchId) : void 0;
  const entry = batch?.files.find((e) => e.relPath === relPath);
  if (!comment && (mode === "batch" ? !entry : mode === "conversation" ? !range : !file)) return null;
  const cumulative = mode === "cumulative" && !comment;
  const first = entry ?? range?.first;
  const last = entry ?? range?.last;
  const batchId = comment?.batchId ?? batch?.batchId ?? range?.batchIds.at(-1);
  const absPath = last?.absPath ?? file?.absPath ?? path5.resolve(state.workspacePath, relPath);
  const live = Boolean(!comment && file?.status === "pending" && range?.isLiveLatest);
  const before = comment ? comment.beforeBlob ?? null : cumulative ? file.baselineBlob : first.beforeBlob;
  const oldBuf = await readBlob(store, state.workspaceId, before);
  const created = comment ? !before : cumulative ? !file.baselineExisted : first.created;
  const known = comment ? !comment.beforeUnknown : cumulative ? file.baselineKnown ?? range?.beforeKnown : entry ? entry.beforeKnown ?? batch?.source !== "native" : range?.beforeKnown;
  const beforeUnknown = !known || !created && oldBuf === null;
  const current = live || cumulative && !scoped;
  const newBuf = current ? await fs3.readFile(absPath).catch(() => null) : await readBlob(store, state.workspaceId, comment?.afterBlob ?? last?.afterBlob ?? null);
  if (comment && (!newBuf || before && !oldBuf)) return null;
  const after = newBuf ? sha256Buffer(newBuf) : null;
  const externallyModified = live && after !== file?.lastAfterBlob;
  const version = file && current ? versionFor(file, options, before, after) : JSON.stringify([batchId, before, after]);
  const status = last?.turnReverted ? "reverted" : last?.accepted ? "accepted" : file?.status ?? "accepted";
  const revertBlocked = !live ? "\u5386\u53F2\u5FEB\u7167\u53EA\u8BFB" : beforeUnknown || !range?.beforeKnown ? "\u7F3A\u5C11\u53EF\u9760\u7684\u6539\u524D\u5FEB\u7167" : externallyModified ? "\u78C1\u76D8\u5185\u5BB9\u5DF2\u53D8\u5316\uFF0C\u5DF2\u4FDD\u7559\u5916\u90E8\u4FEE\u6539" : cumulative && range.limited ? "\u8BF7\u5728\u5BF9\u5E94\u4F1A\u8BDD\u4E2D\u67E5\u770B\u53EF\u64A4\u9500\u7684\u4FEE\u6539" : void 0;
  const pendingIds = new Set(cumulative ? file.batchIds : []);
  const pending = cumulative ? state.batches.filter((b) => pendingIds.has(b.batchId)) : [];
  const otherSources = pending.some((b) => (b.conversationId || "default") !== options.conversationId);
  const multipleTurns = new Set(pending.map((b) => b.turnId ?? b.batchId)).size > 1;
  const entries = pending.map((b) => b.files.find((e) => e.relPath === relPath));
  const incompleteHistory = pendingIds.size > pending.length || entries.some((entry2) => !entry2);
  const interveningEdits = entries.some((entry2, index) => {
    const previous = entries[index - 1];
    return previous && entry2 && (previous.remainingAfterBlob ?? previous.afterBlob) !== entry2.beforeBlob;
  });
  return {
    file,
    range,
    oldBuf,
    newBuf,
    before,
    after,
    meta: {
      workspaceId: state.workspaceId,
      workspacePath: state.workspacePath,
      relPath,
      absPath,
      mode,
      batchId,
      commentId: comment?.id,
      conversationId: options.conversationId,
      turnId: options.turnId,
      version,
      isLiveLatest: live,
      status,
      reviewed: status !== "pending" || Boolean(file?.reviewed),
      created: created && !beforeUnknown,
      beforeUnknown,
      limited: range?.limited,
      revertBlocked,
      otherSources,
      multipleTurns,
      incompleteHistory,
      interveningEdits,
      external: isExternalToWorkspace(state.workspacePath, absPath),
      deletedOnDisk: current && !newBuf,
      externallyModified
    }
  };
}
async function getFileDiff(options) {
  const env = options.env ?? process.env;
  const state = await readWorkspaceState(resolveReviewStoreRoot(env), options.workspaceId);
  if (!state) return null;
  const preview = await readPreview(state, options);
  if (!preview) return null;
  const { meta, oldBuf, newBuf, before, after } = preview;
  const isBinary = Boolean(oldBuf && isLikelyBinary(oldBuf) || newBuf && isLikelyBinary(newBuf));
  const oldLines = oldBuf && !isBinary ? parseTextLines(oldBuf) : [];
  const newLines = newBuf && !isBinary ? parseTextLines(newBuf) : [];
  const context = Math.max(0, Math.min(20, Math.trunc(options.contextLines ?? 3)));
  const diff = buildUnifiedDiffHunks(oldLines, newLines, context);
  const comments = state.comments.filter((c) => options.commentId ? c.id === options.commentId : !c.archived && c.relPath === meta.relPath && c.conversationId === options.conversationId && (!options.turnId || c.turnId === options.turnId) && c.batchId === meta.batchId && c.beforeBlob === before && c.afterBlob === after);
  return {
    ...meta,
    ...diff,
    comments,
    isBinary,
    unchanged: Boolean(newBuf && oldBuf?.equals(newBuf)),
    oldTotalLines: oldLines.length,
    newTotalLines: newLines.length
  };
}
function rawLines(buf) {
  const lines = [];
  let start = bomLength(buf);
  while (start < buf.length) {
    const lf = buf.indexOf(10, start);
    const end = lf < 0 ? buf.length : lf + 1;
    lines.push(buf.subarray(start, end));
    start = end;
  }
  return lines;
}
function restoreHunk(oldBuf, current, hunk) {
  const old = rawLines(oldBuf);
  const lines = rawLines(current);
  const bom = current.subarray(0, bomLength(current));
  const start = hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1;
  const replacement = [];
  for (const line of hunk.lines) {
    if (line.type === "del") replacement.push(old[line.oldLine - 1]);
    if (line.type === "context") replacement.push(lines[line.newLine - 1]);
  }
  lines.splice(start, hunk.newCount, ...replacement);
  const previous = hunk.lines.find((l) => l.type !== "context");
  if (previous && lines.length) {
    const edge = Math.min(lines.length, start + hunk.lines.indexOf(previous)) - 1;
    const original = old[(hunk.oldCount ? hunk.oldStart - 1 : hunk.oldStart) + edge - start];
    if (edge >= 0 && original) {
      const hasSeparator = lines[edge].at(-1) === 10;
      const needsSeparator = edge < lines.length - 1 || original.at(-1) === 10;
      if (hasSeparator !== needsSeparator) lines[edge] = original;
    }
  }
  return Buffer.concat([bom, ...lines]);
}
function archiveComments(state, status, matches) {
  for (const c of state.comments) {
    if (!c.archived && c.batchId && matches(c)) {
      c.archived = status;
      delete c.remainingLine;
      c.updatedAt = Date.now();
    }
  }
}
function revertTrackedFile(options) {
  return revertSelection(options);
}
function revertTrackedHunk(options) {
  return revertSelection(options, options);
}
async function revertSelection(options, part) {
  const env = options.env ?? process.env;
  const storeRoot = resolveReviewStoreRoot(env);
  const relPath = toPosixPath(options.relPath);
  const fail = (message, conflict = false) => ({ ok: false, conflict, message, relPath });
  return withWorkspaceLock(options.workspaceId, async () => {
    const state = await readWorkspaceState(storeRoot, options.workspaceId);
    if (!state) return fail("\u627E\u4E0D\u5230\u5BA1\u9605\u8BB0\u5F55");
    const preview = await readPreview(state, {
      ...options,
      mode: options.conversationId || options.turnId ? "conversation" : "cumulative"
    });
    if (!preview?.file || !preview.range) return fail("\u627E\u4E0D\u5230\u5F53\u524D\u6587\u4EF6\u7684\u5BA1\u9605\u8BB0\u5F55");
    const { meta, file, range, newBuf, oldBuf, before, after } = preview;
    if (!isSafeRevertTarget(file.absPath)) return fail("\u4E0D\u80FD\u64A4\u9500\u6B64\u8DEF\u5F84");
    if (meta.revertBlocked) return fail(meta.revertBlocked, meta.externallyModified);
    if (!newBuf || options.expectedVersion !== meta.version) {
      return fail("\u9884\u89C8\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5\u5DEE\u5F02\u3002", true);
    }
    let hunk;
    let restored = oldBuf;
    if (part) {
      if (meta.created || !oldBuf || isLikelyBinary(oldBuf) || isLikelyBinary(newBuf)) {
        return fail("\u6B64\u6587\u4EF6\u4EC5\u652F\u6301\u6574\u6587\u4EF6\u64A4\u9500");
      }
      const context = Math.max(0, Math.min(20, Math.trunc(part.contextLines ?? 3)));
      const diff = buildUnifiedDiffHunks(parseTextLines(oldBuf), parseTextLines(newBuf), context);
      hunk = diff.hunks[part.hunkIndex];
      if (diff.truncated || !hunk || part.expectedHeader !== hunk.header) {
        return fail("\u5DEE\u5F02\u5757\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u9884\u89C8\u3002", true);
      }
      restored = restoreHunk(oldBuf, newBuf, hunk);
    }
    if (restored) {
      await atomicWriteFile(file.absPath, restored, range.first.beforeMode ?? file.baselineMode);
    } else if (meta.created) {
      await fs3.unlink(file.absPath);
    } else return fail("\u7F3A\u5C11\u53EF\u8FD8\u539F\u7684\u539F\u6587");
    const hash = restored ? await writeBlob(storeRoot, options.workspaceId, restored) : null;
    const complete = hash === before;
    const affected = new Set(range.batchIds);
    archiveComments(state, "reverted", (c) => {
      if (c.relPath !== relPath || !affected.has(c.batchId)) return false;
      if (!hunk || complete) return true;
      if (!hash || c.line === null || c.beforeBlob !== before || (c.remainingLine?.afterBlob ?? c.afterBlob) !== after) return false;
      const line = c.remainingLine?.line ?? c.line;
      if (hunk.lines.some((l) => l.type !== "context" && (c.side === "old" ? l.oldLine : l.newLine) === line)) return true;
      const shifted = c.side === "new" && line > hunk.newStart + Math.max(0, hunk.newCount - 1);
      c.remainingLine = { afterBlob: hash, line: shifted ? line + hunk.oldCount - hunk.newCount : line };
      return false;
    });
    file.reviewed = false;
    file.lastTouchedAt = Date.now();
    if (hash) file.lastAfterBlob = hash;
    if (hash && !complete) range.last.remainingAfterBlob = hash;
    if (complete) {
      for (const batch of state.batches) {
        if (!affected.has(batch.batchId)) continue;
        const item = batch.files.find((f) => f.relPath === relPath);
        if (item) item.turnReverted = true;
      }
      file.batchIds = file.batchIds.filter((id) => !affected.has(id));
      if (!file.batchIds.length || hash === file.baselineBlob) {
        file.status = "reverted";
        file.reviewed = true;
      } else {
        const prior = state.batches.find((b) => b.batchId === file.batchIds.at(-1));
        const entry = prior?.files.find((f) => f.relPath === relPath);
        if (entry) file.lastAfterBlob = entry.remainingAfterBlob ?? entry.afterBlob;
      }
    }
    await writeWorkspaceState(storeRoot, state);
    return { ok: true, message: hunk ? "\u5DF2\u64A4\u9500\u9009\u4E2D\u5DEE\u5F02\u5757" : "\u5DF2\u64A4\u9500\u672C\u6B21\u9884\u89C8\u4E2D\u7684\u4FEE\u6539", relPath, fileStatus: file.status };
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
    const accepted = [];
    const skipped = [];
    if (!state) return { ok: false, acceptedCount: 0, accepted, skipped };
    const scope = options.conversationId || options.turnId ? await conversationFiles(state, options, env) : null;
    for (const relPath of new Set(options.relPaths.map(toPosixPath))) {
      const file = state.files[relPath];
      if (!file || file.status !== "pending" || scope && !scope.get(relPath)?.isLiveLatest) {
        skipped.push({ relPath, reason: "\u5BA1\u9605\u8303\u56F4\u5DF2\u53D8\u5316" });
        continue;
      }
      const disk = await fs3.readFile(file.absPath).catch(() => null);
      const hash = disk ? sha256Buffer(disk) : null;
      if (!disk || options.versions[relPath] !== versionFor(file, options, file.baselineBlob, hash)) {
        skipped.push({ relPath, reason: disk ? "\u9884\u89C8\u5DF2\u8FC7\u671F" : "\u6587\u4EF6\u4E0D\u53EF\u8BFB\u53D6" });
        continue;
      }
      const ids = new Set(file.batchIds);
      for (const b of state.batches) {
        if (!ids.has(b.batchId)) continue;
        const entry = b.files.find((e) => e.relPath === relPath);
        if (entry) entry.accepted = true;
      }
      archiveComments(state, "accepted", (c) => c.relPath === relPath && ids.has(c.batchId) && (!options.conversationId || c.conversationId === options.conversationId));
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
      if (!existing || existing.archived) return { ok: false, message: "\u6279\u6CE8\u5DF2\u5904\u7406\u6216\u5DF2\u5220\u9664" };
      existing.body = body;
      existing.updatedAt = now;
      await writeWorkspaceState(storeRoot, state);
      return { ok: true, comment: existing };
    }
    const preview = await readPreview(state, {
      ...options,
      mode: options.conversationId ? "conversation" : "cumulative"
    });
    const owner = state.batches.find((b) => b.batchId === preview?.meta.batchId);
    if (!owner || !preview?.newBuf || options.expectedVersion && options.expectedVersion !== preview.meta.version) {
      return { ok: false, message: "\u6279\u6CE8\u5BF9\u5E94\u7684\u7248\u672C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u67E5\u770B\u5DEE\u5F02\u3002" };
    }
    const comment = {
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
    const ids = new Set(options.commentIds ?? []);
    if (options.commentId) ids.add(options.commentId);
    if (options.archiveSent) {
      archiveComments(state, "sent", (c) => ids.has(c.id));
    } else {
      state.comments = state.comments.filter((c) => !ids.has(c.id));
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
      state.batches = state.batches.filter((batch) => {
        batch.files = batch.files.filter((item) => state.files[item.relPath]?.batchIds.includes(batch.batchId));
        return batch.files.length > 0;
      });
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
    const full = path5.join(dir, entry.name);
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
        const target = path5.join(blobsDir, name);
        const st = await fs3.stat(target);
        if (st.mtimeMs >= graceCutoff) continue;
        await fs3.unlink(target);
      } catch {
      }
    }
  }
}
async function pruneStorageIfNeeded(storeRoot, maxBytes) {
  const wsParent = path5.join(storeRoot, "workspaces");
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
async function findReviewContext(conversationId, batchId, env = process.env) {
  const cid = conversationId.trim();
  if (!cid && !batchId) return null;
  const storeRoot = resolveReviewStoreRoot(env);
  await consolidateFragmentedWorkspaces(storeRoot, env);
  const wsParent = path5.join(storeRoot, "workspaces");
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
var __dirname = path6.dirname(fileURLToPath(import.meta.url));
var HTML_PATH = path6.join(__dirname, "review-sidecar.html");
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
        commentId: typeof args.commentId === "string" ? args.commentId : void 0,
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
      return await revertTrackedFile({
        workspaceId,
        relPath,
        expectedVersion: String(args.expectedVersion ?? ""),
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
        expectedVersion: String(args.expectedVersion ?? ""),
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
      return acceptTrackedFiles({ workspaceId, ...acceptArgs(args), env: process.env });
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
        ...reviewScopeFromArgs(args),
        expectedVersion: String(args.expectedVersion ?? ""),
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
      return deleteReviewComment({ workspaceId, ...commentSelection(args), env: process.env });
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
    const target = overridePath ? path6.resolve(overridePath) : HTML_PATH;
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
