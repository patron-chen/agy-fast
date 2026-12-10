import { promises as fs } from "node:fs";
import path from "node:path";
import {
  bindLatestBatchToConversation,
  commitNativeEditSnapshot,
  consumeUnreportedConversationSummary,
  recordActiveConversationContext,
  stageNativeEditSnapshot,
  type UnreportedConversationSummary,
} from "./utils/review-store.js";

interface HookPayload
{
  hookEventName?: string;
  hook_event_name?: string;
  conversationId?: string;
  conversation_id?: string;
  lastUserInput?: string;
  last_user_input?: string;
  cwd?: string;
  workspacePaths?: string[];
  workspace_paths?: string[];
  transcriptPath?: string;
  transcript_path?: string;
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
  tool_call?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
  error?: string;
}

const MAX_STDIN_BYTES = 512 * 1024;
const NATIVE_WRITE_TOOLS = new Set([
  "edit_file",
  "write_file",
  "replace_file_content",
  "multi_replace_file_content",
  "write_to_file",
]);

async function readStdin(timeoutMs = 1000): Promise<string>
{
  return new Promise<string>((resolve) =>
  {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = () =>
    {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("close", onEnd);
      process.stdin.off("error", onEnd);
      process.stdin.on("error", () => {});
      process.stdin.pause();
      if (typeof (process.stdin as { unref?: () => void }).unref === "function")
      {
        (process.stdin as { unref: () => void }).unref();
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    };

    const onData = (chunk: Buffer | string) =>
    {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      const remaining = MAX_STDIN_BYTES - totalBytes;
      if (remaining <= 0)
      {
        finish();
        return;
      }
      if (buf.length > remaining)
      {
        chunks.push(buf.subarray(0, remaining));
        totalBytes += remaining;
        finish();
        return;
      }
      chunks.push(buf);
      totalBytes += buf.length;
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (text.startsWith("{") && text.endsWith("}"))
      {
        try
        {
          JSON.parse(text);
          finish();
        }
        catch
        {
          // Wait for more chunks.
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

function writeAndExit(payload: string): void
{
  let exited = false;
  const done = () =>
  {
    if (exited) return;
    exited = true;
    process.exit(0);
  };
  const failsafe = setTimeout(done, 150);
  failsafe.unref();
  process.stdout.on("error", done);
  try
  {
    process.stdout.write(payload, done);
  }
  catch
  {
    done();
  }
}

function extractEditTargetPaths(rawEdits: unknown): string[]
{
  let list: unknown[] | null = null;
  if (Array.isArray(rawEdits))
  {
    list = rawEdits;
  }
  else if (typeof rawEdits === "string" && rawEdits.trim().startsWith("["))
  {
    try
    {
      const parsed = JSON.parse(rawEdits);
      if (Array.isArray(parsed)) list = parsed;
    }
    catch
    {
      list = null;
    }
  }
  if (!list) return [];
  const out: string[] = [];
  for (const item of list)
  {
    if (item && typeof item === "object" && !Array.isArray(item))
    {
      const p = (item as Record<string, unknown>).path;
      if (typeof p === "string" && p.trim())
      {
        out.push(p.trim());
      }
    }
  }
  return out;
}

function extractNativeTargetPaths(args: Record<string, unknown>, baseCwd?: string): string[]
{
  // Skip Antigravity artifact files (they are brain docs, not workspace code changes).
  if (args.ArtifactMetadata !== undefined && args.ArtifactMetadata !== null)
  {
    return [];
  }
  const candidates = [
    args.Path,
    args.TargetFile,
    args.path,
    args.file_path,
    args.filePath,
  ];
  const out: string[] = [];
  for (const val of candidates)
  {
    if (typeof val === "string" && val.trim())
    {
      const trimmed = val.trim();
      const resolved = path.isAbsolute(trimmed)
        ? trimmed
        : baseCwd
          ? path.resolve(baseCwd, trimmed)
          : "";
      if (resolved) out.push(resolved);
    }
  }
  return out;
}

function toFileLinkUri(absPath: string): string
{
  const norm = absPath.replace(/\\/g, "/");
  if (/^[A-Za-z]:\//.test(norm))
  {
    const drive = norm.slice(0, 2);
    const rest = norm
      .slice(2)
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");
    return `file:///${drive}${rest}`;
  }
  const rest = norm
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
  return `file://${rest.startsWith("/") ? "" : "/"}${rest}`;
}

/**
 * Inspects the tail of transcript.jsonl to determine if the model's latest
 * PLANNER_RESPONSE ended the turn (i.e. emitted no tool_calls).
 */
async function isTurnFinalizedInTranscript(transcriptPath?: string): Promise<boolean>
{
  if (!transcriptPath || !transcriptPath.trim())
  {
    return true;
  }
  try
  {
    const handle = await fs.open(transcriptPath, "r");
    try
    {
      const st = await handle.stat();
      if (st.size === 0) return false;
      const readLen = Math.min(st.size, 64 * 1024);
      const buf = Buffer.alloc(readLen);
      await handle.read(buf, 0, readLen, st.size - readLen);
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i--)
      {
        const line = lines[i]?.trim();
        if (!line || !line.startsWith("{") || !line.endsWith("}")) continue;
        try
        {
          const entry = JSON.parse(line) as {
            type?: string;
            tool_calls?: unknown[];
          };
          if (entry.type === "PLANNER_RESPONSE")
          {
            const hasTools = Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0;
            return !hasTools;
          }
        }
        catch
        {
          // Ignore partial head line when reading from tail offset.
        }
      }
      return false;
    }
    finally
    {
      await handle.close();
    }
  }
  catch
  {
    // If transcript cannot be inspected, fail conservatively (do not spam mid-turn).
    return false;
  }
}

function formatTurnSummaryMarkdown(summary: UnreportedConversationSummary): string
{
  const totalFiles = summary.files.length;
  const totalAdd = summary.files.reduce((acc, f) => acc + f.addedLines, 0);
  const totalDel = summary.files.reduce((acc, f) => acc + f.deletedLines, 0);
  const batchNote =
    summary.totalBatchCount > 1 ? ` · 合并 ${summary.totalBatchCount} 批` : "";

  const lines: string[] = [
    `> **本对话已修改 ${totalFiles} 个文件** (\`+${totalAdd} -${totalDel}\`${batchNote}) — [Review Changes](sidecar://agy-fast/review/)`,
    ">",
  ];

  const maxListed = 15;
  for (const f of summary.files.slice(0, maxListed))
  {
    const kindTag = f.created ? "`NEW`" : "`MOD`";
    const sourceTag =
      f.source === "mixed"
        ? " *(fast+native)*"
        : f.source === "native"
          ? " *(native)*"
          : "";
    const countTag = f.editCount > 1 ? ` ×${f.editCount}` : "";
    const delta = `\`+${f.addedLines} -${f.deletedLines}\``;
    lines.push(`> - ${kindTag} [${f.relPath}](${toFileLinkUri(f.absPath)}) ${delta}${countTag}${sourceTag}`);
  }
  if (summary.files.length > maxListed)
  {
    lines.push(`> - *…其余 ${summary.files.length - maxListed} 个文件请在 Review 面板查看*`);
  }

  return lines.join("\n");
}

function resolveEffectiveWorkspace(
  argCwd: string,
  payloadCwd: string,
  workspacePaths: string[],
  targetPaths: string[],
): string
{
  if (argCwd && path.isAbsolute(argCwd)) return argCwd;
  // Prefer the workspace root that actually contains the edited target file.
  for (const ws of workspacePaths)
  {
    if (!ws || !path.isAbsolute(ws)) continue;
    const normWs = (process.platform === "win32" || process.platform === "darwin" ? ws.toLowerCase() : ws).replace(/[\\/]+$/, "");
    for (const tp of targetPaths)
    {
      const normTp = process.platform === "win32" || process.platform === "darwin" ? tp.toLowerCase() : tp;
      if (normTp.startsWith(normWs + path.sep) || normTp.startsWith(normWs + "/"))
      {
        return ws;
      }
    }
  }
  if (payloadCwd && path.isAbsolute(payloadCwd)) return payloadCwd;
  const firstWs = workspacePaths.find((w) => w && path.isAbsolute(w));
  return firstWs ?? "";
}

async function handlePreToolUse(payload: HookPayload): Promise<void>
{
  const toolCall = payload.toolCall ?? payload.tool_call;
  const toolName = typeof toolCall?.name === "string" ? toolCall.name : "";
  if (!NATIVE_WRITE_TOOLS.has(toolName))
  {
    writeAndExit("{}\n");
    return;
  }
  const toolCallId = typeof toolCall?.id === "string" ? toolCall.id.trim() : "";
  const toolArgs =
    toolCall?.args && typeof toolCall.args === "object" && !Array.isArray(toolCall.args)
      ? toolCall.args
      : {};
  const payloadCwd = typeof payload.cwd === "string" ? payload.cwd.trim() : "";
  const rawWs = Array.isArray(payload.workspacePaths)
    ? payload.workspacePaths
    : Array.isArray(payload.workspace_paths)
      ? payload.workspace_paths
      : [];
  const baseCwd = payloadCwd || (typeof rawWs[0] === "string" ? rawWs[0].trim() : "");
  const targetPaths = extractNativeTargetPaths(toolArgs, baseCwd);

  if (toolCallId && targetPaths.length > 0)
  {
    await stageNativeEditSnapshot({
      toolCallId,
      filePaths: targetPaths,
      env: process.env,
    });
  }
  // Emit empty {} so host keeps its standard permission policy untouched.
  writeAndExit("{}\n");
}

async function handlePostToolUse(payload: HookPayload): Promise<void>
{
  const conversationId =
    (typeof payload.conversationId === "string" ? payload.conversationId : "") ||
    (typeof payload.conversation_id === "string" ? payload.conversation_id : "");

  if (!conversationId.trim())
  {
    writeAndExit("{}\n");
    return;
  }

  const lastUserInput =
    (typeof payload.lastUserInput === "string" ? payload.lastUserInput : "") ||
    (typeof payload.last_user_input === "string" ? payload.last_user_input : "");

  const toolCall = payload.toolCall ?? payload.tool_call;
  const toolName = typeof toolCall?.name === "string" ? toolCall.name : "";
  const toolCallId = typeof toolCall?.id === "string" ? toolCall.id.trim() : "";
  let toolArgs =
    toolCall?.args && typeof toolCall.args === "object" && !Array.isArray(toolCall.args)
      ? toolCall.args
      : {};

  const rawWorkspacePaths = (Array.isArray(payload.workspacePaths)
    ? payload.workspacePaths
    : Array.isArray(payload.workspace_paths)
      ? payload.workspace_paths
      : []
  ).filter((p): p is string => typeof p === "string" && p.trim().length > 0);
  const payloadCwd = typeof payload.cwd === "string" && payload.cwd.trim() ? payload.cwd.trim() : "";

  // Branch A: Native edit_file / write_file unification.
  if (NATIVE_WRITE_TOOLS.has(toolName))
  {
    if (payload.error && payload.error.trim())
    {
      writeAndExit("{}\n");
      return;
    }
    const baseCwd = payloadCwd || rawWorkspacePaths[0] || "";
    const targetPaths = extractNativeTargetPaths(toolArgs, baseCwd);
    const effectiveWorkspace = resolveEffectiveWorkspace("", payloadCwd, rawWorkspacePaths, targetPaths);
    if (effectiveWorkspace)
    {
      await commitNativeEditSnapshot({
        toolCallId,
        workspacePath: effectiveWorkspace,
        conversationId: conversationId.trim(),
        ...(lastUserInput.trim() ? { lastUserInput: lastUserInput.trim() } : {}),
        toolName,
        fallbackPaths: targetPaths,
        env: process.env,
      });
    }
    writeAndExit("{}\n");
    return;
  }

  // Branch B: agy-fast apply_edits authoritative conversation binding.
  if (toolName === "call_mcp_tool")
  {
    const innerTool = typeof toolArgs.ToolName === "string" ? toolArgs.ToolName : "";
    if (innerTool !== "apply_edits")
    {
      writeAndExit("{}\n");
      return;
    }
    if (toolArgs.Arguments && typeof toolArgs.Arguments === "object" && !Array.isArray(toolArgs.Arguments))
    {
      toolArgs = toolArgs.Arguments as Record<string, unknown>;
    }
  }
  else if (toolName && !toolName.includes("apply_edits") && toolName !== "mcp_tool")
  {
    writeAndExit("{}\n");
    return;
  }

  const argCwd = typeof toolArgs.cwd === "string" && toolArgs.cwd.trim() ? toolArgs.cwd.trim() : "";
  const targetPaths = extractEditTargetPaths(toolArgs.edits);
  const effectiveWorkspace = resolveEffectiveWorkspace(
    argCwd,
    payloadCwd,
    rawWorkspacePaths,
    targetPaths,
  );

  if (effectiveWorkspace)
  {
    await bindLatestBatchToConversation({
      workspacePath: effectiveWorkspace,
      conversationId: conversationId.trim(),
      ...(lastUserInput.trim() ? { lastUserInput: lastUserInput.trim() } : {}),
      targetPaths,
      ...(toolCallId ? { hookCallId: toolCallId } : {}),
      env: process.env,
    });
  }
  else
  {
    await recordActiveConversationContext({
      conversationId: conversationId.trim(),
      ...(lastUserInput.trim() ? { lastUserInput: lastUserInput.trim() } : {}),
      cwd: payloadCwd || undefined,
      workspacePaths: rawWorkspacePaths,
      env: process.env,
    });
  }

  writeAndExit("{}\n");
}

async function handlePostInvocation(payload: HookPayload): Promise<void>
{
  const conversationId =
    (typeof payload.conversationId === "string" ? payload.conversationId : "") ||
    (typeof payload.conversation_id === "string" ? payload.conversation_id : "");
  if (!conversationId.trim())
  {
    writeAndExit("{}\n");
    return;
  }

  const transcriptPath =
    (typeof payload.transcriptPath === "string" ? payload.transcriptPath : "") ||
    (typeof payload.transcript_path === "string" ? payload.transcript_path : "");

  // Only emit the modified-files card when the model has finished replying (no pending tool_calls).
  const turnFinished = await isTurnFinalizedInTranscript(transcriptPath);
  if (!turnFinished)
  {
    writeAndExit("{}\n");
    return;
  }

  const rawWorkspacePaths = (Array.isArray(payload.workspacePaths)
    ? payload.workspacePaths
    : Array.isArray(payload.workspace_paths)
      ? payload.workspace_paths
      : []
  ).filter((p): p is string => typeof p === "string" && p.trim().length > 0);
  const payloadCwd = typeof payload.cwd === "string" ? payload.cwd.trim() : "";

  const summary = await consumeUnreportedConversationSummary({
    conversationId: conversationId.trim(),
    ...(payloadCwd ? { cwd: payloadCwd } : {}),
    workspacePaths: rawWorkspacePaths,
    env: process.env,
  });

  if (!summary)
  {
    writeAndExit("{}\n");
    return;
  }

  const markdown = formatTurnSummaryMarkdown(summary);
  // Render inline to user with empty systemMessage so it costs 0 model tokens.
  const response = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: "",
          metadata: {
            user_markdown: markdown,
          },
        },
      },
    ],
  };
  writeAndExit(`${JSON.stringify(response)}\n`);
}

async function main(): Promise<void>
{
  try
  {
    if (process.env.AGY_FAST_REVIEW_APP === "0")
    {
      writeAndExit("{}\n");
      return;
    }

    const raw = (await readStdin()).trim();
    if (!raw)
    {
      writeAndExit("{}\n");
      return;
    }

    const payload = JSON.parse(raw) as HookPayload;
    const eventName =
      (typeof payload.hookEventName === "string" ? payload.hookEventName : "") ||
      (typeof payload.hook_event_name === "string" ? payload.hook_event_name : "");

    if (eventName === "PreToolUse")
    {
      await handlePreToolUse(payload);
      return;
    }
    if (eventName === "PostInvocation")
    {
      await handlePostInvocation(payload);
      return;
    }
    await handlePostToolUse(payload);
  }
  catch
  {
    // Always fail open so tool/turn execution is never disrupted.
    writeAndExit("{}\n");
  }
}

void main();
