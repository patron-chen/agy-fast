import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { createAgyFastServer } from "../src/mcp-server-core.js";
import { runApplyEdits } from "../src/tools/apply-edits.js";
import { REVIEW_APP_MIME, REVIEW_APP_URI } from "../src/tools/review-tools.js";
import {
  clampFilePaneWidth,
  COLLAPSE_SNAP_THRESHOLD,
  DEFAULT_FILE_PANE_WIDTH,
  getMaxFilePaneWidth,
  LAYOUT_STORAGE_KEY,
  loadLayoutPrefs,
  MIN_DIFF_PANE_WIDTH,
  MIN_FILE_PANE_WIDTH,
  RESIZER_WIDTH,
  resolveDragLayout,
  saveLayoutPrefs,
  type StorageLike,
} from "../src/ui/review-app/layout.js";
import {
  acceptTrackedFiles,
  clearWorkspaceHistory,
  recordApplyEditsBatch,
  recordNativePostEdit,
  stageNativeEditSnapshot,
  bindLatestBatchToConversation,
  buildUnifiedDiffHunks,
  computeWorkspaceId,
  consumeUnreportedConversationSummary,
  deleteReviewComment,
  findReviewContext,
  finishReviewTurn,
  getFileDiff,
  getWorkspaceStateView,
  listTrackedWorkspaces,
  pruneStorageIfNeeded,
  type WorkspaceReviewState,
  recordActiveConversationContext,
  resolveReviewStoreRoot,
  revertTrackedFile,
  revertTrackedHunk,
  setFileReviewed,
  upsertReviewComment,
} from "../src/utils/review-store.js";

describe("agy-fast Review MCP App & Store", () =>
{
  let tmpWorkspace: string;
  let tmpStoreDir: string;
  let testEnv: NodeJS.ProcessEnv;

  before(async () =>
  {
    tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-review-ws-"));
    tmpStoreDir = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-review-store-"));
    testEnv = {
      ...process.env,
      AGY_FAST_REVIEW_DIR: tmpStoreDir,
    };

    await fs.writeFile(
      path.join(tmpWorkspace, "alpha.ts"),
      [
        "export function alpha(x: number): number",
        "{",
        "  const a = x + 1;",
        "  const b = x + 2;",
        "  const c = x + 3;",
        "  const d = x + 4;",
        "  const e = x + 5;",
        "  const f = x + 6;",
        "  const g = x + 7;",
        "  const h = x + 8;",
        "  return a + h;",
        "}",
        "",
      ].join("\r\n"),
      "utf8",
    );
  });

  after(async () =>
  {
    await fs.rm(tmpWorkspace, { recursive: true, force: true });
    await fs.rm(tmpStoreDir, { recursive: true, force: true });
  });

  it("keeps the last accepted version, stops at other writers, and rejects stale previews", async () =>
  {
    const cwd = path.join(tmpWorkspace, "boundaries");
    await fs.mkdir(cwd);
    const workspaceId = computeWorkspaceId(cwd);
    const env = { ...testEnv, AGY_FAST_REVIEW_DIR: path.join(tmpStoreDir, "boundaries") };
    const args = { workspaceId, relPath: "a.ts", conversationId: "A", env };
    const file = path.join(cwd, args.relPath);
    const change = async (conversationId: string, before: string | null, afterText: string, relPath = "a.ts") =>
    {
      const absPath = path.join(cwd, relPath);
      await fs.writeFile(absPath, afterText);
      return recordApplyEditsBatch({
        workspacePath: cwd, conversationId, summary: "edit", env,
        writes: [{
          relPath, absPath, created: before === null, existed: before !== null, originalMode: null,
          originalBuffer: before === null ? null : Buffer.from(before),
          newBuffer: Buffer.from(afterText), hunkCount: 1, lineDelta: 0,
        }],
      });
    };
    const preview = async () => (await getFileDiff({ ...args, mode: "conversation" }))!;
    await change("A", null, "B\n");
    const version = (await getFileDiff(args))!.version;
    assert.equal((await acceptTrackedFiles({ ...args, relPaths: ["a.ts"], versions: { "a.ts": version } })).acceptedCount, 1);
    await change("A", "B\n", "C\n");
    const current = await preview();
    assert.equal(current.created, false);
    assert.equal((await revertTrackedFile({ ...args, expectedVersion: current.version })).ok, true);
    assert.equal(await fs.readFile(file, "utf8"), "B\n");

    await change("A", "B\n", "C\n");
    await change("B", "C\n", "D\n");
    await change("A", "D\n", "E\n");
    const last = await preview();
    const combined = (await getFileDiff(args))!;
    assert.equal(combined.otherSources, true);
    assert.equal(combined.multipleTurns, true);
    assert.deepEqual(last.hunks[0]!.lines.map((l) => l.content), ["D", "E"]);
    assert.equal(combined.hunks[0]!.lines[0]!.content, "B");
    await fs.writeFile(file, "F\n");
    const stale = await revertTrackedHunk({ ...args, expectedVersion: last.version, hunkIndex: 0, expectedHeader: last.hunks[0]!.header });
    assert.equal(stale.conflict, true);
    assert.equal(await fs.readFile(file, "utf8"), "F\n");
    await change("A", "F\n", "G\n");
    assert.equal((await revertTrackedFile({ ...args, expectedVersion: last.version })).ok, false);
    assert.equal((await revertTrackedFile({ ...args, expectedVersion: (await preview()).version })).ok, true);
    assert.equal(await fs.readFile(file, "utf8"), "F\n");
  });

  it("accepts a selected file across turns, retains snapshots and restores a subsequent native edit to its actual preimage", async () =>
  {
    const workspacePath = path.join(tmpWorkspace, "whole-preview");
    await fs.mkdir(workspacePath);
    const env = { ...testEnv, AGY_FAST_REVIEW_DIR: path.join(tmpStoreDir, "whole-preview") };
    const conversationId = "whole-preview";
    const relPath = "config.txt";
    const absPath = path.join(workspacePath, relPath);
    const scope = { workspaceId: computeWorkspaceId(workspacePath), conversationId, relPath, env };
    const edit = async (toolCallId: string, text: string) =>
    {
      await stageNativeEditSnapshot({ toolCallId, filePaths: [absPath], env });
      await fs.writeFile(absPath, text);
      await recordNativePostEdit({
        ...scope, toolCallId, workspacePath, targetPaths: [absPath], toolName: "edit_file",
      });
    };
    await fs.writeFile(absPath, "timeout=10\nretries=1\n");
    await edit("first", "timeout=30\nretries=1\n");
    const first = (await getWorkspaceStateView(scope.workspaceId, env))!.batches[0]!.turnId!;
    await upsertReviewComment({ ...scope, turnId: first, side: "new", line: 1, body: "timeout" });
    await finishReviewTurn(conversationId, undefined, env);
    await edit("second", "timeout=30\nretries=3\n");
    const turnId = (await getWorkspaceStateView(scope.workspaceId, env))!.batches[0]!.turnId!;
    assert.notEqual(turnId, first);
    await upsertReviewComment({ ...scope, turnId, side: "new", line: 2, body: "retries" });
    await setFileReviewed({ ...scope, turnId, reviewed: true });
    const local = (await getFileDiff({ ...scope, mode: "conversation", turnId }))!;
    const full = (await getFileDiff({ ...scope, mode: "cumulative", turnId }))!;
    assert.equal(local.addedLines, 1);
    assert.equal(full.addedLines, 2);
    assert.equal(full.multipleTurns, true);
    const accept = (version: string) => acceptTrackedFiles({ ...scope, turnId, relPaths: [relPath], versions: { [relPath]: version } });
    assert.equal((await accept(local.version)).acceptedCount, 0);
    assert.deepEqual((await accept(full.version)).accepted, [relPath]);
    const historical = (await getFileDiff({ ...scope, mode: "conversation", turnId: first }))!;
    assert.equal(historical.isLiveLatest, false);
    assert.equal(historical.hunks[0]!.lines.at(-1)!.content, "retries=1");
    const notes = (await getWorkspaceStateView(scope.workspaceId, env))!.comments;
    assert.deepEqual(notes.map((c) => c.archived), ["accepted", "accepted"]);
    await fs.writeFile(absPath, "manual change\n");
    await edit("third", "tool change\n");
    const next = (await getFileDiff({ ...scope, mode: "conversation" }))!;
    assert.equal((await revertTrackedFile({ ...scope, expectedVersion: next.version })).ok, true);
    assert.equal(await fs.readFile(absPath, "utf8"), "manual change\n");
  });

  it("does not treat a missing native preimage as proof that the file was created", async () =>
  {
    const workspacePath = path.join(tmpWorkspace, "native-delete");
    await fs.mkdir(workspacePath);
    const env = { ...testEnv, AGY_FAST_REVIEW_DIR: path.join(tmpStoreDir, "native-delete") };
    const workspaceId = computeWorkspaceId(workspacePath);
    for (const staged of [true, false])
    {
      const relPath = staged ? "known.txt" : "unknown.txt";
      const file = path.join(workspacePath, relPath);
      const args = { workspaceId, relPath, conversationId: "native", env };
      await fs.writeFile(file, "hand edit\nremove\n");
      if (staged) await stageNativeEditSnapshot({ toolCallId: relPath, filePaths: [file], env });
      await fs.writeFile(file, "hand edit\n");
      await recordNativePostEdit({ ...args, workspacePath, toolCallId: relPath, toolName: "edit_file", targetPaths: [file] });
      const diff = (await getFileDiff({ ...args, mode: "conversation" }))!;
      assert.equal(diff.created, false);
      assert.equal(Boolean(diff.revertBlocked), !staged);
      assert.equal((await revertTrackedFile({ ...args, expectedVersion: diff.version })).ok, staged);
      assert.equal(await fs.readFile(file, "utf8"), staged ? "hand edit\nremove\n" : "hand edit\n");
    }
  });

  it("skips changed previews, keeps their notes, and cleans only resolved paths in a mixed batch", async () =>
  {
    const cwd = path.join(tmpWorkspace, "accept-some");
    await fs.mkdir(cwd);
    const env = { ...testEnv, AGY_FAST_REVIEW_DIR: path.join(tmpStoreDir, "some") };
    const workspaceId = computeWorkspaceId(cwd);
    const conversationId = "some";
    const scope = { workspaceId, conversationId, env };
    const relPaths = ["one.ts", "two.ts", "three.ts", "four.ts", "five.ts"];
    const writes = await Promise.all(relPaths.map(async (relPath) =>
    {
      const absPath = path.join(cwd, relPath);
      const newBuffer = Buffer.from("edited\n");
      await fs.writeFile(absPath, newBuffer);
      return {
        relPath, absPath, created: false, existed: true, originalMode: null, originalBuffer: Buffer.from("base\n"),
        newBuffer, hunkCount: 1, lineDelta: 0,
      };
    }));
    const batch = await recordApplyEditsBatch({ workspacePath: cwd, conversationId, writes, summary: "batch", env });
    const versions: Record<string, string> = {};
    for (const relPath of relPaths)
    {
      const diff = (await getFileDiff({ ...scope, relPath }))!;
      versions[relPath] = diff.version;
      await upsertReviewComment({ ...scope, relPath, side: "file", line: null, body: relPath });
    }
    await fs.writeFile(writes[1]!.absPath, "hand edit\n");
    const server = createAgyFastServer({ env });
    const response = await server.handleMessage({
      jsonrpc: "2.0", id: 10, method: "tools/call",
      params: { name: "review_accept", arguments: { workspaceId, conversationId, relPaths, versions } },
    });
    const { structuredContent: result } = response!.result as {
      structuredContent: { acceptedCount: number; skipped: Array<{ relPath: string }> };
    };
    assert.equal(result.acceptedCount, 4);
    assert.deepEqual(result.skipped.map((f) => f.relPath), ["two.ts"]);
    await clearWorkspaceHistory({ workspaceId, onlyResolved: true, env });
    const view = (await getWorkspaceStateView(workspaceId, env))!;
    assert.deepEqual(view.conversations[0]!.files.map((f) => f.relPath), ["two.ts"]);
    assert.equal(view.comments.filter((c) => c.archived === "accepted").length, 4);
    const pending = view.comments.find((c) => !c.archived)!;
    assert.equal(pending.relPath, "two.ts");
    assert.equal(pending.batchId, batch.batchId);
    const snapshot = await getFileDiff({ ...scope, mode: "conversation", relPath: "two.ts", commentId: pending.id });
    assert.equal(snapshot?.isLiveLatest, false);
    assert.equal(snapshot?.hunks[0]?.lines.at(-1)?.content, "edited");
    assert.equal((await getFileDiff({ ...scope, mode: "conversation", relPath: "two.ts" }))?.comments.length, 0);
    await deleteReviewComment({ workspaceId, commentIds: [pending.id], archiveSent: true, env });
    const sent = await getWorkspaceStateView(workspaceId, env);
    assert.equal(sent?.comments.find((c) => c.id === pending.id)?.archived, "sent");
    assert.equal(sent?.conversations[0]?.files[0]?.commentCount, 0);
  });

  it("reverts only the selected block including its original line endings and associated notes", async () =>
  {
    const cwd = path.join(tmpWorkspace, "mixed-eol");
    await fs.mkdir(cwd);
    const env = { ...testEnv, AGY_FAST_REVIEW_DIR: path.join(tmpStoreDir, "mixed-eol") };
    const relPath = "mixed.ts";
    const absPath = path.join(cwd, relPath);
    const original = "\uFEFFone\r\n2\n3\r\n4\n5\n6\n7\n8\n9\r\nten\n11\n12\n13\n14\n15\n16\n17\nend";
    const edited = original.replace("one", "ONE\nextra").replace("ten", "TEN") + "\r\nmore";
    await fs.writeFile(absPath, edited);
    const { workspaceId, conversationId } = await recordApplyEditsBatch({
      workspacePath: cwd, conversationId: "mixed", summary: "edit", env, writes: [{
        relPath, absPath, created: false, existed: true, originalMode: null,
        originalBuffer: Buffer.from(original), newBuffer: Buffer.from(edited), hunkCount: 3, lineDelta: 2,
      }],
    });
    const scope = { workspaceId, relPath, conversationId, env, mode: "conversation" as const };
    for (const line of [1, 11, 20])
    {
      await upsertReviewComment({ ...scope, side: "new", line, body: "fix " + line });
    }
    const diff = (await getFileDiff(scope))!;
    assert.equal(diff.hunks.length, 3);
    const result = await revertTrackedHunk({
      ...scope, hunkIndex: 0, expectedHeader: diff.hunks[0]!.header, expectedVersion: diff.version,
    });
    assert.equal(result.ok, true);
    assert.equal(await fs.readFile(absPath, "utf8"), original.replace("ten", "TEN") + "\r\nmore");
    const view = (await getWorkspaceStateView(workspaceId, env))!;
    assert.deepEqual(view.comments.map((c) => c.archived), ["reverted", undefined, undefined]);
    const remaining = (await getFileDiff(scope))!;
    await revertTrackedHunk({
      ...scope, hunkIndex: 0, expectedHeader: remaining.hunks[0]!.header, expectedVersion: remaining.version,
    });
    const second = (await getWorkspaceStateView(workspaceId, env))!;
    assert.deepEqual(second.comments.map((c) => c.archived), ["reverted", "reverted", undefined]);
    assert.equal(second.comments[1]!.line, 11, "the original anchor is immutable");
    // Follow-up work can still be undone after a partial revert. The original notes
    // should keep pointing at their first snapshot.
    await finishReviewTurn(conversationId, undefined, env);
    const partial = await fs.readFile(absPath, "utf8");
    const followUp = partial.replace("ten", "again");
    await fs.writeFile(absPath, followUp);
    const follow = await recordApplyEditsBatch({
      workspacePath: cwd, conversationId, summary: "follow", env, writes: [{
        relPath, absPath, created: false, existed: true, originalMode: null,
        originalBuffer: Buffer.from(partial), newBuffer: Buffer.from(followUp), hunkCount: 1, lineDelta: 0,
      }],
    });
    const latest = { ...scope, turnId: follow.batchId };
    const current = (await getFileDiff(latest))!;
    assert.equal((await revertTrackedFile({ ...latest, expectedVersion: current.version })).ok, true);
    assert.equal(await fs.readFile(absPath, "utf8"), partial);
    const last = (await getFileDiff(scope))!;
    assert.equal(last.revertBlocked, undefined);
    await revertTrackedHunk({
      ...scope, hunkIndex: 0, expectedHeader: last.hunks[0]!.header, expectedVersion: last.version,
    });
    assert.equal(await fs.readFile(absPath, "utf8"), original);
    assert.equal((await getFileDiff(scope))?.status, "reverted");
    await clearWorkspaceHistory({ workspaceId, onlyResolved: true, env });
    const archived = (await getWorkspaceStateView(workspaceId, env))!;
    assert.equal(archived.comments.filter((c) => c.archived === "reverted").length, 3);
    const snapshot = await getFileDiff({ ...scope, commentId: archived.comments[1]!.id });
    assert.equal(snapshot?.hunks.length, 3);
    assert.equal(snapshot?.isLiveLatest, false);
    const stored = path.join(env.AGY_FAST_REVIEW_DIR, "workspaces", workspaceId);
    const afterPath = path.join(stored, "blobs", archived.comments[1]!.afterBlob + ".bin");
    await fs.utimes(afterPath, 0, 0);
    await pruneStorageIfNeeded(env.AGY_FAST_REVIEW_DIR, 1);
    assert.equal(await getFileDiff({ ...scope, commentId: archived.comments[1]!.id }), null);
    assert.equal((await getWorkspaceStateView(workspaceId, env))?.comments[1]!.body, "fix 11");
  });

  it("retains pending paths after both history limits and recovers older stores without a batch", async () =>
  {
    const workspacePath = path.join(tmpWorkspace, "history-limit");
    await fs.mkdir(workspacePath);
    const store = path.join(tmpStoreDir, "history-limit");
    const env = { ...testEnv, AGY_FAST_REVIEW_DIR: store };
    const write = async (relPath: string) =>
    {
      const absPath = path.join(workspacePath, relPath);
      await fs.writeFile(absPath, "after\n");
      return recordApplyEditsBatch({
        workspacePath, conversationId: "long", summary: "edit", env,
        writes: [{ relPath, absPath, existed: true, originalMode: null, created: false, hunkCount: 1,
          originalBuffer: Buffer.from("before\n"), newBuffer: Buffer.from("after\n"), lineDelta: 0 }],
      });
    };
    const { workspaceId, batchId } = await write("first.ts");
    const file = path.join(store, "workspaces", workspaceId, "state.json");
    const stored = async () => JSON.parse(await fs.readFile(file, "utf8")) as WorkspaceReviewState;
    // Fill the history with unrelated, closed batches without performing 200 fsyncs.
    const initial = await stored();
    for (let i = 1; i < 200; i++)
    {
      initial.batches.push({ ...initial.batches[0]!, batchId: "older-" + i, files: [] });
    }
    await fs.writeFile(file, JSON.stringify(initial));
    await write("last.ts");
    const live = async () => (await getWorkspaceStateView(workspaceId, env))!.conversations
      .flatMap((c) => c.files.filter((f) => f.isLiveLatest).map((f) => f.relPath)).sort();
    assert.deepEqual(await live(), ["first.ts", "last.ts"]);
    await pruneStorageIfNeeded(store, 1);
    assert.deepEqual(await live(), ["first.ts", "last.ts"]);
    const trimmed = await stored();
    trimmed.batches = trimmed.batches.filter((b) => b.batchId !== batchId);
    await fs.writeFile(file, JSON.stringify(trimmed));
    assert.deepEqual(await live(), ["first.ts", "last.ts"]);
    const recovered = (await getWorkspaceStateView(workspaceId, env))!.conversations
      .find((c) => c.files.some((f) => f.relPath === "first.ts"))!;
    const preview = await getFileDiff({
      workspaceId, conversationId: recovered.conversationId, relPath: "first.ts", mode: "conversation", env,
    });
    assert.ok(preview?.revertBlocked);
  });

  it("computes accurate Myers diff hunks", () =>
  {
    const { hunks, addedLines, deletedLines } = buildUnifiedDiffHunks(
      ["line1", "line2", "line3", "line4", "line5"],
      ["line1", "line2-mod", "line3", "line4", "line5", "line6"],
      1,
    );
    assert.equal(addedLines, 2);
    assert.equal(deletedLines, 1);
    assert.equal(hunks.length, 2);
    assert.equal(hunks[0]?.header, "@@ -1,3 +1,3 @@");
    assert.equal(hunks[1]?.header, "@@ -5,1 +5,2 @@");
  });

  it("tracks multi-batch apply_edits, cumulative vs batch diff, hunk revert, conflict protection, comments, and accept", async () =>
  {
    // Batch 1: edit alpha.ts (2 distant hunks) + create beta.ts
    const res1 = await runApplyEdits(
      {
        cwd: tmpWorkspace,
        edits: [
          {
            path: "alpha.ts",
            hunks: [
              { target: "  const a = x + 1;", replacement: "  const a = x + 10;" },
              { target: "  return a + h;", replacement: "  return a + h + 100;" },
            ],
          },
          {
            path: "beta.ts",
            create: "export const BETA = 1;\n",
          },
        ],
      },
      { env: testEnv, toolSummary: "Update alpha and create beta" },
    );
    assert.equal(res1.isError, false);
    assert.ok(res1.structuredContent);
    const workspaceId = String(res1.structuredContent.workspaceId);
    const batch1Id = String(res1.structuredContent.batchId);
    assert.equal(res1.structuredContent.pendingCount, 2);

    // Batch 2: modify alpha.ts again
    const res2 = await runApplyEdits(
      {
        cwd: tmpWorkspace,
        edits: [
          {
            path: "alpha.ts",
            hunks: [
              { target: "  const a = x + 10;", replacement: "  const a = x + 20;" },
            ],
          },
        ],
      },
      { env: testEnv, toolSummary: "Second tweak on alpha" },
    );
    assert.equal(res2.isError, false);
    const batch2Id = String(res2.structuredContent?.batchId);

    const workspaces = await listTrackedWorkspaces(testEnv);
    assert.equal(workspaces.length, 1);
    assert.equal(workspaces[0]?.pendingCount, 2);
    assert.equal(workspaces[0]?.batchCount, 2);

    // Cumulative diff on alpha.ts should compare original baseline (x + 1) to latest (x + 20)
    const cumDiff = await getFileDiff({
      workspaceId,
      relPath: "alpha.ts",
      mode: "cumulative",
      contextLines: 1,
      env: testEnv,
    });
    assert.ok(cumDiff);
    assert.equal(cumDiff.hunks.length, 2);
    assert.ok(cumDiff.hunks[0]!.lines.some((l) => l.type === "del" && l.content.includes("x + 1;")));
    assert.ok(cumDiff.hunks[0]!.lines.some((l) => l.type === "add" && l.content.includes("x + 20;")));

    // Batch 2 diff should only compare x + 10 -> x + 20
    const b2Diff = await getFileDiff({
      workspaceId,
      relPath: "alpha.ts",
      mode: "batch",
      batchId: batch2Id,
      contextLines: 1,
      env: testEnv,
    });
    assert.ok(b2Diff);
    assert.equal(b2Diff.hunks.length, 1);
    assert.ok(b2Diff.hunks[0]!.lines.some((l) => l.type === "del" && l.content.includes("x + 10;")));
    assert.ok(b2Diff.hunks[0]!.lines.some((l) => l.type === "add" && l.content.includes("x + 20;")));
    assert.notEqual(batch1Id, batch2Id);

    // Hunk revert: revert only hunk #1 (return a + h + 100 -> return a + h), preserving CRLF
    const hunkRev = await revertTrackedHunk({
      workspaceId,
      relPath: "alpha.ts",
      hunkIndex: 1,
      expectedHeader: cumDiff.hunks[1]!.header,
      expectedVersion: cumDiff.version,
      contextLines: 1,
      env: testEnv,
    });
    assert.equal(hunkRev.ok, true);
    const diskAfterHunkRev = await fs.readFile(path.join(tmpWorkspace, "alpha.ts"), "utf8");
    assert.ok(diskAfterHunkRev.includes("\r\n"), "CRLF line endings must be preserved");
    assert.ok(diskAfterHunkRev.includes("const a = x + 20;"));
    assert.ok(diskAfterHunkRev.includes("return a + h;"));
    assert.ok(!diskAfterHunkRev.includes("+ 100"));

    // Review comment CRUD
    const cAdd = await upsertReviewComment({
      workspaceId,
      relPath: "alpha.ts",
      side: "new",
      line: 3,
      snippet: "  const a = x + 20;",
      body: "Use a named constant here.",
      env: testEnv,
    });
    assert.equal(cAdd.ok, true);
    assert.ok(cAdd.comment?.id);

    const stateWithComment = await getWorkspaceStateView(workspaceId, testEnv);
    assert.equal(stateWithComment?.comments.length, 1);

    const cDel = await deleteReviewComment({
      workspaceId,
      commentId: cAdd.comment!.id,
      env: testEnv,
    });
    assert.equal(cDel.remainingCount, 0);

    // Reviewed toggle + Accept advances baseline
    const revToggle = await setFileReviewed({
      workspaceId,
      relPath: "alpha.ts",
      reviewed: true,
      env: testEnv,
    });
    assert.equal(revToggle.reviewed, true);

    const acc = await acceptTrackedFiles({
      workspaceId,
      relPaths: ["alpha.ts"],
      versions: { "alpha.ts": (await getFileDiff({ workspaceId, relPath: "alpha.ts", env: testEnv }))!.version },
      env: testEnv,
    });
    assert.equal(acc.acceptedCount, 1);

    // External modification conflict protection on beta.ts
    const betaPath = path.join(tmpWorkspace, "beta.ts");
    const beta = await getFileDiff({ workspaceId, relPath: "beta.ts", env: testEnv });
    await fs.writeFile(betaPath, "export const BETA = 999;\n", "utf8");

    const blockedRevert = await revertTrackedFile({
      workspaceId,
      relPath: "beta.ts",
      expectedVersion: beta!.version,
      env: testEnv,
    });
    assert.equal(blockedRevert.ok, false);
    assert.equal(blockedRevert.conflict, true);

    // A stale preview must never delete the user's changes.
    assert.equal(await fs.readFile(betaPath, "utf8"), "export const BETA = 999;\n");
  });

  it("serves MCP App resources, tool metadata, empty entrypoint launch, and app-only tools", async () =>
  {
    const server = createAgyFastServer({ env: testEnv });

    const initResp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "antigravity-desktop", version: "2.36.0" },
      },
    });
    const initResult = initResp?.result as { capabilities?: { resources?: unknown } };
    assert.ok(initResult?.capabilities?.resources, "initialize must advertise resources capability");

    const listRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "resources/list",
    });
    const resources = (listRes?.result as { resources: Array<{ uri: string; mimeType: string }> }).resources;
    assert.ok(resources.some((r) => r.uri === REVIEW_APP_URI && r.mimeType === REVIEW_APP_MIME));

    const readRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: REVIEW_APP_URI },
    });
    const contents = (readRes?.result as { contents: Array<{ uri: string; mimeType: string; text: string }> }).contents;
    assert.equal(contents.length, 1);
    assert.equal(contents[0]?.mimeType, REVIEW_APP_MIME);
    assert.match(contents[0]?.text ?? "", /<!DOCTYPE html>/);

    // Verify apply_edits stays silent (no auto-popup _meta), while open_review owns UI entrypoints
    const toolsRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/list",
    });
    const tools = (toolsRes?.result as { tools: Array<{ name: string; _meta?: Record<string, unknown> }> }).tools;
    const applyTool = tools.find((t) => t.name === "apply_edits");
    assert.equal(applyTool?._meta, undefined, "apply_edits must not auto-open side pane");
    const openReviewTool = tools.find((t) => t.name === "open_review");
    assert.ok(openReviewTool?._meta?.ui);
    const listWsTool = tools.find((t) => t.name === "review_list_workspaces");
    assert.deepEqual(listWsTool?._meta, { ui: { visibility: ["app"] } });

    // Empty {} launch on open_review (host "+" menu / global sidebar) succeeds cleanly
    const launchRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "open_review", arguments: {} },
    });
    const launchPayload = launchRes?.result as { isError: boolean; structuredContent?: Record<string, unknown> };
    assert.equal(launchPayload.isError, false);
    assert.ok(launchPayload.structuredContent);
    assert.ok(launchPayload.structuredContent.workspaceId);
    assert.ok(launchPayload.structuredContent.conversationId, "open_review must expose latest conversationId");

    // Store root must ignore PLUGIN_DATA so MCP server, hooks, and Sidecar share one directory
    const customCacheDir = path.join(os.tmpdir(), "agy-fast-unified-cache-test");
    const resolvedWithPluginData = resolveReviewStoreRoot({
      PLUGIN_DATA: path.join(os.tmpdir(), "should-be-ignored-plugin-data"),
      AGY_FAST_CACHE_DIR: customCacheDir,
    });
    assert.equal(resolvedWithPluginData, path.join(path.resolve(customCacheDir), "review-store"));

    // App-only tool call works end-to-end
    const wsCall = await server.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "review_list_workspaces", arguments: {} },
    });
    const wsPayload = wsCall?.result as {
      isError: boolean;
      structuredContent?: { workspaces: unknown[] };
    };
    assert.equal(wsPayload.isError, false);
    assert.ok(Array.isArray(wsPayload.structuredContent?.workspaces));
  });

  it("groups multi-batch edits by conversation, merges diffs per conversation, and binds authoritatively via review-hook", async () =>
  {
    const convWs = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-conv-ws-"));
    const convStore = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-conv-store-"));
    const convEnv: NodeJS.ProcessEnv = { ...process.env, AGY_FAST_REVIEW_DIR: convStore };

    try
    {
      await fs.writeFile(
        path.join(convWs, "service.ts"),
        "export const V = 1;\nexport const TAG = 'init';\n",
        "utf8",
      );

      // Conversation A starts (SessionStart context) and applies 2 separate batches.
      await recordActiveConversationContext({
        conversationId: "conv-aaa-1111",
        lastUserInput: "把 service 版本升级到 3 并新增 helper",
        cwd: convWs,
        env: convEnv,
      });

      const r1 = await runApplyEdits(
        {
          cwd: convWs,
          edits: [
            { path: "service.ts", hunks: [{ target: "export const V = 1;", replacement: "export const V = 2;" }] },
            { path: "helper.ts", create: "export const helper = () => 42;\n" },
          ],
        },
        { env: convEnv, toolSummary: "Bump V to 2 and add helper" },
      );
      assert.equal(r1.isError, false);
      const workspaceId = String(r1.structuredContent?.workspaceId);

      const r2 = await runApplyEdits(
        {
          cwd: convWs,
          edits: [
            { path: "service.ts", hunks: [{ target: "export const V = 2;", replacement: "export const V = 3;" }] },
          ],
        },
        { env: convEnv, toolSummary: "Bump V to 3" },
      );
      assert.equal(r2.isError, false);

      // Conversation B edits service.ts without updating SessionStart first, then PostToolUse hook binds it.
      const r3 = await runApplyEdits(
        {
          cwd: convWs,
          edits: [
            { path: "service.ts", hunks: [{ target: "export const TAG = 'init';", replacement: "export const TAG = 'prod';" }] },
          ],
        },
        { env: convEnv, toolSummary: "Switch TAG to prod" },
      );
      assert.equal(r3.isError, false);

      const hookScript = path.resolve(process.cwd(), "dist", "review-hook.mjs");
      const hookPayload = JSON.stringify({
        conversationId: "conv-bbb-2222",
        lastUserInput: "切换 TAG 到 prod 环境",
        cwd: convWs,
        toolCall: {
          id: "toolu_conv_b_1",
          name: "mcp_agy-fast_fast_apply_edits",
          args: {
            cwd: convWs,
            edits: [{ path: "service.ts" }],
          },
        },
      });
      const hookRun = spawnSync(process.execPath, [hookScript], {
        input: hookPayload,
        encoding: "utf8",
        env: convEnv,
      });
      assert.equal(hookRun.status, 0, hookRun.stderr);
      assert.equal(hookRun.stdout.trim(), "{}");

      // Replaying the same hookCallId must be idempotent and never steal Conv A's prior batch.
      await bindLatestBatchToConversation({
        workspacePath: convWs,
        conversationId: "conv-bbb-2222",
        lastUserInput: "切换 TAG 到 prod 环境",
        targetPaths: ["service.ts"],
        hookCallId: "toolu_conv_b_1",
        env: convEnv,
      });

      const stateView = await getWorkspaceStateView(workspaceId, convEnv);
      assert.ok(stateView);
      assert.equal(stateView.conversations.length, 2);

      const convB = stateView.conversations.find((c) => c.conversationId === "conv-bbb-2222");
      const convA = stateView.conversations.find((c) => c.conversationId === "conv-aaa-1111");
      assert.ok(convA && convB);
      assert.equal(convA.batchCount, 2);
      assert.equal(convA.fileCount, 2);
      assert.match(convA.title, /把 service 版本升级到 3/);
      assert.equal(convB.batchCount, 1);
      assert.equal(convB.fileCount, 1);
      assert.match(convB.title, /切换 TAG 到 prod/);

      // The URL was emitted before PostToolUse corrected the session assignment.
      const link = new URL(String(r3.structuredContent?.reviewUrl));
      const linked = await findReviewContext(convA.conversationId, link.searchParams.get("batchId")!, convEnv);
      assert.equal(linked?.workspaceId, workspaceId);
      assert.equal(linked?.conversationId, convB.conversationId);
      assert.equal(linked?.turnId, convB.turns[0]!.turnId);

      // Conversation A merged diff for service.ts must show V: 1 -> 3 (merged 2 batches), NOT TAG change from Conv B!
      const convADiff = await getFileDiff({
        workspaceId,
        relPath: "service.ts",
        mode: "conversation",
        conversationId: "conv-aaa-1111",
        env: convEnv,
      });
      assert.ok(convADiff);
      assert.equal(convADiff.isLiveLatest, false);
      assert.ok(convADiff.hunks[0]!.lines.some((l) => l.type === "del" && l.content.includes("V = 1")));
      assert.ok(convADiff.hunks[0]!.lines.some((l) => l.type === "add" && l.content.includes("V = 3")));
      assert.ok(!convADiff.hunks[0]!.lines.some((l) => l.type === "add" && l.content.includes("prod")));

      // Conversation B diff for service.ts must show ONLY TAG: init -> prod and be live-latest (hunk revertable)!
      const convBDiff = await getFileDiff({
        workspaceId,
        relPath: "service.ts",
        mode: "conversation",
        conversationId: "conv-bbb-2222",
        env: convEnv,
      });
      assert.ok(convBDiff);
      assert.equal(convBDiff.isLiveLatest, true);
      assert.ok(convBDiff.hunks[0]!.lines.some((l) => l.type === "del" && l.content.includes("init")));
      assert.ok(convBDiff.hunks[0]!.lines.some((l) => l.type === "add" && l.content.includes("prod")));
      assert.ok(!convBDiff.hunks[0]!.lines.some((l) => l.type === "add" && l.content.includes("V = 3")));
    }
    finally
    {
      await fs.rm(convWs, { recursive: true, force: true });
      await fs.rm(convStore, { recursive: true, force: true });
    }
  });

  it("matches native snapshots to their post events alongside apply_edits", async () =>
  {
    const mixWs = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-mix-ws-"));
    const mixStore = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-mix-store-"));
    const mixEnv: NodeJS.ProcessEnv = { ...process.env, AGY_FAST_REVIEW_DIR: mixStore };
    const hookScript = path.resolve(process.cwd(), "dist", "review-hook.mjs");
    const convId = "conv-mix-9999";

    try
    {
      const sharedPath = path.join(mixWs, "shared.ts");
      const nativeOnlyPath = path.join(mixWs, "native-only.ts");
      const untrackedEditPath = path.join(mixWs, "untracked-edit.ts");
      await fs.writeFile(sharedPath, "export const A = 1;\nexport const B = 1;\n", "utf8");
      await fs.writeFile(untrackedEditPath, "export const FLAG = false;\n", "utf8");

      await recordActiveConversationContext({
        conversationId: convId,
        lastUserInput: "混合使用 apply_edits 和原生 edit_file 修改文件",
        cwd: mixWs,
        env: mixEnv,
      });

      // 1) apply_edits modifies shared.ts (A: 1 -> 2)
      const r1 = await runApplyEdits(
        {
          cwd: mixWs,
          edits: [{ path: "shared.ts", hunks: [{ target: "export const A = 1;", replacement: "export const A = 2;" }] }],
        },
        { env: mixEnv, toolSummary: "Bump A via apply_edits" },
      );
      assert.equal(r1.isError, false);
      const workspaceId = String(r1.structuredContent?.workspaceId);

      const pre = (id: string, name: string, target: string) =>
      {
        const result = spawnSync(process.execPath, [hookScript], {
          input: JSON.stringify({
            hookEventName: "PreToolUse", conversationId: convId, cwd: mixWs,
            toolCall: { id, name, args: { Path: target } },
          }),
          encoding: "utf8", env: mixEnv,
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout.trim(), "{}");
      };
      pre("native_edit_1", "edit_file", sharedPath);
      await fs.writeFile(sharedPath, "export const A = 2;\nexport const B = 2;\n", "utf8");
      const post1 = spawnSync(process.execPath, [hookScript], {
        input: JSON.stringify({
          hookEventName: "PostToolUse",
          conversationId: convId,
          lastUserInput: "混合使用 apply_edits 和原生 edit_file 修改文件",
          cwd: mixWs,
          workspacePaths: [mixWs],
          toolCall: {
            id: "native_edit_1",
            name: "edit_file",
            args: {
              Path: sharedPath,
              Target: "export const B = 1;",
              Replacement: "export const B = 2;",
            },
          },
        }),
        encoding: "utf8",
        env: mixEnv,
      });
      assert.equal(post1.status, 0, post1.stderr);
      assert.equal(post1.stdout.trim(), "{}");

      pre("native_write_2", "write_file", nativeOnlyPath);
      await fs.writeFile(nativeOnlyPath, "export const NATIVE = true;\n", "utf8");
      const post2 = spawnSync(process.execPath, [hookScript], {
        input: JSON.stringify({
          hookEventName: "PostToolUse",
          conversationId: convId,
          lastUserInput: "混合使用 apply_edits 和原生 edit_file 修改文件",
          cwd: mixWs,
          workspacePaths: [mixWs],
          toolCall: {
            id: "native_write_2",
            name: "write_file",
            args: { Path: nativeOnlyPath, Content: "export const NATIVE = true;\n" },
          },
        }),
        encoding: "utf8",
        env: mixEnv,
      });
      assert.equal(post2.status, 0, post2.stderr);
      assert.equal(post2.stdout.trim(), "{}");

      pre("native_edit_3", "edit_file", untrackedEditPath);
      await fs.writeFile(untrackedEditPath, "export const FLAG = true;\n", "utf8");
      const post3 = spawnSync(process.execPath, [hookScript], {
        input: JSON.stringify({
          hookEventName: "PostToolUse",
          conversationId: convId,
          lastUserInput: "混合使用 apply_edits 和原生 edit_file 修改文件",
          cwd: mixWs,
          workspacePaths: [mixWs],
          toolCall: {
            id: "native_edit_3",
            name: "edit_file",
            args: {
              Path: untrackedEditPath,
              Target: "export const FLAG = false;",
              Replacement: "export const FLAG = true;",
            },
          },
        }),
        encoding: "utf8",
        env: mixEnv,
      });
      assert.equal(post3.status, 0, post3.stderr);
      assert.equal(post3.stdout.trim(), "{}");

      // Verify unified conversation state: shared.ts is mixed (not externallyModified!), native files tracked cleanly.
      const view = await getWorkspaceStateView(workspaceId, mixEnv);
      assert.ok(view);
      const conv = view.conversations.find((c) => c.conversationId === convId);
      assert.ok(conv);
      assert.equal(conv.fileCount, 3);
      const sharedEntry = conv.files.find((f) => f.relPath === "shared.ts");
      const nativeEntry = conv.files.find((f) => f.relPath === "native-only.ts");
      const untrackedEntry = conv.files.find((f) => f.relPath === "untracked-edit.ts");
      assert.ok(sharedEntry && nativeEntry && untrackedEntry);
      assert.equal(sharedEntry.source, "mixed");
      assert.equal(sharedEntry.externallyModified, false);
      assert.equal(nativeEntry.source, "native");
      assert.equal(nativeEntry.created, true);
      assert.equal(untrackedEntry.source, "native");
      assert.equal(untrackedEntry.created, false);

      // Verify captured baseline diff on untracked-edit.ts shows FLAG: false -> true
      const untrackedDiff = await getFileDiff({
        workspaceId,
        relPath: "untracked-edit.ts",
        mode: "conversation",
        conversationId: convId,
        env: mixEnv,
      });
      assert.ok(untrackedDiff);
      assert.ok(untrackedDiff.hunks[0]!.lines.some((l) => l.type === "del" && l.content.includes("FLAG = false")));
      assert.ok(untrackedDiff.hunks[0]!.lines.some((l) => l.type === "add" && l.content.includes("FLAG = true")));

      // Intermediate model invocations are ignored safely.
      const ignored = spawnSync(process.execPath, [hookScript], {
        input: JSON.stringify({
          hookEventName: "PostInvocation",
          conversationId: convId,
          cwd: mixWs,
        }),
        encoding: "utf8",
        env: mixEnv,
      });
      assert.equal(ignored.status, 0, ignored.stderr);
      assert.equal(ignored.stdout.trim(), "{}");
    }
    finally
    {
      await fs.rm(mixWs, { recursive: true, force: true });
      await fs.rm(mixStore, { recursive: true, force: true });
    }
  });

  it("splits only completed turns and keeps the previous turn intact on file and hunk revert", async () =>
  {
    const cwd = path.join(tmpWorkspace, "turns");
    await fs.mkdir(cwd);
    const env = { ...testEnv, AGY_FAST_REVIEW_DIR: path.join(tmpStoreDir, "turns") };
    const conversationId = "same-session";
    const workspaceId = computeWorkspaceId(cwd);
    const transcriptPath = path.join(cwd, "transcript.jsonl");
    const handlers = JSON.parse(await fs.readFile("hooks.json", "utf8"))["agy-fast-review-bind"];
    const post = handlers.PostToolUse[0].hooks[0].command;
    const pre = handlers.PreToolUse[0].hooks[0].command;
    assert.doesNotMatch(handlers.PreToolUse[0].matcher, /apply_edits/);
    const finish = handlers.Stop[0].command;
    assert.match(finish, /^node -e ".*review-hook\.mjs.*"$/);
    const hook = (event: Record<string, unknown>) =>
    {
      const command = event.hookEventName === "Stop" ? finish : event.hookEventName === "PreToolUse" ? pre : post;
      const result = spawnSync(process.execPath, ["-e", command.slice('node -e "'.length, -1)], {
        input: JSON.stringify({ cwd, conversationId, transcriptPath, ...event }),
        encoding: "utf8",
        env: { ...env, PLUGIN_ROOT: process.cwd() },
      });
      assert.equal(result.status, 0, result.stderr);
      if (!event.result) assert.equal(result.stdout.trim(), "{}");
      return JSON.parse(result.stdout) as { overwriteResult?: string };
    };
    const stop = async (content: string) =>
    {
      await fs.writeFile(transcriptPath, JSON.stringify({ type: "PLANNER_RESPONSE", status: "DONE", content }));
      hook({ hookEventName: "Stop", fullyIdle: true, terminationReason: "NO_TOOL_CALL" });
    };
    const prompt = "再改一次";
    await recordActiveConversationContext({ cwd, conversationId, lastUserInput: prompt, env });
    const first = await runApplyEdits({
      cwd, edits: [
        { path: "shared.ts", create: "version = 1\n" },
        { path: "only-first.ts", create: "first\n" },
        { path: "other.ts", create: "other = 1\n" },
      ],
    }, { env });
    assert.equal(first.isError, false);
    hook({
      hookEventName: "PostToolUse", lastUserInput: prompt,
      toolCall: { id: "first", name: "mcp_agy-fast_fast_apply_edits", args: { cwd, edits: [{ path: "shared.ts" }] } },
    });
    hook({ hookEventName: "PostInvocation" });
    hook({ hookEventName: "Stop", fullyIdle: false });
    await fs.writeFile(transcriptPath, JSON.stringify({ type: "PLANNER_RESPONSE", tool_calls: [{ name: "ask_question" }] }));
    hook({ hookEventName: "Stop", fullyIdle: true });
    await stop("版本要改到 2 吗？");

    const shared = path.join(cwd, "shared.ts");
    hook({ hookEventName: "PreToolUse", toolCall: { id: "answer", name: "edit_file", args: { Path: shared } } });
    await fs.writeFile(shared, "version = 2\n");
    const native = hook({
      hookEventName: "PostToolUse", lastUserInput: "对，继续",
      result: "edited shared.ts",
      toolCall: { id: "answer", name: "edit_file", args: { Path: shared } },
    });
    await stop("已改完。");
    await stop("已改完。");

    // Repeated prompt, same files, new turn. The original creation is outside its baseline.
    const second = await runApplyEdits({
      cwd, edits: [
        { path: "shared.ts", hunks: [{ target: "version = 2", replacement: "version = 3" }] },
        { path: "other.ts", hunks: [{ target: "other = 1", replacement: "other = 2" }] },
      ],
    }, { env });
    assert.equal(second.isError, false);
    hook({
      hookEventName: "PostToolUse", lastUserInput: prompt,
      toolCall: { id: "next", name: "mcp_agy-fast_fast_apply_edits", args: { cwd, edits: [{ path: "shared.ts" }] } },
    });
    await fs.writeFile(path.join(cwd, "only-first.ts"), "outside the plugin\n");
    const view = await getWorkspaceStateView(workspaceId, env);
    assert.equal(view?.conversations.length, 1);
    const turns = view!.conversations[0]!.turns;
    assert.deepEqual(turns.map((t) => [t.title, t.batchCount, t.fileCount]), [[prompt, 1, 2], [prompt, 2, 3]]);
    assert.equal(turns[0]!.turnId, second.structuredContent?.batchId);
    assert.equal(turns[1]!.turnId, first.structuredContent?.batchId);
    assert.equal(turns[1]!.files.find((f) => f.relPath === "shared.ts")?.source, "mixed");
    const nativeBatchId = turns[1]!.batchIds[1]!;
    assert.equal(native.overwriteResult,
      `edited shared.ts\nReview URL: sidecar://agy-fast/review/?auto_open=false&batchId=${nativeBatchId}`);
    // The last batch of the reply must open the entire first turn, including pre-question edits.
    const linked = await findReviewContext("", nativeBatchId, env);
    assert.equal(linked?.workspaceId, workspaceId);
    assert.equal(linked?.conversationId, conversationId);
    assert.equal(linked?.turnId, turns[1]!.turnId);
    assert.equal(await findReviewContext(conversationId, "missing-batch", env), null);
    assert.equal((await findReviewContext(conversationId, "", env))?.workspaceId, workspaceId);
    const summary = await consumeUnreportedConversationSummary({ cwd, conversationId, env });
    assert.equal(summary?.newBatchCount, 1);
    assert.deepEqual(summary?.files.map((f) => f.relPath).sort(), ["other.ts", "shared.ts"]);
    const args = { workspaceId, relPath: "shared.ts", conversationId, mode: "conversation" as const, env };
    const old = { ...args, turnId: turns[1]!.turnId };
    const current = { ...args, turnId: turns[0]!.turnId };
    const oldDiff = await getFileDiff(old);
    const server = createAgyFastServer({ env });
    const response = await server.handleMessage({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: {
        name: "review_get_diff",
        arguments: { workspaceId, relPath: old.relPath, mode: old.mode, conversationId, turnId: old.turnId },
      },
    });
    const payload = response?.result as { structuredContent: { diff: unknown } };
    assert.deepEqual(payload.structuredContent.diff, oldDiff);
    assert.deepEqual(oldDiff?.hunks[0]?.lines.map((l) => l.content), ["version = 2"]);
    assert.equal(oldDiff?.isLiveLatest, false);
    const oldOnly = await getFileDiff({ ...old, relPath: "only-first.ts" });
    assert.deepEqual(oldOnly?.hunks[0]?.lines.map((l) => l.content), ["first"]);
    assert.ok(turns[1]!.files.every((f) => !f.isLiveLatest));
    assert.equal((await revertTrackedFile({ ...old, expectedVersion: oldDiff?.version })).ok, false);
    assert.equal((await revertTrackedHunk({ ...old, hunkIndex: 0 })).ok, false);
    assert.equal((await setFileReviewed({ ...old, reviewed: true })).ok, false);
    assert.equal((await acceptTrackedFiles({ ...old, relPaths: [old.relPath], versions: { [old.relPath]: oldDiff!.version } })).acceptedCount, 0);
    assert.equal(await getFileDiff({ ...current, relPath: "only-first.ts" }), null);
    const diff = await getFileDiff(current);
    assert.equal(diff?.created, false);
    assert.deepEqual(diff?.hunks[0]?.lines.map((l) => l.content), ["version = 2", "version = 3"]);
    assert.equal((await revertTrackedFile({ ...current, expectedVersion: diff!.version })).ok, true);
    assert.equal(await fs.readFile(shared, "utf8"), "version = 2\n");
    assert.equal((await getFileDiff(current))?.status, "reverted");
    const other = (await getFileDiff({ ...current, relPath: "other.ts" }))!;
    assert.equal((await revertTrackedHunk({
      ...current, relPath: "other.ts", hunkIndex: 0, expectedHeader: other.hunks[0]!.header, expectedVersion: other.version,
    })).ok, true);
    assert.equal(await fs.readFile(path.join(cwd, "other.ts"), "utf8"), "other = 1\n");
    const cumulative = await getFileDiff({ workspaceId, relPath: "shared.ts", env });
    assert.equal(cumulative?.status, "pending");
    assert.equal(cumulative?.externallyModified, false);
    assert.equal(cumulative?.addedLines, 1);
  });

  it("reconstructs legacy turns from completed responses without changing stored batches", async () =>
  {
    const cwd = path.join(tmpWorkspace, "legacy");
    const home = path.join(tmpStoreDir, "legacy");
    const env = { ...testEnv, AGY_FAST_REVIEW_DIR: home, GEMINI_HOME: home };
    const conversationId = "legacy-session";
    const workspaceId = computeWorkspaceId(cwd);
    await fs.mkdir(cwd);
    const logs = path.join(home, "antigravity", "brain", conversationId, ".system_generated", "logs");
    await fs.mkdir(logs, { recursive: true });
    const entries = [
      { type: "USER_INPUT", content: "<USER_REQUEST>first</USER_REQUEST>" },
      { type: "PLANNER_RESPONSE", tool_calls: [{ name: "ask_question" }] },
      { type: "USER_INPUT", content: "yes" },
      { type: "PLANNER_RESPONSE", content: "more details?" },
      { type: "USER_INPUT", content: "these details" },
      { type: "PLANNER_RESPONSE", content: "finished" },
      { type: "USER_INPUT", content: "<USER_REQUEST>second</USER_REQUEST>" },
    ];
    await fs.writeFile(path.join(logs, "transcript.jsonl"), entries.map((e, i) => JSON.stringify({
      ...e, status: "DONE", created_at: new Date(i * 1000).toISOString(),
    })).join("\n"));
    await recordActiveConversationContext({ conversationId, cwd, env });
    for (const n of [1, 2, 3, 4])
    {
      const res = await runApplyEdits({ cwd, edits: [{ path: "sample", create: String(n), overwrite: true }] }, { env });
      assert.equal(res.isError, false);
    }
    const statePath = path.join(home, "workspaces", workspaceId, "state.json");
    const state = JSON.parse(await fs.readFile(statePath, "utf8"));
    for (const [i, b] of state.batches.entries())
    {
      delete b.turnId;
      b.timestamp = i * 2000 + 500;
      b.userPrompt = "stale";
    }
    const legacy = JSON.stringify(state);
    await fs.writeFile(statePath, legacy);
    const view = await getWorkspaceStateView(workspaceId, env);
    const turns = view!.conversations[0]!.turns;
    assert.deepEqual(turns.map((t) => [t.title, t.batchCount]), [["second", 1], ["first", 3]]);
    const diff = await getFileDiff({
      workspaceId, relPath: "sample", mode: "conversation", conversationId, turnId: turns[1]!.turnId, env,
    });
    assert.deepEqual(diff?.hunks[0]?.lines.map((l) => l.content), ["3"]);
    const noLog = await getWorkspaceStateView(workspaceId, { ...env, GEMINI_HOME: cwd });
    assert.equal(noLog?.conversations[0]?.turns.length, 1);
    assert.equal(await fs.readFile(statePath, "utf8"), legacy);
  });

  it("computes resizable split pane bounds, snap-collapse/expand, and resilient localStorage prefs", async () =>
  {
    // Standard wide container (1200px): 65% ratio bound = 780px
    assert.equal(getMaxFilePaneWidth(1200), 780);
    assert.equal(clampFilePaneWidth(360, 1200), 360);
    assert.equal(clampFilePaneWidth(100, 1200), MIN_FILE_PANE_WIDTH);
    assert.equal(clampFilePaneWidth(999, 1200), 780);

    // Narrow sidecar container (420px): protect MIN_DIFF_PANE_WIDTH + RESIZER_WIDTH
    const narrowMax = getMaxFilePaneWidth(420);
    assert.equal(narrowMax, 420 - MIN_DIFF_PANE_WIDTH - RESIZER_WIDTH);
    assert.equal(clampFilePaneWidth(360, 420), narrowMax);
    // Widening back restores the preferred 360px without losing user preference
    assert.equal(clampFilePaneWidth(360, 900), 360);

    // Snap-to-collapse when dragging below threshold from expanded state
    const snappedCollapse = resolveDragLayout(COLLAPSE_SNAP_THRESHOLD - 10, 900, false);
    assert.equal(snappedCollapse.collapsed, true);
    assert.equal(snappedCollapse.width, null);
    assert.equal(snappedCollapse.snapPreview, "collapse");

    // Dragging inside normal range updates clamped width
    const normalDrag = resolveDragLayout(312.6, 900, false);
    assert.equal(normalDrag.collapsed, false);
    assert.equal(normalDrag.width, 313);
    assert.equal(normalDrag.snapPreview, null);

    // Dragging out from collapsed state stays collapsed below threshold and expands at/above threshold
    const stillCollapsed = resolveDragLayout(COLLAPSE_SNAP_THRESHOLD - 1, 900, true);
    assert.equal(stillCollapsed.collapsed, true);
    assert.equal(stillCollapsed.width, null);

    const draggedOpen = resolveDragLayout(COLLAPSE_SNAP_THRESHOLD + 5, 900, true);
    assert.equal(draggedOpen.collapsed, false);
    assert.equal(draggedOpen.width, MIN_FILE_PANE_WIDTH);
    assert.equal(draggedOpen.snapPreview, "expand");

    // Storage round-trip and sandbox/corruption fallbacks
    const mem = new Map<string, string>();
    const memStorage: StorageLike = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) =>
      {
        mem.set(k, v);
      },
    };
    saveLayoutPrefs({ filePaneWidth: 340, filePaneCollapsed: true }, memStorage);
    assert.deepEqual(loadLayoutPrefs(memStorage), {
      filePaneWidth: 340,
      filePaneCollapsed: true,
    });

    // Corrupted JSON and out-of-range values fall back safely
    mem.set(LAYOUT_STORAGE_KEY, "{not-valid-json");
    assert.deepEqual(loadLayoutPrefs(memStorage), {
      filePaneWidth: DEFAULT_FILE_PANE_WIDTH,
      filePaneCollapsed: false,
    });

    mem.set(LAYOUT_STORAGE_KEY, JSON.stringify({ filePaneWidth: 10, filePaneCollapsed: "yes" }));
    assert.deepEqual(loadLayoutPrefs(memStorage), {
      filePaneWidth: DEFAULT_FILE_PANE_WIDTH,
      filePaneCollapsed: false,
    });

    // Throwing storage (sandboxed iframe SecurityError) never throws
    const blockedStorage: StorageLike = {
      getItem: () =>
      {
        throw new Error("SecurityError");
      },
      setItem: () =>
      {
        throw new Error("SecurityError");
      },
    };
    assert.doesNotThrow(() => saveLayoutPrefs({ filePaneWidth: 300, filePaneCollapsed: false }, blockedStorage));
    assert.deepEqual(loadLayoutPrefs(blockedStorage), {
      filePaneWidth: DEFAULT_FILE_PANE_WIDTH,
      filePaneCollapsed: false,
    });

    // Verify bundled HTML outputs include resizable split layout and omit the old 820px stack breakpoint
    const mcpHtml = await fs.readFile(path.resolve(process.cwd(), "dist", "review-app.html"), "utf8");
    const sidecarHtml = await fs.readFile(
      path.resolve(process.cwd(), "sidecars", "review", "review-sidecar.html"),
      "utf8",
    );
    for (const html of [mcpHtml, sidecarHtml])
    {
      assert.match(html, /\.pane-resizer/);
      assert.match(html, /--file-pane-width/);
      assert.match(html, /\.diff-table-split/);
      assert.doesNotMatch(html, /@media\s*\(min-width:\s*820px\)/);
    }
  });

  it("anchors subdirectory apply_edits and native edits to the session's primary project root", async () =>
  {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-anchor-proj-"));
    const subA = path.join(projectRoot, "Plugins", "PluginA", "Source");
    const subB = path.join(projectRoot, "Plugins", "PluginA", "Source", "Private");
    const subC = path.join(projectRoot, "Source", "Game");
    const anchorStore = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-anchor-store-"));
    const anchorEnv: NodeJS.ProcessEnv = { ...process.env, AGY_FAST_REVIEW_DIR: anchorStore };
    const convId = "conv-anchor-root";

    try
    {
      await fs.mkdir(subB, { recursive: true });
      await fs.mkdir(subC, { recursive: true });
      const fileA = path.join(subA, "a.cpp");
      const fileB = path.join(subB, "b.cpp");
      const fileC = path.join(subC, "c.cpp");
      await fs.writeFile(fileA, "int a = 1;\n", "utf8");
      await fs.writeFile(fileB, "int b = 1;\n", "utf8");
      await fs.writeFile(fileC, "int c = 1;\n", "utf8");

      await recordActiveConversationContext({
        conversationId: convId,
        lastUserInput: "统一修改子目录代码",
        cwd: projectRoot,
        primaryWorkspace: projectRoot,
        workspacePaths: [projectRoot],
        env: anchorEnv,
      });

      // Edit 1 using subA as cwd
      const r1 = await runApplyEdits(
        { cwd: subA, edits: [{ path: "a.cpp", hunks: [{ target: "int a = 1;", replacement: "int a = 2;\nint a2 = 3;" }] }] },
        { env: anchorEnv },
      );
      assert.equal(r1.isError, false);
      const changed1 = (r1.structuredContent?.changedFiles as Array<{ relPath: string; addedLines?: number; deletedLines?: number }>)[0]!;
      assert.equal(changed1.relPath, "Plugins/PluginA/Source/a.cpp");
      assert.equal(changed1.addedLines, 2);
      assert.equal(changed1.deletedLines, 1);

      // Edit 2 using subB as cwd
      const r2 = await runApplyEdits(
        { cwd: subB, edits: [{ path: "b.cpp", hunks: [{ target: "int b = 1;", replacement: "int b = 2;" }] }] },
        { env: anchorEnv },
      );
      assert.equal(r2.isError, false);

      // Edit 3 via PostToolUse native edit_file while reporting subC in cwd
      await fs.writeFile(fileC, "int c = 2;\n", "utf8");
      const hookScript = path.resolve(process.cwd(), "dist", "review-hook.mjs");
      const hookRun = spawnSync(process.execPath, [hookScript], {
        input: JSON.stringify({
          hookEventName: "PostToolUse",
          conversationId: convId,
          lastUserInput: "统一修改子目录代码",
          cwd: subC,
          workspacePaths: [projectRoot],
          toolCall: {
            id: "native_sub_c",
            name: "edit_file",
            args: { Path: fileC, Target: "int c = 1;", Replacement: "int c = 2;" },
          },
        }),
        encoding: "utf8",
        env: anchorEnv,
      });
      assert.equal(hookRun.status, 0, hookRun.stderr);

      // All 3 edits must land inside the single primary projectRoot workspace/session/turn.
      const workspaces = await listTrackedWorkspaces(anchorEnv);
      assert.equal(workspaces.length, 1);
      const rootWsId = computeWorkspaceId(projectRoot);
      assert.equal(workspaces[0]!.workspaceId, rootWsId);
      const view = await getWorkspaceStateView(rootWsId, anchorEnv);
      assert.equal(view?.conversations.length, 1);
      assert.equal(view?.conversations[0]?.turns.length, 1);
      const turn = view!.conversations[0]!.turns[0]!;
      assert.deepEqual(
        turn.files.map((f) => f.relPath).sort(),
        ["Plugins/PluginA/Source/Private/b.cpp", "Plugins/PluginA/Source/a.cpp", "Source/Game/c.cpp"],
      );
      assert.ok(turn.files.every((f) => !f.external));

      const linked = await findReviewContext(convId, String(r1.structuredContent?.batchId), anchorEnv);
      assert.equal(linked?.workspaceId, rootWsId);
      assert.equal(linked?.turnId, turn.turnId);
    }
    finally
    {
      await fs.rm(projectRoot, { recursive: true, force: true });
      await fs.rm(anchorStore, { recursive: true, force: true });
    }
  });

  it("tracks and supports full review/revert operations on external files within the same session", async () =>
  {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-ext-proj-"));
    const externalDir = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-ext-engine-"));
    const extStore = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-ext-store-"));
    const extEnv: NodeJS.ProcessEnv = { ...process.env, AGY_FAST_REVIEW_DIR: extStore };
    const convId = "conv-external-files";

    try
    {
      const extFastFile = path.join(externalDir, "EngineFast.cpp");
      const extNativeFile = path.join(externalDir, "EngineNative.cpp");
      await fs.writeFile(extFastFile, "line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\n", "utf8");
      await fs.writeFile(extNativeFile, "int flag = 0;\n", "utf8");

      await recordActiveConversationContext({
        conversationId: convId,
        lastUserInput: "修改项目和外部引擎源码",
        cwd: projectRoot,
        primaryWorkspace: projectRoot,
        workspacePaths: [projectRoot],
        env: extEnv,
      });

      const r1 = await runApplyEdits(
        {
          cwd: externalDir,
          edits: [
            {
              path: "EngineFast.cpp",
              hunks: [
                { target: "line1", replacement: "line1_mod" },
                { target: "line8", replacement: "line8_mod" },
              ],
            },
          ],
        },
        { env: extEnv },
      );
      assert.equal(r1.isError, false);
      const rootWsId = computeWorkspaceId(projectRoot);
      assert.equal(r1.structuredContent?.workspaceId, rootWsId);

      // Native edit on another external file in the same session.
      await stageNativeEditSnapshot({ toolCallId: "native_ext_1", filePaths: [extNativeFile], env: extEnv });
      await fs.writeFile(extNativeFile, "int flag = 1;\n", "utf8");
      const hookScript = path.resolve(process.cwd(), "dist", "review-hook.mjs");
      const hookRun = spawnSync(process.execPath, [hookScript], {
        input: JSON.stringify({
          hookEventName: "PostToolUse",
          conversationId: convId,
          lastUserInput: "修改项目和外部引擎源码",
          cwd: projectRoot,
          workspacePaths: [projectRoot],
          toolCall: {
            id: "native_ext_1",
            name: "edit_file",
            args: { Path: extNativeFile, Target: "int flag = 0;", Replacement: "int flag = 1;" },
          },
        }),
        encoding: "utf8",
        env: extEnv,
      });
      assert.equal(hookRun.status, 0, hookRun.stderr);

      const view = await getWorkspaceStateView(rootWsId, extEnv);
      assert.ok(view);
      const turn = view.conversations[0]!.turns[0]!;
      assert.equal(turn.fileCount, 2);
      const fastEntry = turn.files.find((f) => f.absPath.toLowerCase() === extFastFile.toLowerCase());
      const nativeEntry = turn.files.find((f) => f.absPath.toLowerCase() === extNativeFile.toLowerCase());
      assert.ok(fastEntry && nativeEntry);
      assert.equal(fastEntry.external, true);
      assert.equal(nativeEntry.external, true);
      assert.ok(path.isAbsolute(fastEntry.relPath));

      const extDiff = await getFileDiff({
        workspaceId: rootWsId,
        relPath: fastEntry.relPath,
        mode: "conversation",
        conversationId: convId,
        turnId: turn.turnId,
        contextLines: 1,
        env: extEnv,
      });
      assert.ok(extDiff);
      assert.equal(extDiff.external, true);
      assert.equal(extDiff.hunks.length, 2);

      // Hunk revert on external file
      const hunkRev = await revertTrackedHunk({
        workspaceId: rootWsId,
        relPath: fastEntry.relPath,
        hunkIndex: 1,
        expectedHeader: extDiff.hunks[1]!.header,
        expectedVersion: extDiff.version,
        conversationId: convId,
        turnId: turn.turnId,
        contextLines: 1,
        env: extEnv,
      });
      assert.equal(hunkRev.ok, true);
      const afterHunk = await fs.readFile(extFastFile, "utf8");
      assert.ok(afterHunk.includes("line1_mod"));
      assert.ok(afterHunk.includes("line8\n"));

      // Comment + reviewed + conflict-protected full revert on external native file
      const cmt = await upsertReviewComment({
        workspaceId: rootWsId,
        relPath: nativeEntry.relPath,
        side: "new",
        line: 1,
        body: "Check engine flag",
        env: extEnv,
      });
      assert.equal(cmt.ok, true);
      const revMark = await setFileReviewed({
        workspaceId: rootWsId,
        relPath: fastEntry.relPath,
        reviewed: true,
        conversationId: convId,
        turnId: turn.turnId,
        env: extEnv,
      });
      assert.equal(revMark.reviewed, true);
      const extScope = { workspaceId: rootWsId, conversationId: convId, turnId: turn.turnId, env: extEnv };
      const accepted = await acceptTrackedFiles({
        versions: { [fastEntry.relPath]: (await getFileDiff({ ...extScope, relPath: fastEntry.relPath }))!.version },
        workspaceId: rootWsId,
        relPaths: [fastEntry.relPath],
        conversationId: convId,
        turnId: turn.turnId,
        env: extEnv,
      });
      assert.equal(accepted.acceptedCount, 1);

      const external = (await getFileDiff({ ...extScope, relPath: nativeEntry.relPath, mode: "conversation" }))!;
      await fs.writeFile(extNativeFile, "int flag = 999;\n", "utf8");
      const conflictRev = await revertTrackedFile({
        workspaceId: rootWsId,
        relPath: nativeEntry.relPath,
        expectedVersion: external.version,
        conversationId: convId,
        turnId: turn.turnId,
        env: extEnv,
      });
      assert.equal(conflictRev.conflict, true);

      assert.equal(await fs.readFile(extNativeFile, "utf8"), "int flag = 999;\n");
    }
    finally
    {
      await fs.rm(projectRoot, { recursive: true, force: true });
      await fs.rm(externalDir, { recursive: true, force: true });
      await fs.rm(extStore, { recursive: true, force: true });
    }
  });

  it("relocates a batch written under another workspace when PostToolUse binds its anchored session", async () =>
  {
    const projA = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-reloc-a-"));
    const projB = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-reloc-b-"));
    const extDir = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-reloc-ext-"));
    const relocStore = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-reloc-store-"));
    const relocEnv: NodeJS.ProcessEnv = { ...process.env, AGY_FAST_REVIEW_DIR: relocStore };

    try
    {
      const extFile = path.join(extDir, "shared-ext.ts");
      await fs.writeFile(extFile, "export const X = 1;\n", "utf8");

      await recordActiveConversationContext({
        conversationId: "conv-A",
        lastUserInput: "Session A",
        cwd: projA,
        primaryWorkspace: projA,
        workspacePaths: [projA],
        env: relocEnv,
      });
      await recordActiveConversationContext({
        conversationId: "conv-B",
        lastUserInput: "Session B",
        cwd: projB,
        primaryWorkspace: projB,
        workspacePaths: [projB],
        env: relocEnv,
      });

      // Because conv-B was most recent, apply_edits on extDir temporarily lands in projB.
      const res = await runApplyEdits(
        { cwd: extDir, edits: [{ path: "shared-ext.ts", hunks: [{ target: "export const X = 1;", replacement: "export const X = 2;" }] }] },
        { env: relocEnv },
      );
      assert.equal(res.isError, false);
      const batchId = String(res.structuredContent?.batchId);
      const projAId = computeWorkspaceId(projA);
      const projBId = computeWorkspaceId(projB);
      assert.equal(res.structuredContent?.workspaceId, projBId);

      // PostToolUse binds the batch authoritatively to conv-A, relocating batch + blobs to projA.
      const bound = await bindLatestBatchToConversation({
        workspacePath: projA,
        conversationId: "conv-A",
        lastUserInput: "Session A",
        targetPaths: [extFile],
        hookCallId: "reloc_hook_1",
        env: relocEnv,
      });
      assert.equal(bound.ok, true);
      assert.equal(bound.batchId, batchId);

      const linked = await findReviewContext("conv-A", batchId, relocEnv);
      assert.equal(linked?.workspaceId, projAId);
      assert.equal(linked?.conversationId, "conv-A");

      const viewA = await getWorkspaceStateView(projAId, relocEnv);
      const viewB = await getWorkspaceStateView(projBId, relocEnv);
      assert.equal(viewA?.conversations[0]?.fileCount, 1);
      assert.equal(viewA?.conversations[0]?.files[0]?.external, true);
      assert.equal(viewB, null);
    }
    finally
    {
      await fs.rm(projA, { recursive: true, force: true });
      await fs.rm(projB, { recursive: true, force: true });
      await fs.rm(extDir, { recursive: true, force: true });
      await fs.rm(relocStore, { recursive: true, force: true });
    }
  });

  it("auto-consolidates legacy fragmented child-directory workspaces into their parent project", async () =>
  {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-mig-root-"));
    const child1 = path.join(rootDir, "Plugins", "NvCloth", "Source");
    const child2 = path.join(rootDir, "Plugins", "NvCloth", "Source", "Private");
    const migStore = await fs.mkdtemp(path.join(os.tmpdir(), "agy-fast-mig-store-"));
    const migEnv: NodeJS.ProcessEnv = { ...process.env, AGY_FAST_REVIEW_DIR: migStore };
    const convId = "conv-legacy-frag";

    try
    {
      await fs.mkdir(child2, { recursive: true });
      const rootFile = path.join(rootDir, "Game.uproject");
      const c1File = path.join(child1, "Build.cs");
      const c2File = path.join(child2, "Cloth.cpp");
      await fs.writeFile(rootFile, "{}\n", "utf8");
      await fs.writeFile(c1File, "public class B {}\n", "utf8");
      await fs.writeFile(c2File, "void Tick() {}\n", "utf8");

      const rootId = computeWorkspaceId(rootDir);
      const c1Id = computeWorkspaceId(child1);
      const c2Id = computeWorkspaceId(child2);

      const writeLegacyWs = async (wsId: string, wsPath: string, rel: string, abs: string, batchId: string, ts: number, blobHex: string, bodyText: string, commentId?: string) =>
      {
        const dir = path.join(migStore, "workspaces", wsId);
        await fs.mkdir(path.join(dir, "blobs"), { recursive: true });
        await fs.writeFile(path.join(dir, "blobs", `${blobHex}.bin`), bodyText, "utf8");
        const state = {
          version: 1,
          workspaceId: wsId,
          workspacePath: wsPath,
          updatedAt: ts,
          files: {
            [rel]: {
              relPath: rel,
              absPath: abs,
              status: "pending",
              reviewed: false,
              created: true,
              baselineExisted: false,
              baselineBlob: null,
              baselineMode: null,
              lastAfterBlob: blobHex,
              firstTouchedAt: ts,
              lastTouchedAt: ts,
              editCount: 1,
              batchIds: [batchId],
            },
          },
          batches: [
            {
              batchId,
              turnId: batchId,
              turnEnded: false,
              timestamp: ts,
              summary: `Edit ${rel}`,
              source: "fast",
              conversationId: convId,
              conversationTitle: "重构布料系统",
              conversationBound: true,
              files: [
                {
                  relPath: rel,
                  absPath: abs,
                  created: true,
                  beforeExisted: false,
                  beforeBlob: null,
                  afterBlob: blobHex,
                  hunkCount: 1,
                  lineDelta: 1,
                },
              ],
            },
          ],
          comments: commentId
            ? [{ id: commentId, relPath: rel, side: "new", line: 1, endLine: 1, snippet: bodyText.trim(), body: "Legacy comment", createdAt: ts, updatedAt: ts }]
            : [],
        };
        await fs.writeFile(path.join(dir, "state.json"), JSON.stringify(state, null, 2), "utf8");
      };

      const now = Date.now();
      await writeLegacyWs(rootId, rootDir, "Game.uproject", rootFile, "b_root_1", now - 3000, "aaaaaaaaaaaaaaaa", "{}\n");
      await writeLegacyWs(c1Id, child1, "Build.cs", c1File, "b_c1_2", now - 2000, "bbbbbbbbbbbbbbbb", "public class B {}\n");
      await writeLegacyWs(c2Id, child2, "Cloth.cpp", c2File, "b_c2_3", now - 1000, "cccccccccccccccc", "void Tick() {}\n", "cmt_c2");

      await fs.writeFile(
        path.join(migStore, "active-conversations.json"),
        JSON.stringify({
          version: 1,
          byWorkspace: {
            [rootId]: { conversationId: convId, title: "重构布料系统", workspacePath: rootDir, updatedAt: now - 3000 },
            [c1Id]: { conversationId: convId, title: "对话 legacy", workspacePath: child1, updatedAt: now - 2000 },
            [c2Id]: { conversationId: convId, title: "对话 legacy", workspacePath: child2, updatedAt: now - 1000 },
          },
          latest: { conversationId: convId, title: "对话 legacy", workspacePath: child2, updatedAt: now - 1000 },
        }, null, 2),
        "utf8",
      );

      const workspaces = await listTrackedWorkspaces(migEnv);
      assert.equal(workspaces.length, 1);
      assert.equal(workspaces[0]!.workspaceId, rootId);
      assert.equal(workspaces[0]!.batchCount, 3);
      assert.equal(workspaces[0]!.commentCount, 0, "unowned legacy comments are excluded from pending counts");

      const view = await getWorkspaceStateView(rootId, migEnv);
      assert.equal(view?.conversations.length, 1);
      assert.equal(view?.conversations[0]?.turns.length, 1);
      assert.deepEqual(
        view!.conversations[0]!.turns[0]!.files.map((f) => f.relPath).sort(),
        ["Game.uproject", "Plugins/NvCloth/Source/Build.cs", "Plugins/NvCloth/Source/Private/Cloth.cpp"],
      );
      assert.equal(view!.comments.length, 1);
      assert.equal(view!.comments[0]!.archived, "legacy");
      assert.equal(view!.comments[0]!.snippet, "void Tick() {}");
      assert.equal(view!.comments[0]!.relPath, "Plugins/NvCloth/Source/Private/Cloth.cpp");

      // Legacy batchId from child2 still resolves to the consolidated parent turn.
      const linked = await findReviewContext(convId, "b_c2_3", migEnv);
      assert.equal(linked?.workspaceId, rootId);
      assert.equal(linked?.turnId, view!.conversations[0]!.turns[0]!.turnId);

      // Child workspace directories and stale active-conversations entries are cleaned up.
      await assert.rejects(() => fs.stat(path.join(migStore, "workspaces", c1Id)));
      await assert.rejects(() => fs.stat(path.join(migStore, "workspaces", c2Id)));
      const cleanedActive = JSON.parse(await fs.readFile(path.join(migStore, "active-conversations.json"), "utf8"));
      assert.deepEqual(Object.keys(cleanedActive.byWorkspace), [rootId]);
      assert.equal(cleanedActive.latest.workspacePath, rootDir);
    }
    finally
    {
      await fs.rm(rootDir, { recursive: true, force: true });
      await fs.rm(migStore, { recursive: true, force: true });
    }
  });
});
