import { promises as fs } from "node:fs";
import path from "node:path";
import type { McpStdioServer, McpToolResult } from "../protocol/mcp.js";
import {
  acceptTrackedFiles,
  clearWorkspaceHistory,
  computeWorkspaceId,
  deleteReviewComment,
  getFileDiff,
  getWorkspaceStateView,
  listTrackedWorkspaces,
  revertTrackedFile,
  revertTrackedHunk,
  setFileReviewed,
  upsertReviewComment,
} from "../utils/review-store.js";

export const REVIEW_APP_URI = "ui://agy-fast/review.html";
export const REVIEW_APP_MIME = "text/html;profile=mcp-app";

const OPEN_REVIEW_UI_META: Record<string, unknown> = {
  ui: { resourceUri: REVIEW_APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "agy-fast Review (MCP)" },
      { type: "global", title: "agy-fast Review" },
    ],
  },
};

const APP_ONLY_META: Record<string, unknown> = {
  ui: { visibility: ["app"] },
};

function jsonAppResult(data: Record<string, unknown>, isError = false): McpToolResult
{
  return {
    text: JSON.stringify(data),
    structuredContent: data,
    isError,
  };
}

export async function buildReviewLaunchResult(
  cwdCandidate: string | undefined,
  env: NodeJS.ProcessEnv,
): Promise<McpToolResult>
{
  const workspaces = await listTrackedWorkspaces(env);
  let targetWs = cwdCandidate
    ? workspaces.find((w) => w.workspaceId === computeWorkspaceId(cwdCandidate))
    : undefined;
  if (!targetWs)
  {
    targetWs = workspaces[0];
  }
  let latestConversationId: string | undefined;
  if (targetWs)
  {
    const wsView = await getWorkspaceStateView(targetWs.workspaceId, env);
    latestConversationId = wsView?.conversations?.[0]?.conversationId;
  }
  const summaryText = targetWs
    ? `Opened agy-fast Review for ${targetWs.workspacePath} (${targetWs.pendingCount} pending file(s)).`
    : "Opened agy-fast Review (no tracked edits yet).";

  return {
    text: summaryText,
    isError: false,
    structuredContent: {
      ...(targetWs
        ? {
            workspaceId: targetWs.workspaceId,
            workspacePath: targetWs.workspacePath,
            pendingCount: targetWs.pendingCount,
            ...(latestConversationId ? { conversationId: latestConversationId } : {}),
          }
        : {}),
      workspacesCount: workspaces.length,
    },
  };
}

export function registerReviewApp(
  server: McpStdioServer,
  options: {
    pluginRoot: string;
    env: NodeJS.ProcessEnv;
    getDefaultCwd: () => string | undefined;
  },
): void
{
  const { pluginRoot, env, getDefaultCwd } = options;

  server.registerResource(
    {
      uri: REVIEW_APP_URI,
      name: "agy-fast Review",
      description: "Interactive diff review, hunk revert, and inline comment panel for apply_edits.",
      mimeType: REVIEW_APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () =>
    {
      const overridePath = env.AGY_FAST_REVIEW_HTML?.trim();
      const htmlPath = overridePath
        ? path.resolve(overridePath)
        : path.join(pluginRoot, "dist", "review-app.html");
      try
      {
        const html = await fs.readFile(htmlPath, "utf8");
        return {
          uri: REVIEW_APP_URI,
          mimeType: REVIEW_APP_MIME,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        };
      }
      catch (err)
      {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          uri: REVIEW_APP_URI,
          mimeType: REVIEW_APP_MIME,
          text: `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:16px;"><h3>agy-fast Review UI bundle not found</h3><p>Expected: <code>${htmlPath}</code></p><pre>${msg}</pre><p>Run <code>npm run build</code> in the agy-fast plugin directory.</p></body></html>`,
        };
      }
    },
  );

  // Global sidebar entrypoint (all args optional per MCP App entrypoint contract).
  server.registerTool(
    {
      name: "open_review",
      title: "agy-fast Review",
      description: "Open the agy-fast interactive diff review panel.",
      inputSchema: {
        type: "object",
        properties: {
          cwd: { type: "string" },
        },
      },
      _meta: OPEN_REVIEW_UI_META,
    },
    async (args) =>
    {
      const cwdArg = typeof args.cwd === "string" && args.cwd.trim() ? args.cwd.trim() : undefined;
      return buildReviewLaunchResult(cwdArg ?? getDefaultCwd(), env);
    },
  );

  // App-only tools (hidden from the model, zero prompt token overhead).
  server.registerTool(
    {
      name: "review_list_workspaces",
      description: "List tracked workspaces for the Review MCP App.",
      inputSchema: { type: "object", properties: {} },
      _meta: APP_ONLY_META,
    },
    async () =>
    {
      const workspaces = await listTrackedWorkspaces(env);
      return jsonAppResult({ workspaces });
    },
  );

  server.registerTool(
    {
      name: "review_get_state",
      description: "Get tracked files, batches, and comments for a workspace.",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string" },
        },
        required: ["workspaceId"],
      },
      _meta: APP_ONLY_META,
    },
    async (args) =>
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      if (!workspaceId) return jsonAppResult({ error: "workspaceId is required" }, true);
      const state = await getWorkspaceStateView(workspaceId, env);
      return jsonAppResult({ state });
    },
  );

  server.registerTool(
    {
      name: "review_get_diff",
      description: "Compute conversation, cumulative, or batch diff hunks for a tracked file.",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string" },
          relPath: { type: "string" },
          mode: { type: "string", enum: ["conversation", "cumulative", "batch"] },
          batchId: { type: "string" },
          conversationId: { type: "string" },
          contextLines: { type: "integer" },
        },
        required: ["workspaceId", "relPath"],
      },
      _meta: APP_ONLY_META,
    },
    async (args) =>
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      if (!workspaceId || !relPath)
      {
        return jsonAppResult({ error: "workspaceId and relPath are required" }, true);
      }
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
        env,
      });
      return jsonAppResult({ diff });
    },
  );

  server.registerTool(
    {
      name: "review_revert_file",
      description: "Revert a tracked file back to its pre-edit baseline.",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string" },
          relPath: { type: "string" },
          force: { type: "boolean" },
        },
        required: ["workspaceId", "relPath"],
      },
      _meta: APP_ONLY_META,
    },
    async (args) =>
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const force = Boolean(args.force);
      const res = await revertTrackedFile({ workspaceId, relPath, force, env });
      return jsonAppResult(res as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    {
      name: "review_revert_hunk",
      description: "Revert a single diff hunk in a tracked file.",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string" },
          relPath: { type: "string" },
          hunkIndex: { type: "integer" },
          expectedHeader: { type: "string" },
          conversationId: { type: "string" },
          contextLines: { type: "integer" },
        },
        required: ["workspaceId", "relPath", "hunkIndex"],
      },
      _meta: APP_ONLY_META,
    },
    async (args) =>
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const hunkIndex = typeof args.hunkIndex === "number" ? Math.trunc(args.hunkIndex) : -1;
      const expectedHeader =
        typeof args.expectedHeader === "string" ? args.expectedHeader : undefined;
      const conversationId =
        typeof args.conversationId === "string" ? args.conversationId : undefined;
      const contextLines = typeof args.contextLines === "number" ? args.contextLines : 3;
      const res = await revertTrackedHunk({
        workspaceId,
        relPath,
        hunkIndex,
        ...(expectedHeader ? { expectedHeader } : {}),
        ...(conversationId ? { conversationId } : {}),
        contextLines,
        env,
      });
      return jsonAppResult(res as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    {
      name: "review_set_reviewed",
      description: "Mark or unmark a file as reviewed.",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string" },
          relPath: { type: "string" },
          reviewed: { type: "boolean" },
        },
        required: ["workspaceId", "relPath", "reviewed"],
      },
      _meta: APP_ONLY_META,
    },
    async (args) =>
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const reviewed = Boolean(args.reviewed);
      const res = await setFileReviewed({ workspaceId, relPath, reviewed, env });
      return jsonAppResult(res as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    {
      name: "review_accept",
      description: "Accept pending changes for one or all files and advance baseline.",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string" },
          relPaths: { type: "array", items: { type: "string" } },
        },
        required: ["workspaceId"],
      },
      _meta: APP_ONLY_META,
    },
    async (args) =>
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPaths = Array.isArray(args.relPaths)
        ? args.relPaths.filter((p): p is string => typeof p === "string")
        : undefined;
      const res = await acceptTrackedFiles({ workspaceId, ...(relPaths ? { relPaths } : {}), env });
      return jsonAppResult(res as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    {
      name: "review_comment_upsert",
      description: "Create or update an inline or file-level review comment.",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string" },
          id: { type: "string" },
          relPath: { type: "string" },
          side: { type: "string", enum: ["new", "old", "file"] },
          line: { type: "integer" },
          endLine: { type: "integer" },
          snippet: { type: "string" },
          body: { type: "string" },
        },
        required: ["workspaceId", "relPath", "side", "body"],
      },
      _meta: APP_ONLY_META,
    },
    async (args) =>
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const relPath = typeof args.relPath === "string" ? args.relPath : "";
      const side =
        args.side === "old" || args.side === "file" ? args.side : "new";
      const line = typeof args.line === "number" ? Math.trunc(args.line) : null;
      const endLine = typeof args.endLine === "number" ? Math.trunc(args.endLine) : line;
      const snippet = typeof args.snippet === "string" ? args.snippet : "";
      const body = typeof args.body === "string" ? args.body : "";
      const id = typeof args.id === "string" ? args.id : undefined;
      const res = await upsertReviewComment({
        workspaceId,
        ...(id ? { id } : {}),
        relPath,
        side,
        line,
        endLine,
        snippet,
        body,
        env,
      });
      return jsonAppResult(res as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    {
      name: "review_comment_delete",
      description: "Delete one review comment or clear all comments for a workspace.",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string" },
          commentId: { type: "string" },
          clearAll: { type: "boolean" },
        },
        required: ["workspaceId"],
      },
      _meta: APP_ONLY_META,
    },
    async (args) =>
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const commentId = typeof args.commentId === "string" ? args.commentId : undefined;
      const clearAll = Boolean(args.clearAll);
      const res = await deleteReviewComment({
        workspaceId,
        ...(commentId ? { commentId } : {}),
        clearAll,
        env,
      });
      return jsonAppResult(res as unknown as Record<string, unknown>);
    },
  );

  server.registerTool(
    {
      name: "review_clear_workspace",
      description: "Clear resolved or all tracked review records for a workspace.",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string" },
          onlyResolved: { type: "boolean" },
        },
        required: ["workspaceId"],
      },
      _meta: APP_ONLY_META,
    },
    async (args) =>
    {
      const workspaceId = typeof args.workspaceId === "string" ? args.workspaceId : "";
      const onlyResolved = Boolean(args.onlyResolved);
      const res = await clearWorkspaceHistory({ workspaceId, onlyResolved, env });
      return jsonAppResult(res as unknown as Record<string, unknown>);
    },
  );
}
