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
  bindLatestBatchToConversation,
  buildUnifiedDiffHunks,
  deleteReviewComment,
  getFileDiff,
  getWorkspaceStateView,
  listTrackedWorkspaces,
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
      env: testEnv,
    });
    assert.equal(acc.acceptedCount, 1);

    // External modification conflict protection on beta.ts
    const betaPath = path.join(tmpWorkspace, "beta.ts");
    await fs.writeFile(betaPath, "export const BETA = 999;\n", "utf8");

    const blockedRevert = await revertTrackedFile({
      workspaceId,
      relPath: "beta.ts",
      force: false,
      env: testEnv,
    });
    assert.equal(blockedRevert.ok, false);
    assert.equal(blockedRevert.conflict, true);

    // Force revert deletes newly created beta.ts
    const forcedRevert = await revertTrackedFile({
      workspaceId,
      relPath: "beta.ts",
      force: true,
      env: testEnv,
    });
    assert.equal(forcedRevert.ok, true);
    await assert.rejects(() => fs.stat(betaPath));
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

  it("unifies native edit_file/write_file with apply_edits via PostToolUse-only hook (no PreToolUse required)", async () =>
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

      // 2) Native edit_file modifies shared.ts (B: 1 -> 2) — PostToolUse only (uses prior lastAfterBlob)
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

      // 3) Native write_file creates native-only.ts — PostToolUse only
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

      // 4) Native edit_file on an untracked non-git file recovers pre-edit baseline via reverse Target/Replacement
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

      // Verify reversed baseline diff on untracked-edit.ts shows FLAG: false -> true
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

      // Verify non-PostToolUse events are ignored safely with {}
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
});
