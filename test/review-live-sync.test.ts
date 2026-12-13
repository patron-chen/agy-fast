import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";

it("keeps the Sidecar diff stable until a tracked conversation or its data changes", async () =>
{
  const html = await readFile("sidecars/review/review-sidecar.html", "utf8");
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);

  const ws = { workspaceId: "ws", workspacePath: "/ws", updatedAt: 1 };
  const workspaces = [ws];
  const workspaceSelect = { innerHTML: "" };
  const file = { relPath: "a.ts", absPath: "/ws/a.ts", status: "pending" };
  const conversations = ["latest", "older"].map((conversationId) => ({
    conversationId, title: conversationId, files: [file],
  }));
  const context: { conversationId: string; workspaceId: string | null } = {
    conversationId: "untracked", workspaceId: null,
  };
  const calls: string[] = [];
  const frames: string[] = [];
  const events = new Map<string, () => void>();
  const listen = (name: string, fn: () => void) => events.set(name, fn);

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
  runInNewContext(script, {
    URL, URLSearchParams, TextEncoder, TextDecoder,
    location: { search: "?auto_open=false" },
    window: {
      __AGY_REVIEW_MODE__: "sidecar",
      addEventListener: listen,
      setInterval: (fn: () => void) => listen("poll", fn),
    },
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
      const { method, args } = JSON.parse(init!.body);
      calls.push(method);
      const replies: Record<string, unknown> = {
        review_list_workspaces: { workspaces },
        review_get_state: { state: { ...ws, files: [file], conversations, batches: [], comments: [] } },
        review_get_diff: { diff: { ...args, ...file, hunks: [], comments: [] } },
      };
      return { ok: true, json: async () => structuredClone(replies[method]) };
    },
  }, { displayErrors: false });
  await setImmediate();
  assert.match(frames.at(-1)!, /class="diff-scroll"/);
  scroll.scrollTop = 85;
  frames.length = calls.length = 0;

  for (const event of ["poll", "poll", "focus", "visibilitychange"])
  {
    events.get(event)!();
    await setImmediate();
  }
  assert.deepEqual(calls, Array(4).fill("review_list_workspaces"));
  assert.equal(frames.length, 0);
  assert.equal(scroll.scrollTop, 85);

  // A real edit refreshes once without an intermediate blank or loading frame.
  ws.updatedAt++;
  calls.length = 0;
  events.get("poll")!();
  await setImmediate();
  assert.deepEqual(calls, ["review_list_workspaces", "review_get_state", "review_get_diff"]);
  assert.equal(frames.length, 1);
  assert.match(frames[0]!, /class="diff-scroll"/);
  assert.equal(scroll.scrollTop, 85);

  // Switching to a known conversation still follows the host, even for the same path.
  context.workspaceId = ws.workspaceId;
  context.conversationId = "older";
  events.get("focus")!();
  await setImmediate();
  assert.match(frames.at(-1)!, /value="older" selected/);
  assert.equal(scroll.scrollTop, 0);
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
});
