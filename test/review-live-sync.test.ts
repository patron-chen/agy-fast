import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";

async function mountSidecar(search = "", mcp = false)
{
  const html = await readFile(mcp ? "dist/review-app.html" : "sidecars/review/review-sidecar.html", "utf8");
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
  const requests: Array<{ method: string; args: Record<string, unknown> }> = [];
  const comments: Record<string, unknown>[] = [];
  const clipboard: string[] = [];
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
  const rpc = (method: string, args: Record<string, unknown>) =>
  {
    calls.push(method);
    requests.push({ method, args });
    if (method === "review_get_diff") requestedTurns.push(args.turnId as string | undefined);
    const replies: Record<string, unknown> = {
      review_list_workspaces: { workspaces },
      review_get_state: { state: { ...ws, files: [file], conversations, batches: [], comments } },
      review_comment_delete: { ok: true },
      review_accept: { ok: true, acceptedCount: 0, accepted: [], skipped: [{ relPath: file.relPath, reason: "预览已过期" }] },
      review_get_diff: { diff: {
        ...args, ...file, isLiveLatest: !args.commentId && args.turnId !== "older-1", hunks: [], comments: [],
        version: args.mode + "-revision", otherSources: args.mode === "cumulative",
      } },
    };
    if (method === "review_comment_delete" && args.archiveSent)
    {
      for (const comment of comments)
      {
        if ((args.commentIds as unknown[]).includes(comment.id)) comment.archived = "sent";
      }
    }
    return structuredClone(replies[method]);
  };

  // Use the MCP App's postMessage transport without contacting a real host.
  const messages: { method: string; text: string }[] = [];
  const simulate = { rejectMessage: true };
  type Request = {
    id?: number; method: string;
    params: { name: string; arguments: Record<string, unknown>; protocolVersion: string; content: { text: string }[] };
  };
  const parent = {
    postMessage({ id, method, params }: Request)
    {
      if (id === undefined) return;
      let result: unknown;
      if (method === "ui/initialize")
      {
        result = {
          protocolVersion: params.protocolVersion, hostInfo: { name: "test", version: "1" },
          hostCapabilities: { message: {}, updateModelContext: {} }, hostContext: {},
        };
      }
      else if (method === "tools/call")
      {
        result = { content: [], structuredContent: rpc(params.name, params.arguments) };
      }
      else
      {
        messages.push({ method, text: params.content[0]!.text });
        result = { isError: method === "ui/message" && simulate.rejectMessage };
      }
      const receive = events.get("message") as ((event: unknown) => void);
      queueMicrotask(() => receive({ source: parent, data: { jsonrpc: "2.0", id, result } }));
    },
  };
  const host = {
    parent,
    __AGY_REVIEW_MODE__: mcp ? undefined : "sidecar",
    __ANTIGRAVITY_SIDECAR_SEARCH__: search,
    addEventListener: listen,
    setInterval: (fn: () => void) => listen("poll", fn),
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  runInNewContext(script, {
    URL, URLSearchParams, TextEncoder, TextDecoder, AbortController, AbortSignal, structuredClone,
    setTimeout: host.setTimeout, clearTimeout: host.clearTimeout, requestAnimationFrame: () => 1,
    ResizeObserver: class { observe() {} disconnect() {} },
    location: { search: "?auto_open=false" },
    window: host,
    navigator: { clipboard: { writeText: async (value: string) => clipboard.push(value) } },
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
      return { ok: true, json: async () => rpc(method, args) };
    },
  }, { displayErrors: false });
  await setImmediate();
  return {
    ws, workspaces, workspaceSelect, conversations, context, calls, requestedTurns, frames, events, host, turn,
    requests, comments, clipboard, messages, simulate,
    async click(action: string, id = "")
    {
      const target = { closest: () => ({ getAttribute: (attr: string) => attr === "data-id" ? id : action }) };
      events.get("click")!({ target: { ...target, id: "", value: "" } });
      await setImmediate();
    },
    get scroll()
    {
      return scroll;
    },
  };
}

it("archives only a successful MCP send and keeps attachment and failed sends pending", async () =>
{
  const panel = await mountSidecar("", true);
  assert.ok(panel.calls.includes("review_get_state"), panel.frames.at(-1)?.slice(0, 950));
  for (const conversationId of ["latest", "older"])
  {
    panel.comments.push({
      id: conversationId, body: conversationId + " feedback", conversationId, turnId: conversationId + "-2",
      relPath: "D:/ext/Engine.cpp", side: "file", afterBlob: "saved",
    });
  }
  await panel.click("refresh");
  await panel.click("attach-comments");
  await panel.click("send-comments");
  assert.deepEqual(panel.messages.map((m) => m.method), ["ui/update-model-context", "ui/message"]);
  assert.equal(panel.calls.includes("review_comment_delete"), false);
  assert.match(panel.frames.at(-1)!, /待发批注 \(1\)/);
  panel.simulate.rejectMessage = false;
  await panel.click("send-comments");
  for (const m of panel.messages)
  {
    assert.match(m.text, /latest feedback/);
    assert.doesNotMatch(m.text, /older feedback/);
  }
  const archived = panel.requests.find((r) => r.method === "review_comment_delete")!.args;
  assert.equal(archived.archiveSent, true);
  assert.deepEqual(Array.from(archived.commentIds as string[]), ["latest"]);
  assert.match(panel.frames.at(-1)!, /待发批注 \(0\)/);
  await panel.click("toggle-history");
  await panel.click("jump-comment", "latest");
  assert.equal(panel.requests.at(-1)!.args.commentId, "latest");
  assert.match(panel.frames.at(-1)!, /返回审阅/);
});

it("previews pending content before Accept, keeps scope on cancel and shows skipped files", async () =>
{
  const panel = await mountSidecar();
  await panel.click("accept-scope");
  assert.equal(panel.calls.includes("review_accept"), false);
  assert.match(panel.frames.at(-1)!, /包含其他会话的修改/);
  await panel.click("cancel-accept");
  assert.equal(panel.calls.includes("review_accept"), false);
  await panel.click("accept-active");
  await panel.click("confirm-accept");
  const args = panel.requests.find((req) => req.method === "review_accept")!.args;
  assert.deepEqual(args.versions, { "D:/ext/Engine.cpp": "cumulative-revision" });
  assert.equal(args.turnId, "latest-2");
  assert.match(panel.frames.at(-1)!, /跳过 1 个.*预览已过期/);
});

it("limits comments and export to the selected turn or conversation and keeps archived notes out", async () =>
{
  const panel = await mountSidecar();
  for (const [conversationId, turnId, count] of [
    ["latest", "latest-1", 3], ["latest", "latest-2", 2], ["older", "older-2", 4],
  ] as const)
  {
    for (let i = 0; i < count; i++)
    {
      const id = turnId + "-" + i;
      panel.comments.push({ id, body: id, conversationId, turnId, relPath: "D:/ext/Engine.cpp", side: "file" });
    }
  }
  panel.comments.push({
    id: "legacy", archived: "legacy", body: "old unscoped", relPath: "D:/ext/Engine.cpp", side: "file",
  });
  panel.comments.push({
    id: "history", conversationId: "latest", turnId: "latest-2", archived: "sent",
    body: "already sent", relPath: "D:/ext/Engine.cpp", side: "file",
  });
  await panel.click("refresh");
  assert.match(panel.frames.at(-1)!, /待发批注 \(2\)/);
  await panel.click("copy-comments");
  assert.match(panel.clipboard[0]!, /latest-2-1/);
  assert.doesNotMatch(panel.clipboard[0]!, /latest-1|older-|already sent/);
  await panel.click("toggle-history");
  assert.match(panel.frames.at(-1)!, /already sent/);
  assert.doesNotMatch(panel.frames.at(-1)!, /old unscoped/);
  await panel.click("toggle-detached");
  assert.match(panel.frames.at(-1)!, /old unscoped/);
  assert.doesNotMatch(panel.frames.at(-1)!, /already sent/);
  await panel.click("toggle-detached");
  panel.events.get("change")!({ target: { id: "turn-select", value: "all" } });
  await setImmediate();
  assert.match(panel.frames.at(-1)!, /待发批注 \(5\)/);
  await panel.click("copy-comments");
  assert.match(panel.clipboard[1]!, /latest-1-2/);
  assert.doesNotMatch(panel.clipboard[1]!, /older-|already sent/);
  await panel.click("clear-comments");
  const args = panel.requests.find((req) => req.method === "review_comment_delete")!.args;
  assert.equal((args.commentIds as string[]).length, 5);
  assert.equal(args.clearAll, undefined);
});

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
