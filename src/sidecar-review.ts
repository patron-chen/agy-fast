import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Response, SidecarApp } from "sidecar_sdk";
import {
  acceptTrackedFiles,
  clearWorkspaceHistory,
  deleteReviewComment,
  findWorkspaceByConversation,
  getFileDiff,
  getWorkspaceStateView,
  listTrackedWorkspaces,
  revertTrackedFile,
  revertTrackedHunk,
  setFileReviewed,
  upsertReviewComment,
} from "./utils/review-store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.join(__dirname, "review-sidecar.html");

function normalizePayload(raw: unknown): Record<string, unknown>
{
  if (!raw) return {};
  if (typeof raw === "string")
  {
    try
    {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      {
        return parsed as Record<string, unknown>;
      }
    }
    catch
    {
      return {};
    }
  }
  if (typeof raw === "object" && !Array.isArray(raw))
  {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.body === "string" && obj.body.trim().startsWith("{"))
    {
      try
      {
        const parsed = JSON.parse(obj.body) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        {
          return { ...obj, ...(parsed as Record<string, unknown>) };
        }
      }
      catch
      {
        // Keep original object.
      }
    }
    return obj;
  }
  return {};
}

async function dispatchReviewMethod(
  method: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>>
{
  switch (method)
  {
    case "review_list_workspaces":
      return { workspaces: await listTrackedWorkspaces(process.env) };

    case "review_get_state":
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      if (!workspaceId) return { error: "workspaceId is required" };
      return { state: await getWorkspaceStateView(workspaceId, process.env) };
    }

    case "review_get_diff":
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      if (!workspaceId || !relPath) return { error: "workspaceId and relPath are required" };
      const mode: "conversation" | "cumulative" | "batch" =
        args.mode === "batch"
          ? "batch"
          : args.mode === "conversation"
            ? "conversation"
            : "cumulative";
      const batchId = typeof args.batchId === "string" ? args.batchId : undefined;
      const conversationId =
        typeof args.conversationId === "string" ? args.conversationId : undefined;
      const contextLines = typeof args.contextLines === "number" ? args.contextLines : 3;
      const diff = await getFileDiff({
        workspaceId,
        relPath,
        mode,
        ...(batchId ? { batchId } : {}),
        ...(conversationId ? { conversationId } : {}),
        contextLines,
        env: process.env,
      });
      return { diff };
    }

    case "review_revert_file":
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const force = Boolean(args.force);
      return (await revertTrackedFile({
        workspaceId,
        relPath,
        force,
        env: process.env,
      })) as unknown as Record<string, unknown>;
    }

    case "review_revert_hunk":
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const hunkIndex = typeof args.hunkIndex === "number" ? Math.trunc(args.hunkIndex) : -1;
      const expectedHeader =
        typeof args.expectedHeader === "string" ? args.expectedHeader : undefined;
      const conversationId =
        typeof args.conversationId === "string" ? args.conversationId : undefined;
      const contextLines = typeof args.contextLines === "number" ? args.contextLines : 3;
      return (await revertTrackedHunk({
        workspaceId,
        relPath,
        hunkIndex,
        ...(expectedHeader ? { expectedHeader } : {}),
        ...(conversationId ? { conversationId } : {}),
        contextLines,
        env: process.env,
      })) as unknown as Record<string, unknown>;
    }

    case "review_set_reviewed":
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const reviewed = Boolean(args.reviewed);
      return (await setFileReviewed({
        workspaceId,
        relPath,
        reviewed,
        env: process.env,
      })) as unknown as Record<string, unknown>;
    }

    case "review_accept":
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPaths = Array.isArray(args.relPaths)
        ? args.relPaths.filter((p): p is string => typeof p === "string")
        : undefined;
      return (await acceptTrackedFiles({
        workspaceId,
        ...(relPaths ? { relPaths } : {}),
        env: process.env,
      })) as unknown as Record<string, unknown>;
    }

    case "review_comment_upsert":
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const side = args.side === "old" || args.side === "file" ? args.side : "new";
      const line = typeof args.line === "number" ? Math.trunc(args.line) : null;
      const endLine = typeof args.endLine === "number" ? Math.trunc(args.endLine) : line;
      const snippet = typeof args.snippet === "string" ? args.snippet : "";
      const body = typeof args.body === "string" ? args.body : "";
      const id = typeof args.id === "string" ? args.id : undefined;
      return (await upsertReviewComment({
        workspaceId,
        ...(id ? { id } : {}),
        relPath,
        side,
        line,
        endLine,
        snippet,
        body,
        env: process.env,
      })) as unknown as Record<string, unknown>;
    }

    case "review_comment_delete":
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const commentId = typeof args.commentId === "string" ? args.commentId : undefined;
      const clearAll = Boolean(args.clearAll);
      return (await deleteReviewComment({
        workspaceId,
        ...(commentId ? { commentId } : {}),
        clearAll,
        env: process.env,
      })) as unknown as Record<string, unknown>;
    }

    case "review_clear_workspace":
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const onlyResolved = Boolean(args.onlyResolved);
      return (await clearWorkspaceHistory({
        workspaceId,
        onlyResolved,
        env: process.env,
      })) as unknown as Record<string, unknown>;
    }

    default:
      return { error: `Unknown review RPC method: ${method}` };
  }
}

const app = new SidecarApp();

app.page("/", () =>
{
  try
  {
    const overridePath = process.env.AGY_FAST_REVIEW_SIDECAR_HTML?.trim();
    const target = overridePath ? path.resolve(overridePath) : HTML_PATH;
    return readFileSync(target, "utf8");
  }
  catch (err)
  {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(
      `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:16px;"><h3>agy-fast Review Sidecar HTML missing</h3><pre>${msg}</pre></body></html>`,
      { status: 500, contentType: "text/html; charset=utf-8" },
    );
  }
});

app.api("/api/context", async (rawData) =>
{
  const data = normalizePayload(rawData);
  const convId =
    (typeof data.conversationId === "string" ? data.conversationId.trim() : "") ||
    (typeof app.config?.conversationId === "string" ? app.config.conversationId.trim() : "");
  const matched = convId ? await findWorkspaceByConversation(convId, process.env) : null;
  return {
    conversationId: convId || null,
    workspaceId: matched?.workspaceId ?? null,
    workspacePath: matched?.workspacePath ?? null,
  };
}, "GET");

app.api("/api/rpc", async (rawData) =>
{
  const data = normalizePayload(rawData);
  const method = typeof data.method === "string" ? data.method : "";
  const args =
    data.args && typeof data.args === "object" && !Array.isArray(data.args)
      ? (data.args as Record<string, unknown>)
      : {};
  if (!method)
  {
    return new Response(JSON.stringify({ error: "Missing RPC method" }), {
      status: 400,
      contentType: "application/json",
    });
  }
  try
  {
    return await dispatchReviewMethod(method, args);
  }
  catch (err)
  {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, contentType: "application/json" },
    );
  }
}, "POST");

app.run();
