import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";

async function mountSidecar(search = "")
{
  const html = await readFile("sidecars/review/review-sidecar.html", "utf8");
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);

  const ws = { workspaceId: "ws", workspacePath: "/ws", updatedAt: 1 };
  const workspaces = [ws];
  const workspaceSelect = { innerHTML: "" };
  const file = { relPath: "D:/ext/Engine.cpp", absPath: "D:/ext/Engine.cpp", status: "pending", external: true, isLiveLatest: true };
  const turn = (turnId: string, live = true) => ({
    turnId, title: turnId, startedAt: 1000, fileCount: 1, batchCount: 1, files: [{ ...file, isLiveLatest: live }],
  });
  const conversations = ["latest", "older"].map((conversationId) => ({
    conversationId, title: conversationId, files: [file],
    turns: [turn(conversationId + "-2"), turn(conversationId + "-1", false)],
  }));
  const context: { conversationId: string; workspaceId: string | null } = {
    conversationId: "untracked", workspaceId: null,
  };
  const calls: string[] = [];
  const requestedTurns: Array<string | undefined> = [];
  const frames: string[] = [];
  type Handler = (event?: { target: { id: string; value: string } }) => void;
  const events = new Map<string, Handler>();
  const listen = (name: string, fn: Handler) => events.set(name, fn);

  // Replacing the root destroys the old scroll container, just as in the WebView.
  let scroll = { scrollTop: 0, scrollLeft: 0 };
  const root = {
    addEventListener: listen,
    querySelectorAll: () => [scroll],
    set innerHTML(value: string)
    {
      frames.push(value);
      scroll = { scrollTop: 0, scrollLeft: 0 };
    },
  };
  const host = {
    __AGY_REVIEW_MODE__: "sidecar",
    __ANTIGRAVITY_SIDECAR_SEARCH__: search,
    addEventListener: listen,
    setInterval: (fn: () => void) => listen("poll", fn),
  };
  runInNewContext(script, {
    URL, URLSearchParams, TextEncoder, TextDecoder,
    location: { search: "?auto_open=false" },
    window: host,
    document: {
      addEventListener: listen,
      getElementById: (id: string) =>
      {
        if (id === "app") return root;
        if (id === "workspace-select") return workspaceSelect;
        return null;
      },
    },
    fetch: async (url: string, init?: { body: string }) =>
    {
      if (url === "/api/context") return { ok: true, json: async () => context };
      if (url.startsWith("/api/context?"))
      {
        const params = new URL(url, "http://localhost").searchParams;
        const batch = params.get("batchId");
        const turnId = batch === "later-batch" ? "older-1" : batch === "recent-batch" ? "older-2" : null;
        return { ok: true, json: async () => turnId ? { conversationId: "older", workspaceId: "ws", turnId } : context };
      }
      const { method, args } = JSON.parse(init!.body);
      calls.push(method);
      if (method === "review_get_diff") requestedTurns.push(args.turnId);
      const replies: Record<string, unknown> = {
        review_list_workspaces: { workspaces },
        review_get_state: { state: { ...ws, files: [file], conversations, batches: [], comments: [] } },
        review_get_diff: { diff: { ...args, ...file, isLiveLatest: args.turnId !== "older-1", hunks: [], comments: [] } },
      };
      return { ok: true, json: async () => structuredClone(replies[method]) };
    },
  }, { displayErrors: false });
  await setImmediate();
  return {
    ws, workspaces, workspaceSelect, conversations, context, calls, requestedTurns, frames, events, host, turn,
    get scroll()
    {
      return scroll;
    },
  };
}

it("opens a reply's whole turn and follows a different link in an already open Sidecar", async () =>
{
  const panel = await mountSidecar("?auto_open=false&batchId=later-batch&conversationId=latest");
  const { requestedTurns, frames, host, ws, events, conversations, turn } = panel;
  assert.deepEqual(requestedTurns, ["older-1"]);
  assert.match(frames.at(-1)!, /value="older" selected/);
  assert.match(frames.at(-1)!, /value="older-1" selected/);
  assert.match(frames.at(-1)!, /class="active" data-action="set-filter" data-filter="all"/);
  // Removed view modes must not reappear in the Sidecar UI.
  assert.doesNotMatch(frames.at(-1)!, /set-view-mode|按批次|累计总 Diff|batch-select/);
  // External files show the 外部 badge and their full directory path.
  assert.match(frames.at(-1)!, /外部/);
  assert.match(frames.at(-1)!, /D:\/ext/);

  // Same path and workspace timestamp. Only the reply URL changes.
  host.__ANTIGRAVITY_SIDECAR_SEARCH__ = "?auto_open=false&batchId=recent-batch";
  events.get("focus")!();
  await setImmediate();
  assert.deepEqual(requestedTurns, ["older-1", "older-2"]);
  conversations[1]!.turns.unshift(turn("older-3"));
  ws.updatedAt++;
  events.get("poll")!();
  await setImmediate();
  assert.equal(requestedTurns.at(-1), "older-2");

  events.get("change")!({ target: { id: "turn-select", value: "older-1" } });
  await setImmediate();
  events.get("focus")!();
  await setImmediate();
  assert.equal(requestedTurns.at(-1), "older-1");

  requestedTurns.length = 0;
  host.__ANTIGRAVITY_SIDECAR_SEARCH__ = "?batchId=expired";
  events.get("popstate")!();
  await setImmediate();
  assert.match(frames.at(-1)!, /找不到这轮修改/);
  assert.deepEqual(requestedTurns, []);
  host.__ANTIGRAVITY_SIDECAR_SEARCH__ = "?auto_open=false";
  events.get("focus")!();
  await setImmediate();
  assert.deepEqual(requestedTurns, ["latest-2"]);
});

it("keeps the Sidecar diff stable until a tracked conversation or its data changes", async () =>
{
  const panel = await mountSidecar();
  const { ws, workspaces, workspaceSelect, conversations, context, calls, requestedTurns, frames, events, turn } = panel;
  assert.match(frames.at(-1)!, /class="diff-scroll"/);
  assert.match(frames.at(-1)!, /value="latest-2" selected/);
  assert.equal(requestedTurns.at(-1), "latest-2");
  panel.scroll.scrollTop = 85;
  frames.length = calls.length = 0;

  for (const event of ["poll", "poll", "focus", "visibilitychange"])
  {
    events.get(event)!();
    await setImmediate();
  }
  assert.deepEqual(calls, Array(4).fill("review_list_workspaces"));
  assert.equal(frames.length, 0);
  assert.equal(panel.scroll.scrollTop, 85);

  // A real edit refreshes once without an intermediate blank or loading frame.
  ws.updatedAt++;
  calls.length = 0;
  events.get("poll")!();
  await setImmediate();
  assert.deepEqual(calls, ["review_list_workspaces", "review_get_state", "review_get_diff"]);
  assert.equal(frames.length, 1);
  assert.match(frames[0]!, /class="diff-scroll"/);
  assert.equal(panel.scroll.scrollTop, 85);

  // Switching to a known conversation still follows the host, even for the same path.
  context.workspaceId = ws.workspaceId;
  context.conversationId = "older";
  events.get("focus")!();
  await setImmediate();
  assert.match(frames.at(-1)!, /value="older" selected/);
  assert.equal(requestedTurns.at(-1), "older-2");
  assert.equal(panel.scroll.scrollTop, 0);
  calls.length = 0;
  events.get("poll")!();
  await setImmediate();
  assert.deepEqual(calls, ["review_list_workspaces"]);

  // An unrelated edit updates the workspace list without rebuilding the active diff.
  frames.length = calls.length = 0;
  workspaces.unshift({ workspaceId: "other", workspacePath: "/other", updatedAt: 3 });
  events.get("poll")!();
  await setImmediate();
  assert.match(workspaceSelect.innerHTML, /value="other"/);
  assert.deepEqual(calls, ["review_list_workspaces"]);
  assert.equal(frames.length, 0);

  // A pinned turn stays put when more writes to the same file arrive.
  const selectTurn = async (value: string) =>
  {
    events.get("change")!({ target: { id: "turn-select", value } });
    await setImmediate();
  };
  await selectTurn("older-1");
  assert.equal(requestedTurns.at(-1), "older-1");
  assert.match(frames.at(-1)!, /历史快照/);
  assert.doesNotMatch(frames.at(-1)!, /data-action="(?:revert-file|accept-scope|toggle-reviewed)"/);
  const older = conversations[1]!;
  older.turns.unshift(turn("older-3"));
  ws.updatedAt++;
  events.get("poll")!();
  await setImmediate();
  assert.equal(requestedTurns.at(-1), "older-1");
  assert.match(frames.at(-1)!, /value="older-1" selected/);
  await selectTurn("all");
  assert.equal(requestedTurns.at(-1), undefined);
  assert.match(frames.at(-1)!, /value="all" selected/);
  await selectTurn("older-3");
  panel.scroll.scrollTop = 98;
  older.turns.unshift(turn("older-4"));
  ws.updatedAt++;
  events.get("poll")!();
  await setImmediate();
  assert.equal(requestedTurns.at(-1), "older-4");
  assert.equal(panel.scroll.scrollTop, 0);
});
