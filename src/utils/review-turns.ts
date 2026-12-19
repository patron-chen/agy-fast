import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TranscriptStep } from "../benchmark-core.js";
import type { BatchRecord } from "./review-store.js";

export interface TurnStart
{
  timestamp: number;
  prompt?: string;
}

// ask_question normally stays inside the running loop. A plain-text question can
// also leave the agent idle while it waits for the user's answer.
function awaitsAnswer(step: TranscriptStep): boolean
{
  if (step.tool_calls?.some((call) => call.name === "ask_question")) return true;
  const text = step.content?.trim() ?? "";
  return /[?？]$/.test(text) && !text.includes("sidecar://agy-fast/review/");
}

export async function readTurnTimeline(file?: string)
{
  const starts: TurnStart[] = [];
  let waiting = false;
  let canStart = true;
  const raw = file ? await fs.readFile(file, "utf8").catch(() => "") : "";
  for (const line of raw.split("\n"))
  {
    if (!line.includes("USER_INPUT") && !line.includes("PLANNER_RESPONSE")) continue;
    try
    {
      const step = JSON.parse(line) as TranscriptStep;
      if (step.type === "PLANNER_RESPONSE")
      {
        waiting = awaitsAnswer(step);
        canStart = !waiting && step.status === "DONE" && !step.tool_calls?.length && Boolean(step.content?.trim());
      }
      else if (step.type === "USER_INPUT")
      {
        // Only a fresh request after a completed response starts a new group.
        // Keep steering, tool results and replies to questions in the same turn.
        const timestamp = Date.parse(step.created_at ?? "");
        if (canStart && Number.isFinite(timestamp))
        {
          const prompt = step.content?.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)?.[1]?.trim();
          starts.push({ timestamp, prompt: prompt?.slice(0, 240) });
        }
        waiting = false;
        canStart = false;
      }
    }
    catch
    {
      // The host may still be appending the last line.
    }
  }
  return { starts, waiting };
}

export async function legacyTurnStarts(conversationId: string, env: NodeJS.ProcessEnv): Promise<TurnStart[]>
{
  if (conversationId === "default" || !/^[\w-]+$/.test(conversationId)) return [];
  const home = env.GEMINI_HOME || path.join(os.homedir(), ".gemini");
  for (const client of ["antigravity", "antigravity-ide", "antigravity-cli"])
  {
    const file = path.join(home, client, "brain", conversationId, ".system_generated", "logs", "transcript.jsonl");
    const { starts } = await readTurnTimeline(file);
    if (starts.length) return starts;
  }
  return [];
}

// Read-time reconstruction only. Never rewrite a user's cache just to open Review.
export async function groupLegacyBatches(batches: BatchRecord[], env: NodeJS.ProcessEnv): Promise<void>
{
  const legacy = new Map<string, BatchRecord[]>();
  for (const batch of batches)
  {
    if (batch.turnId) continue;
    const cid = batch.conversationId || "default";
    const group = legacy.get(cid) ?? [];
    group.push(batch);
    legacy.set(cid, group);
  }
  for (const [cid, group] of legacy)
  {
    const starts = group.length > 1 ? await legacyTurnStarts(cid, env) : [];
    let turnId = group[0]!.batchId;
    let index = -1;
    for (const batch of group)
    {
      while (index + 1 < starts.length && starts[index + 1]!.timestamp <= batch.timestamp)
      {
        index++;
        turnId = batch.batchId;
      }
      batch.turnId = turnId;
      const prompt = starts[index]?.prompt;
      if (prompt) batch.userPrompt = prompt;
    }
  }
}
