import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps/app-with-deps";
import { z } from "zod";
import {
  detectLanguageFamily,
  escapeHtml,
  highlightCodeLine,
  pathToFileUri,
} from "./highlight.js";
import {
  clampFilePaneWidth,
  DEFAULT_FILE_PANE_WIDTH,
  KEYBOARD_RESIZE_STEP,
  loadLayoutPrefs,
  MIN_FILE_PANE_WIDTH,
  resolveDragLayout,
  saveLayoutPrefs,
  type StorageLike,
} from "./layout.js";

interface WorkspaceSummary
{
  workspaceId: string;
  workspacePath: string;
  updatedAt: number;
  pendingCount: number;
  reviewedCount: number;
  acceptedCount: number;
  commentCount: number;
  batchCount: number;
}

interface WorkspaceFileSummary
{
  relPath: string;
  absPath: string;
  status: "pending" | "accepted" | "reverted";
  reviewed: boolean;
  created: boolean;
  external?: boolean;
  source?: "fast" | "native" | "mixed";
  externallyModified: boolean;
  deletedOnDisk: boolean;
  addedLines: number;
  deletedLines: number;
  editCount: number;
  lastTouchedAt: number;
  commentCount: number;
}

interface ConversationFileSummary
{
  relPath: string;
  absPath: string;
  status: "pending" | "accepted" | "reverted";
  reviewed: boolean;
  created: boolean;
  external?: boolean;
  source?: "fast" | "native" | "mixed";
  externallyModified: boolean;
  deletedOnDisk: boolean;
  isLiveLatest: boolean;
  addedLines: number;
  deletedLines: number;
  editCount: number;
  lastTouchedAt: number;
  commentCount: number;
}

interface ReviewSummary
{
  title: string;
  startedAt: number;
  updatedAt: number;
  batchCount: number;
  batchIds: string[];
  fileCount: number;
  pendingCount: number;
  reviewedCount: number;
  files: ConversationFileSummary[];
}

interface TurnSummary extends ReviewSummary
{
  turnId: string;
}

interface ConversationSummary extends ReviewSummary
{
  conversationId: string;
  turns: TurnSummary[];
}

interface ReviewComment
{
  id: string;
  conversationId?: string;
  turnId?: string;
  batchId?: string;
  afterBlob?: string;
  archived?: "sent" | "accepted" | "reverted" | "legacy";
  relPath: string;
  side: "new" | "old" | "file";
  line: number | null;
  endLine: number | null;
  snippet: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

interface WorkspaceStateView
{
  workspaceId: string;
  workspacePath: string;
  updatedAt: number;
  files: WorkspaceFileSummary[];
  conversations: ConversationSummary[];
  comments: ReviewComment[];
}

interface DiffLine
{
  type: "context" | "add" | "del";
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

interface DiffHunk
{
  index: number;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  header: string;
  lines: DiffLine[];
}

interface FileDiffResult
{
  workspaceId: string;
  workspacePath: string;
  relPath: string;
  absPath: string;
  mode: "conversation" | "cumulative" | "batch";
  batchId?: string;
  conversationId?: string;
  turnId?: string;
  isLiveLatest?: boolean;
  version: string;
  commentId?: string;
  limited?: boolean;
  otherSources?: boolean;
  multipleTurns?: boolean;
  incompleteHistory?: boolean;
  interveningEdits?: boolean;
  beforeUnknown?: boolean;
  revertBlocked?: string;
  status: "pending" | "accepted" | "reverted";
  reviewed: boolean;
  created: boolean;
  external?: boolean;
  deletedOnDisk: boolean;
  externallyModified: boolean;
  isBinary: boolean;
  unchanged: boolean;
  truncated: boolean;
  addedLines: number;
  deletedLines: number;
  oldTotalLines: number;
  newTotalLines: number;
  hunks: DiffHunk[];
  comments: ReviewComment[];
}

interface CommentDraft
{
  version: string;
  id?: string;
  relPath: string;
  side: "new" | "old" | "file";
  line: number | null;
  snippet: string;
  body: string;
}

interface UiState
{
  mode: "mcp-app" | "sidecar";
  connected: boolean;
  loading: boolean;
  canSendMessage: boolean;
  canUpdateContext: boolean;
  canOpenOriginal: boolean;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  workspaceState: WorkspaceStateView | null;
  activeConversationId: string | null;
  pinnedTurnId: string | null;
  fileFilter: "pending" | "all" | "resolved";
  filePaneWidth: number;
  filePaneCollapsed: boolean;
  selectedRelPath: string | null;
  diffLayout: "unified" | "split";
  activeDiff: FileDiffResult | null;
  diffLoading: boolean;
  toast: { kind: "info" | "ok" | "warn" | "err"; text: string } | null;
  acceptPreview: { workspaceId: string; conversationId?: string; turnId?: string; files: FileDiffResult[] } | null;
  historyView: "current" | "detached" | null;
  armedAction: string | null; // Two-click safety confirmation key
  commentDraft: CommentDraft | null;
  trayExpanded: boolean;
}

const host = window as Window & {
  __AGY_REVIEW_MODE__?: string;
  __ANTIGRAVITY_SIDECAR_SEARCH__?: string;
  sidecar?: { conversationId?: string; fetch?: typeof fetch };
};
const isSidecarMode = host.__AGY_REVIEW_MODE__ === "sidecar";

function sidecarFetch(url: string, options?: RequestInit): Promise<Response>
{
  return host.sidecar?.fetch ? host.sidecar.fetch(url, options) : fetch(url, options);
}

function getSafeStorage(): StorageLike | null
{
  try
  {
    return window.localStorage;
  }
  catch
  {
    return null;
  }
}

const initialLayout = loadLayoutPrefs(getSafeStorage());

const state: UiState = {
  mode: isSidecarMode ? "sidecar" : "mcp-app",
  connected: false,
  loading: true,
  canSendMessage: false,
  canUpdateContext: false,
  canOpenOriginal: !isSidecarMode,
  workspaces: [],
  activeWorkspaceId: null,
  workspaceState: null,
  activeConversationId: null,
  pinnedTurnId: null,
  fileFilter: "pending",
  filePaneWidth: initialLayout.filePaneWidth,
  filePaneCollapsed: initialLayout.filePaneCollapsed,
  selectedRelPath: null,
  diffLayout: "unified",
  activeDiff: null,
  diffLoading: false,
  toast: null,
  acceptPreview: null,
  historyView: null,
  armedAction: null,
  commentDraft: null,
  trayExpanded: false,
};

let armedTimer: number | null = null;
let toastTimer: number | null = null;
let postBindRecheckTimer: number | null = null;
let liveSyncTimer: number | null = null;
let syncInFlight = false;
let isResizingPane = false;
let userPinnedWorkspace = false;
let userPinnedConversation = false;
let lastSidecarBatchId: string | undefined;
let missingReviewLink = false;

function persistLayoutPrefs(): void
{
  saveLayoutPrefs(
    {
      filePaneWidth: state.filePaneWidth,
      filePaneCollapsed: state.filePaneCollapsed,
    },
    getSafeStorage(),
  );
}

function getMainBodyWidth(): number
{
  const mainBody = document.getElementById("main-body");
  if (mainBody && mainBody.clientWidth > 0)
  {
    return mainBody.clientWidth;
  }
  return window.innerWidth || 0;
}

function getEffectiveFilePaneWidth(): number
{
  return clampFilePaneWidth(state.filePaneWidth, getMainBodyWidth());
}

function applyEffectiveWidthToDom(): void
{
  const mainBody = document.getElementById("main-body");
  if (!mainBody || state.filePaneCollapsed)
  {
    return;
  }
  const effective = clampFilePaneWidth(state.filePaneWidth, mainBody.clientWidth);
  mainBody.style.setProperty("--file-pane-width", `${effective}px`);
  const resizer = document.getElementById("pane-resizer");
  if (resizer)
  {
    resizer.setAttribute("aria-valuenow", String(effective));
  }
}

const app = isSidecarMode
  ? null
  : new App({ name: "agy-fast-review", version: "0.3.5" }, {});

function setToast(kind: "info" | "ok" | "warn" | "err", text: string, durationMs = 4000): void
{
  state.toast = { kind, text };
  if (toastTimer !== null)
  {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (durationMs > 0)
  {
    toastTimer = window.setTimeout(() =>
    {
      state.toast = null;
      render();
    }, durationMs);
  }
  render();
}

function armAction(key: string): void
{
  state.armedAction = key;
  if (armedTimer !== null)
  {
    window.clearTimeout(armedTimer);
  }
  armedTimer = window.setTimeout(() =>
  {
    if (state.armedAction === key)
    {
      state.armedAction = null;
      render();
    }
  }, 3800);
  render();
}

function clearArmedAction(): void
{
  state.armedAction = null;
  if (armedTimer !== null)
  {
    window.clearTimeout(armedTimer);
    armedTimer = null;
  }
}

function applyThemeContext(ctx: ReturnType<App["getHostContext"]>): void
{
  if (!ctx) return;
  if (ctx.theme)
  {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute("data-theme", ctx.theme);
  }
  if (ctx.styles?.variables)
  {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.styles?.css?.fonts)
  {
    applyHostFonts(ctx.styles.css.fonts);
  }
}

async function callServer<T>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T | null>
{
  if (isSidecarMode)
  {
    try
    {
      const resp = await sidecarFetch("/api/rpc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: name, args }),
      });
      const json = (await resp.json()) as Record<string, unknown>;
      if (!resp.ok || typeof json.error === "string")
      {
        setToast("err", typeof json.error === "string" ? json.error : `RPC ${name} failed`);
        return null;
      }
      return json as T;
    }
    catch (err)
    {
      setToast("err", `${name}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  try
  {
    const res = await app!.callServerTool({ name, arguments: args });
    if (res.isError)
    {
      const errText =
        res.content?.find((c): c is { type: "text"; text: string } => c.type === "text")?.text ??
        `Tool ${name} failed`;
      setToast("err", errText);
      return null;
    }
    if (res.structuredContent && typeof res.structuredContent === "object")
    {
      return res.structuredContent as T;
    }
    const textBlock = res.content?.find(
      (c): c is { type: "text"; text: string } => c.type === "text",
    );
    if (textBlock?.text)
    {
      try
      {
        return JSON.parse(textBlock.text) as T;
      }
      catch
      {
        return null;
      }
    }
    return null;
  }
  catch (err)
  {
    setToast("err", `${name}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function shortWorkspaceName(wsPath: string): string
{
  const norm = wsPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = norm.split("/");
  return parts[parts.length - 1] || norm;
}

function formatTimeShort(ts: number): string
{
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function splitRelPath(relPath: string): { base: string; dir: string }
{
  const idx = relPath.lastIndexOf("/");
  if (idx < 0) return { base: relPath, dir: "" };
  return { base: relPath.slice(idx + 1), dir: relPath.slice(0, idx) };
}

function getActiveConversation(): ConversationSummary | null
{
  const ws = state.workspaceState;
  if (!ws || !ws.conversations || ws.conversations.length === 0) return null;
  return (
    ws.conversations.find((c) => c.conversationId === state.activeConversationId) ??
    ws.conversations[0] ??
    null
  );
}

function getActiveTurn(): TurnSummary | undefined
{
  const turns = getActiveConversation()?.turns;
  if (state.pinnedTurnId === "all" && turns && turns.length > 1) return undefined;
  return turns?.find((t) => t.turnId === state.pinnedTurnId) ?? turns?.[0];
}

function getConversationScope(): ReviewSummary | null
{
  return getActiveTurn() ?? getActiveConversation();
}

function selectedScope(): { conversationId?: string; turnId?: string }
{
  if (!state.activeConversationId) return {};
  return { conversationId: state.activeConversationId, turnId: getActiveTurn()?.turnId };
}

function getVisibleFiles(): ConversationFileSummary[]
{
  const conv = getConversationScope();
  if (!conv) return [];
  return conv.files.filter((f) =>
  {
    if (state.fileFilter === "pending") return f.status === "pending";
    if (state.fileFilter === "resolved") return f.status !== "pending";
    return true;
  });
}

async function loadWorkspaces(
  preferredWorkspaceId?: string,
  preferredRelPath?: string,
  preferredConversationId?: string,
): Promise<void>
{
  state.loading = true;
  render();

  const data = await callServer<{ workspaces: WorkspaceSummary[] }>("review_list_workspaces");
  state.workspaces = data?.workspaces ?? [];
  state.loading = false;

  let nextWsId = preferredWorkspaceId ?? state.activeWorkspaceId;
  if (!nextWsId || !state.workspaces.some((w) => w.workspaceId === nextWsId))
  {
    nextWsId = state.workspaces[0]?.workspaceId ?? null;
  }
  state.activeWorkspaceId = nextWsId;

  if (nextWsId)
  {
    await loadWorkspaceState(nextWsId, preferredRelPath, preferredConversationId);
  }
  else
  {
    state.workspaceState = null;
    state.selectedRelPath = null;
    state.activeDiff = null;
    render();
  }
}

async function loadWorkspaceState(
  workspaceId: string,
  preferredRelPath?: string,
  preferredConversationId?: string,
): Promise<void>
{
  const data = await callServer<{ state: WorkspaceStateView | null }>("review_get_state", {
    workspaceId,
  });
  state.workspaceState = data?.state ?? null;

  if (!state.workspaceState)
  {
    state.selectedRelPath = null;
    state.activeDiff = null;
    render();
    return;
  }

  // Keep workspace summary counts fresh in dropdown.
  const pendingCount = state.workspaceState.files.filter((f) => f.status === "pending").length;
  const idx = state.workspaces.findIndex((w) => w.workspaceId === workspaceId);
  if (idx >= 0)
  {
    state.workspaces[idx]!.pendingCount = pendingCount;
    state.workspaces[idx]!.commentCount = state.workspaceState.comments.filter((c) => !c.archived).length;
  }

  const convList = state.workspaceState.conversations ?? [];
  let nextConvId = preferredConversationId ?? state.activeConversationId;
  if (!nextConvId || !convList.some((c) => c.conversationId === nextConvId))
  {
    nextConvId = convList[0]?.conversationId ?? null;
  }
  if (nextConvId !== state.activeConversationId)
  {
    state.pinnedTurnId = null;
    state.historyView = null;
  }
  state.activeConversationId = nextConvId;
  const turns = getActiveConversation()?.turns ?? [];
  if (state.pinnedTurnId && (state.pinnedTurnId === "all"
    ? turns.length < 2
    : !turns.some((t) => t.turnId === state.pinnedTurnId)))
  {
    state.pinnedTurnId = null;
  }

  // Auto-switch filter if pending is empty in current scope but resolved files exist.
  const activeScopeFiles = getConversationScope()?.files ?? [];
  const activeScopePending = activeScopeFiles.filter((f) => f.status === "pending").length;
  if (state.fileFilter === "pending" && activeScopePending === 0 && activeScopeFiles.length > 0)
  {
    state.fileFilter = "all";
  }

  const visible = getVisibleFiles();
  let nextRel = preferredRelPath ?? state.selectedRelPath;
  if (!nextRel || !visible.some((f) => f.relPath === nextRel))
  {
    nextRel = visible[0]?.relPath ?? null;
  }
  state.selectedRelPath = nextRel;

  await loadSelectedDiff();
}

async function loadSelectedDiff(commentId?: string): Promise<void>
{
  const { activeWorkspaceId: workspaceId, selectedRelPath: relPath, activeDiff } = state;
  if (!workspaceId || !relPath)
  {
    state.activeDiff = null;
    state.diffLoading = false;
    render();
    return;
  }

  const mode = "conversation" as const;
  const { conversationId, turnId } = selectedScope();
  // Leave the current diff visible until fresh data for the same selection is ready.
  const sameDiff =
    activeDiff?.workspaceId === workspaceId &&
    activeDiff.relPath === relPath &&
    activeDiff.mode === mode && activeDiff.commentId === commentId &&
    activeDiff.conversationId === conversationId &&
    activeDiff.turnId === turnId;
  if (!sameDiff)
  {
    state.acceptPreview = null;
    state.commentDraft = null;
    clearArmedAction();
    state.diffLoading = true;
    render();
  }

  const data = await callServer<{ diff: FileDiffResult | null }>("review_get_diff", {
    workspaceId, relPath, mode, conversationId, turnId, commentId, contextLines: 3,
  });
  if (workspaceId !== state.activeWorkspaceId || relPath !== state.selectedRelPath ||
      conversationId !== selectedScope().conversationId || turnId !== selectedScope().turnId) return;
  if (data?.diff?.version !== activeDiff?.version) clearArmedAction();
  state.activeDiff = data?.diff ?? null;
  state.diffLoading = false;
  render(sameDiff);
}

async function openOriginalFile(absPath: string): Promise<void>
{
  if (!app)
  {
    setToast("info", `文件路径：${absPath}`);
    return;
  }
  const uri = pathToFileUri(absPath);
  try
  {
    const res = await app.request(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: { tabType: "fileView", uri },
      },
      z.object({ isError: z.boolean().optional() }).passthrough(),
    );
    if (res?.isError)
    {
      setToast("warn", "当前视图无法打开原文件标签页（全局视图无侧边栏）。");
    }
  }
  catch
  {
    setToast("warn", "当前宿主环境不支持 toggle-aux-pane 打开原文件。");
  }
}

async function handleToggleReviewed(relPath: string, reviewed: boolean): Promise<void>
{
  if (!state.activeWorkspaceId) return;
  const res = await callServer<{ ok: boolean }>("review_set_reviewed", {
    workspaceId: state.activeWorkspaceId,
    ...selectedScope(),
    relPath,
    reviewed,
  });
  if (res?.ok)
  {
    await loadWorkspaceState(state.activeWorkspaceId, state.selectedRelPath ?? undefined);
  }
}

async function handleAccept(relPaths: string[]): Promise<void>
{
  const workspaceId = state.activeWorkspaceId;
  if (!workspaceId) return;
  const scope = selectedScope();
  const files: FileDiffResult[] = [];
  for (const relPath of relPaths)
  {
    // A turn is a file selector. Accept always confirms that file's full pending diff.
    const result = await callServer<{ diff: FileDiffResult | null }>("review_get_diff", {
      workspaceId, relPath, ...scope, mode: "cumulative",
    });
    if (!result?.diff)
    {
      setToast("warn", "无法读取待审差异，请刷新后重试。");
      return;
    }
    files.push(result.diff);
  }
  const active = selectedScope();
  if (workspaceId !== state.activeWorkspaceId || active.conversationId !== scope.conversationId ||
      active.turnId !== scope.turnId) return;
  clearArmedAction();
  state.acceptPreview = { workspaceId, ...scope, files };
  render();
}

async function confirmAccept(): Promise<void>
{
  const preview = state.acceptPreview;
  if (!preview) return;
  state.acceptPreview = null;
  const { files, ...scope } = preview;
  const res = await callServer<{
    ok: boolean; acceptedCount: number; accepted: string[]; skipped: Array<{ relPath: string; reason: string }>;
  }>("review_accept", {
    ...scope,
    relPaths: files.map((f) => f.relPath),
    versions: Object.fromEntries(files.map((f) => [f.relPath, f.version])),
  });
  if (!res?.ok)
  {
    setToast("err", "未能确认修改，请重新预览。");
    return;
  }
  await loadWorkspaces(preview.workspaceId);
  const accepted = res.accepted.length ? "（" + res.accepted.join("、") + "）" : "";
  const details = res.skipped.map((f) => f.relPath + "（" + f.reason + "）").join("、");
  setToast(res.skipped.length ? "warn" : "ok",
    `已接受 ${res.acceptedCount} 个文件${accepted}` + (details ? `，跳过 ${res.skipped.length} 个，请重新审阅：${details}` : "。"),
    details ? 12000 : 5000);
}

function renderAcceptPreview(files: FileDiffResult[]): string
{
  const items = files.map((diff) =>
  {
    const notices = [
      diff.multipleTurns && "包含多个轮次的待审修改",
      diff.otherSources && "包含其他会话的修改",
      diff.incompleteHistory && "部分历史已清理，按待审基线预览",
      (diff.externallyModified || diff.interveningEdits) && "包含外部修改或未追踪的内容变化",
      diff.beforeUnknown && "缺少改前快照，仅显示当前内容",
      !diff.isLiveLatest && "范围已变化，将跳过",
      diff.deletedOnDisk && "磁盘文件不可用，将跳过",
      diff.truncated && "大文件按整块展示",
    ].filter(Boolean).join(" · ");
    const rows = diff.hunks.map((h) =>
    {
      const lines = h.lines.map((l) =>
      {
        const sign = l.type === "add" ? "+" : l.type === "del" ? "-" : " ";
        return `<div class="preview-${l.type}">${sign} ${escapeHtml(l.content)}</div>`;
      });
      return `<div class="preview-header">${escapeHtml(h.header)}</div>${lines.join("")}`;
    }).join("");
    const empty = diff.isBinary ? "二进制内容" : diff.unchanged ? "内容一致" : "无文本行差异";
    return `<details open class="preview-file">
      <summary>${escapeHtml(diff.relPath)} <span>+${diff.addedLines} −${diff.deletedLines}</span></summary>
      ${notices ? `<div class="conflict-box">${notices}</div>` : ""}
      <div class="preview-lines">${rows || empty}</div></details>`;
  });
  return `<div class="diff-pane">
    <div class="diff-header">
      <strong>确认接受 · ${files.length} 个文件</strong>
      <span>以下为每个文件的全部待审修改，可能包含之前的轮次。确认后将更新撤销基准。</span>
    </div>
    <div class="diff-scroll">${items.join("")}</div>
    <div class="preview-actions">
      <button class="btn" data-action="cancel-accept">取消</button>
      <button class="btn btn-ok" data-action="confirm-accept">确认接受全部预览</button>
    </div>
  </div>`;
}

async function handleRevertFile(): Promise<void>
{
  const diff = state.activeDiff;
  if (!diff || diff.revertBlocked) return;
  clearArmedAction();
  const res = await callServer<{ ok: boolean; message: string }>("review_revert_file", {
    workspaceId: diff.workspaceId, relPath: diff.relPath,
    conversationId: diff.conversationId, turnId: diff.turnId, expectedVersion: diff.version,
  });
  if (!res) return;
  await loadWorkspaces(diff.workspaceId);
  setToast(res.ok ? "ok" : "warn", res.message);
}

async function handleRevertHunk(hunkIndex: number, expectedHeader: string): Promise<void>
{
  if (!state.activeWorkspaceId || !state.selectedRelPath) return;
  clearArmedAction();
  const res = await callServer<{
    ok: boolean;
    conflict?: boolean;
    message: string;
  }>("review_revert_hunk", {
    workspaceId: state.activeWorkspaceId,
    relPath: state.selectedRelPath,
    hunkIndex,
    expectedHeader,
    expectedVersion: state.activeDiff?.version,
    ...selectedScope(),
    contextLines: 3,
  });
  if (!res) return;
  if (res.ok)
  {
    setToast("ok", res.message);
    await loadWorkspaceState(state.activeWorkspaceId, state.selectedRelPath);
  }
  else
  {
    setToast(res.conflict ? "warn" : "err", res.message);
    await loadSelectedDiff();
  }
}

async function handleSaveComment(): Promise<void>
{
  if (!state.activeWorkspaceId || !state.commentDraft) return;
  const draft = state.commentDraft;
  const body = draft.body.trim();
  if (!body)
  {
    setToast("warn", "批注内容不能为空。");
    return;
  }
  const res = await callServer<{ ok: boolean; message?: string }>("review_comment_upsert", {
    workspaceId: state.activeWorkspaceId,
    ...selectedScope(),
    expectedVersion: draft.version,
    ...(draft.id ? { id: draft.id } : {}),
    relPath: draft.relPath,
    side: draft.side,
    line: draft.line,
    snippet: draft.snippet,
    body,
  });
  if (res?.ok)
  {
    state.commentDraft = null;
    setToast("ok", "批注已保存。");
    await loadWorkspaceState(state.activeWorkspaceId, state.selectedRelPath ?? undefined);
  }
  else if (res?.message)
  {
    setToast("err", res.message);
  }
}

function scopedComments(history = false): ReviewComment[]
{
  const { conversationId, turnId } = selectedScope();
  return (state.workspaceState?.comments ?? []).filter((c) =>
  {
    if (Boolean(c.archived) !== history) return false;
    if (!c.conversationId || c.conversationId !== conversationId) return false;
    return !turnId || c.turnId === turnId;
  });
}

// Unowned notes and notes from cleaned records have their own manual history view.
function detachedHistory(): ReviewComment[]
{
  const conversations = state.workspaceState?.conversations ?? [];
  return (state.workspaceState?.comments ?? []).filter((c) => c.archived &&
    !conversations.some((conv) => conv.conversationId === c.conversationId &&
      conv.turns.some((turn) => turn.turnId === c.turnId)));
}

async function updateComments(commentIds: string[], archiveSent = false, workspaceId = state.activeWorkspaceId): Promise<boolean>
{
  if (!workspaceId || !commentIds.length) return false;
  const res = await callServer<{ ok: boolean }>("review_comment_delete", {
    workspaceId, commentIds, archiveSent,
  });
  if (res?.ok && workspaceId === state.activeWorkspaceId)
  {
    await loadWorkspaceState(workspaceId, state.selectedRelPath ?? undefined);
  }
  return res?.ok === true;
}

function buildFormattedCommentsMarkdown(comments = scopedComments()): string
{
  const ws = state.workspaceState;
  if (!ws || !comments.length) return "";
  const grouped = new Map<string, ReviewComment[]>();
  for (const c of comments)
  {
    const list = grouped.get(c.relPath) ?? [];
    list.push(c);
    grouped.set(c.relPath, list);
  }

  const lines: string[] = [
    `请根据以下 Code Review 批注修改工作区 \`${ws.workspacePath}\` 中的代码：`,
    "",
  ];
  for (const [relPath, list] of grouped.entries())
  {
    lines.push(`### \`${relPath}\``);
    for (const c of list)
    {
      const loc =
        c.side === "file" || c.line === null
          ? "[文件级]"
          : c.side === "old"
            ? `[原文件第 ${c.line} 行]`
            : `[第 ${c.line} 行]`;
      lines.push(`- **${loc}**: ${c.body}`);
      if (c.snippet)
      {
        lines.push(`  > \`${c.snippet.trim()}\``);
      }
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}

async function handleSendCommentsToAi(): Promise<void>
{
  if (!app) return;
  const comments = scopedComments();
  const workspaceId = state.activeWorkspaceId;
  const text = buildFormattedCommentsMarkdown(comments);
  if (!text) return;
  try
  {
    const result = await app.sendMessage({
      role: "user",
      content: [{ type: "text", text }],
    });
    if (result.isError)
    {
      setToast("err", "宿主未能发送批注，已保留待发状态。");
      return;
    }
    if (!await updateComments(comments.map((c) => c.id), true, workspaceId))
    {
      setToast("warn", "批注已发送，但归档失败，请勿重复发送。");
      return;
    }
    state.trayExpanded = false;
    setToast("ok", "Review 批注已发送到当前对话。");
  }
  catch (err)
  {
    setToast("err", `发送失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleAttachCommentsToContext(): Promise<void>
{
  if (!app) return;
  const text = buildFormattedCommentsMarkdown();
  const count = scopedComments().length;
  if (!text || count === 0) return;
  try
  {
    await app.updateModelContext({
      content: [
        {
          type: "text",
          text,
          _meta: {
            "com.google.antigravity/ui": {
              label: `Review 批注 (${count})`,
            },
          },
        },
      ],
    });
    setToast("ok", `已将 ${count} 条批注附加到输入框上下文。`);
  }
  catch (err)
  {
    setToast("err", `附加失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleCopyComments(comments = scopedComments()): Promise<void>
{
  const text = buildFormattedCommentsMarkdown(comments);
  if (!text) return;
  try
  {
    await navigator.clipboard.writeText(text);
    setToast("ok", "批注已复制为 Markdown。");
  }
  catch
  {
    setToast("warn", "沙箱限制剪贴板访问，请使用发送或附加到输入框按钮。");
  }
}

async function handleClearResolved(): Promise<void>
{
  if (!state.activeWorkspaceId) return;
  const res = await callServer<{ ok: boolean }>("review_clear_workspace", {
    workspaceId: state.activeWorkspaceId,
    onlyResolved: true,
  });
  if (res?.ok)
  {
    setToast("ok", "已清理所有已确认/已撤回记录。");
    await loadWorkspaces(state.activeWorkspaceId);
  }
}

function renderCommentCard(c: ReviewComment): string
{
  const loc =
    c.side === "file" || c.line === null
      ? "文件批注"
      : c.side === "old"
        ? `原 L${c.line}`
        : `L${c.line}`;
  return `
    <div class="comment-card" id="review-comment-${escapeHtml(c.id)}">
      <div class="comment-card-header">
        <span><strong>${escapeHtml(loc)}</strong> · ${formatTimeShort(c.updatedAt)}</span>
        <span style="display:inline-flex;gap:4px;">
          ${c.archived ? "" : `<button class="btn btn-xs" data-action="edit-comment" data-id="${escapeHtml(c.id)}">编辑</button>`}
          <button class="btn btn-xs btn-danger" data-action="delete-comment" data-id="${escapeHtml(c.id)}">删除</button>
        </span>
      </div>
      <div class="comment-card-body">${escapeHtml(c.body)}</div>
    </div>
  `;
}

function renderCommentEditor(): string
{
  const d = state.commentDraft;
  if (!d) return "";
  const loc =
    d.side === "file" || d.line === null
      ? "文件级批注"
      : d.side === "old"
        ? `原文件第 ${d.line} 行`
        : `第 ${d.line} 行`;
  return `
    <div class="comment-editor">
      <div class="comment-card-header" style="margin-bottom:5px;">
        <span>编写批注 · <strong>${escapeHtml(loc)}</strong></span>
        <span style="color:var(--fg-3)">Ctrl+Enter 保存</span>
      </div>
      <textarea id="comment-textarea" placeholder="写下修改意见（如边界处理、命名、性能问题）...">${escapeHtml(d.body)}</textarea>
      <div class="comment-editor-actions">
        <button class="btn btn-xs" data-action="cancel-comment">取消</button>
        <button class="btn btn-xs btn-primary" data-action="save-comment">保存批注</button>
      </div>
    </div>
  `;
}

function renderUnifiedHunk(hunk: DiffHunk, diff: FileDiffResult): string
{
  const lang = detectLanguageFamily(diff.relPath);
  const canRevertHunk =
    (diff.mode === "cumulative" || (diff.mode === "conversation" && Boolean(diff.isLiveLatest))) &&
    diff.status === "pending" &&
    !diff.truncated && !diff.created && !diff.revertBlocked;
  const armKey = `revert-hunk:${diff.relPath}:${hunk.index}`;
  const isArmed = state.armedAction === armKey;

  const commentsByKey = new Map<string, ReviewComment[]>();
  for (const c of diff.comments)
  {
    if (c.side === "file" || c.line === null) continue;
    const key = `${c.side}:${c.line}`;
    const list = commentsByKey.get(key) ?? [];
    list.push(c);
    commentsByKey.set(key, list);
  }

  let rowsHtml = "";
  for (const line of hunk.lines)
  {
    const rowClass =
      line.type === "add" ? "line-add" : line.type === "del" ? "line-del" : "line-ctx";
    const sign = line.type === "add" ? "+" : line.type === "del" ? "-" : " ";
    const commentSide: "new" | "old" = line.type === "del" ? "old" : "new";
    const commentLine = line.type === "del" ? line.oldLine : line.newLine;
    const lineKey = commentLine !== null ? `${commentSide}:${commentLine}` : "";
    const lineComments = lineKey ? (commentsByKey.get(lineKey) ?? []) : [];
    const showEditorHere =
      state.commentDraft &&
      state.commentDraft.relPath === diff.relPath &&
      state.commentDraft.side === commentSide &&
      state.commentDraft.line === commentLine;

    rowsHtml += `
      <tr class="diff-row ${rowClass}">
        <td class="gutter">${line.oldLine ?? ""}</td>
        <td class="gutter">${line.newLine ?? ""}</td>
        <td class="gutter-action">
          ${
            !diff.commentId && commentLine !== null
              ? `<button class="add-comment-btn" title="在此行添加 Review 批注" data-action="open-comment" data-side="${commentSide}" data-line="${commentLine}" data-snippet="${escapeHtml(line.content)}">+</button>`
              : ""
          }
        </td>
        <td class="sign-col">${sign}</td>
        <td class="code-col">${highlightCodeLine(line.content, lang)}</td>
      </tr>
    `;

    if (lineComments.length > 0 || showEditorHere)
    {
      rowsHtml += `
        <tr class="inline-comment-row">
          <td colspan="5">
            ${lineComments.map((c) => renderCommentCard(c)).join("")}
            ${showEditorHere ? renderCommentEditor() : ""}
          </td>
        </tr>
      `;
    }
  }

  return `
    <div class="hunk-card">
      <div class="hunk-header">
        <span>${escapeHtml(hunk.header)}</span>
        ${
          canRevertHunk
            ? `<button class="btn btn-xs ${isArmed ? "btn-danger" : ""}" data-action="revert-hunk" data-hunk-index="${hunk.index}" data-hunk-header="${escapeHtml(hunk.header)}">${isArmed ? "确认撤销此块？" : "撤销此 Hunk"}</button>`
            : ""
        }
      </div>
      <div class="diff-table-wrap">
        <table class="diff-table diff-table-unified">
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>
  `;
}

function buildSplitRows(lines: readonly DiffLine[]): Array<{ left: DiffLine | null; right: DiffLine | null }>
{
  const pairs: Array<{ left: DiffLine | null; right: DiffLine | null }> = [];
  let i = 0;
  while (i < lines.length)
  {
    const cur = lines[i]!;
    if (cur.type === "context")
    {
      pairs.push({ left: cur, right: cur });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i]!.type === "del")
    {
      dels.push(lines[i]!);
      i++;
    }
    while (i < lines.length && lines[i]!.type === "add")
    {
      adds.push(lines[i]!);
      i++;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++)
    {
      pairs.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return pairs;
}

function renderSplitHunk(hunk: DiffHunk, diff: FileDiffResult): string
{
  const lang = detectLanguageFamily(diff.relPath);
  const canRevertHunk =
    (diff.mode === "cumulative" || (diff.mode === "conversation" && Boolean(diff.isLiveLatest))) &&
    diff.status === "pending" &&
    !diff.truncated && !diff.created && !diff.revertBlocked;
  const armKey = `revert-hunk:${diff.relPath}:${hunk.index}`;
  const isArmed = state.armedAction === armKey;

  const commentsByKey = new Map<string, ReviewComment[]>();
  for (const c of diff.comments)
  {
    if (c.side === "file" || c.line === null) continue;
    const key = `${c.side}:${c.line}`;
    const list = commentsByKey.get(key) ?? [];
    list.push(c);
    commentsByKey.set(key, list);
  }

  const pairs = buildSplitRows(hunk.lines);
  let rowsHtml = "";

  for (const pair of pairs)
  {
    const leftCls =
      pair.left === null ? "split-cell-empty" : pair.left.type === "del" ? "line-del" : "";
    const rightCls =
      pair.right === null ? "split-cell-empty" : pair.right.type === "add" ? "line-add" : "";

    const leftLine = pair.left?.oldLine ?? null;
    const rightLine = pair.right?.newLine ?? null;

    const leftComments = leftLine !== null ? (commentsByKey.get(`old:${leftLine}`) ?? []) : [];
    const rightComments = rightLine !== null ? (commentsByKey.get(`new:${rightLine}`) ?? []) : [];
    const showEditorLeft =
      state.commentDraft &&
      state.commentDraft.relPath === diff.relPath &&
      state.commentDraft.side === "old" &&
      state.commentDraft.line === leftLine;
    const showEditorRight =
      state.commentDraft &&
      state.commentDraft.relPath === diff.relPath &&
      state.commentDraft.side === "new" &&
      state.commentDraft.line === rightLine;

    rowsHtml += `
      <tr class="diff-row">
        <td class="gutter ${leftCls}">${leftLine ?? ""}</td>
        <td class="gutter-action ${leftCls}">
          ${
            leftLine !== null && pair.left?.type === "del"
              ? `<button class="add-comment-btn" title="在原行添加批注" data-action="open-comment" data-side="old" data-line="${leftLine}" data-snippet="${escapeHtml(pair.left.content)}">+</button>`
              : ""
          }
        </td>
        <td class="code-col ${leftCls}">${pair.left ? highlightCodeLine(pair.left.content, lang) : ""}</td>
        <td class="gutter split-divider ${rightCls}">${rightLine ?? ""}</td>
        <td class="gutter-action ${rightCls}">
          ${
            !diff.commentId && rightLine !== null
              ? `<button class="add-comment-btn" title="在新行添加批注" data-action="open-comment" data-side="new" data-line="${rightLine}" data-snippet="${escapeHtml(pair.right?.content ?? "")}">+</button>`
              : ""
          }
        </td>
        <td class="code-col ${rightCls}">${pair.right ? highlightCodeLine(pair.right.content, lang) : ""}</td>
      </tr>
    `;

    if (leftComments.length > 0 || rightComments.length > 0 || showEditorLeft || showEditorRight)
    {
      rowsHtml += `
        <tr class="inline-comment-row">
          <td colspan="6">
            ${[...leftComments, ...rightComments].map((c) => renderCommentCard(c)).join("")}
            ${showEditorLeft || showEditorRight ? renderCommentEditor() : ""}
          </td>
        </tr>
      `;
    }
  }

  return `
    <div class="hunk-card">
      <div class="hunk-header">
        <span>${escapeHtml(hunk.header)}</span>
        ${
          canRevertHunk
            ? `<button class="btn btn-xs ${isArmed ? "btn-danger" : ""}" data-action="revert-hunk" data-hunk-index="${hunk.index}" data-hunk-header="${escapeHtml(hunk.header)}">${isArmed ? "确认撤销此块？" : "撤销此 Hunk"}</button>`
            : ""
        }
      </div>
      <div class="diff-table-wrap">
        <table class="diff-table diff-table-split">
          <colgroup>
            <col style="width:40px;" />
            <col style="width:22px;" />
            <col style="width:calc(50% - 62px);" />
            <col style="width:40px;" />
            <col style="width:22px;" />
            <col style="width:calc(50% - 62px);" />
          </colgroup>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>
  `;
}

function renderDiffPane(): string
{
  if (state.diffLoading)
  {
    return `<div class="diff-pane"><div class="empty-state"><div class="empty-sub">正在计算 Diff...</div></div></div>`;
  }

  const diff = state.activeDiff;
  if (!diff)
  {
    return `
      <div class="diff-pane">
        <div class="empty-state">
          <div class="empty-title">暂无选中文件的 Diff</div>
          <div class="empty-sub">模型调用 <code>apply_edits</code> 修改文件后，变更清单与逐行 Diff 会自动同步到这里。</div>
        </div>
      </div>
    `;
  }

  const fileLevelComments = diff.comments.filter((c) => c.side === "file" || c.line === null);
  const showFileCommentEditor =
    state.commentDraft &&
    state.commentDraft.relPath === diff.relPath &&
    state.commentDraft.side === "file";

  const revertArmKey = `revert-file:${diff.relPath}`;
  const isRevertArmed = state.armedAction === revertArmKey;

  const message = diff.isLiveLatest && (diff.revertBlocked ||
    (diff.limited ? "仅展示最近连续的修改。撤销会保留更早的修改。" : ""));
  const conflictBanner = message ? `<div class="conflict-box">${escapeHtml(message)}</div>` : "";

  const statusBadges: string[] = [];
  const historical = diff.mode === "conversation" && diff.isLiveLatest === false;
  if (historical) statusBadges.push(`<span class="pill" title="历史快照只读。可切换到「整个会话」处理待审文件。">历史快照</span>`);
  if (diff.external) statusBadges.push(`<span class="pill pill-warn" title="位于当前项目目录之外的追踪文件">外部</span>`);
  if (diff.created) statusBadges.push(`<span class="pill pill-ok">NEW</span>`);
  if (diff.status === "accepted") statusBadges.push(`<span class="pill pill-accent">已 Accept</span>`);
  if (diff.status === "reverted") statusBadges.push(`<span class="pill">已 Revert</span>`);
  if (diff.reviewed && diff.status === "pending") statusBadges.push(`<span class="pill pill-ok">✓ 已审阅</span>`);
  if (diff.externallyModified) statusBadges.push(`<span class="pill pill-warn">外部已改</span>`);
  if (diff.deletedOnDisk) statusBadges.push(`<span class="pill pill-err">磁盘已删</span>`);

  let bodyHtml = "";
  if (fileLevelComments.length > 0 || showFileCommentEditor)
  {
    bodyHtml += `<div style="margin-bottom:10px;">
      ${fileLevelComments.map((c) => renderCommentCard(c)).join("")}
      ${showFileCommentEditor ? renderCommentEditor() : ""}
    </div>`;
  }

  if (diff.isBinary)
  {
    bodyHtml += `<div class="empty-state"><div class="empty-title">二进制文件</div><div class="empty-sub">不支持文本 Diff 展示。</div></div>`;
  }
  else if (diff.unchanged)
  {
    bodyHtml += `<div class="empty-state"><div class="empty-title">与基线一致（无差异）</div><div class="empty-sub">当前磁盘内容与修改前基线完全相同。</div></div>`;
  }
  else if (diff.hunks.length === 0)
  {
    bodyHtml += `<div class="empty-state"><div class="empty-title">仅有换行、编码或文件状态差异</div></div>`;
  }
  else
  {
    if (diff.truncated)
    {
      bodyHtml += `<div class="conflict-box" style="margin-bottom:8px;"><span>改动行数超过精确 Myers 阈值，已切换为大块展示；回滚请使用文件级 Revert。</span></div>`;
    }
    bodyHtml += diff.hunks
      .map((h) =>
        state.diffLayout === "split" ? renderSplitHunk(h, diff) : renderUnifiedHunk(h, diff),
      )
      .join("");
  }

  return `
    <div class="diff-pane">
      <div class="diff-header">
        <div class="diff-title-row">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
            <span class="diff-path">${escapeHtml(diff.relPath)}</span>
            ${statusBadges.join("")}
            <span class="file-stats">
              <span class="stat-add">+${diff.addedLines}</span>
              <span class="stat-del">-${diff.deletedLines}</span>
            </span>
          </div>
          <div class="segmented">
            <button class="${state.diffLayout === "unified" ? "active" : ""}" data-action="set-layout" data-layout="unified">Unified</button>
            <button class="${state.diffLayout === "split" ? "active" : ""}" data-action="set-layout" data-layout="split">Split</button>
          </div>
        </div>
        <div class="diff-actions">
          ${
            state.canOpenOriginal
              ? `<button class="btn btn-xs" data-action="open-original" data-abs-path="${escapeHtml(diff.absPath)}">打开原文件</button>`
              : ""
          }
          ${diff.commentId
            ? '<button class="btn btn-xs" data-action="return-diff">返回审阅</button>'
            : '<button class="btn btn-xs" data-action="open-file-comment">+ 文件批注</button>'}
          ${
            diff.status === "pending" && !historical
              ? `
                <button class="btn btn-xs" data-action="toggle-reviewed-active">${diff.reviewed ? "取消已审" : "标记已审"}</button>
                <button class="btn btn-xs btn-ok" data-action="accept-active">Accept</button>
                <button class="btn btn-xs btn-danger" data-action="revert-file" ${diff.revertBlocked ? "disabled" : ""}>${isRevertArmed ? (diff.created ? "确认删除新建文件？" : "确认撤销所示修改？") : (diff.limited ? "撤销最近连续修改" : diff.turnId ? "Revert 本轮" : "Revert 文件")}</button>
              `
              : ""
          }
        </div>
        ${conflictBanner}
      </div>
      <div class="diff-scroll">${bodyHtml}</div>
    </div>
  `;
}

function renderReviewTray(): string
{
  const pending = scopedComments();
  const history = scopedComments(true);
  const detached = detachedHistory();
  const current = state.historyView === "current" && history.length > 0;
  const orphaned = state.historyView === "detached" && detached.length > 0;
  if (!pending.length && !history.length && !detached.length) return "";
  const labels = { accepted: "已接受", reverted: "已撤销", sent: "已发送", legacy: "原版本不可用" };
  const rows = (items: ReviewComment[]) => items.map((c) =>
  {
    const loc = c.side === "file" || c.line === null ? "文件" : (c.side === "old" ? "原 L" : "L") + c.line;
    const id = escapeHtml(c.id);
    const label = c.archived ? labels[c.archived] : "待发送";
    return `<div class="tray-comment-item" data-action="jump-comment" data-id="${id}">
      <div class="tray-comment-body">
        <div class="tray-comment-source">${escapeHtml(c.relPath)} · ${loc} · ${label}</div>
        ${c.snippet ? `<code>${escapeHtml(c.snippet)}</code>` : ""}
        <div>${escapeHtml(c.body)}</div>
      </div>
      ${c.archived ? `<button class="btn btn-xs" data-action="copy-comment" data-id="${id}">复制</button>` : ""}
      <button class="btn btn-xs btn-danger" data-action="delete-comment" data-id="${id}">删除</button>
    </div>`;
  }).join("");

  return `<div class="review-tray">
    <div class="review-tray-bar">
      <button class="btn btn-xs" data-action="toggle-tray">${state.trayExpanded ? "▾" : "▸"} 待发批注 (${pending.length})</button>
      ${history.length ? `<button class="btn btn-xs" data-action="toggle-history">${current ? "▾" : "▸"} 历史 (${history.length})</button>` : ""}
      ${detached.length ? `<button class="btn btn-xs" data-action="toggle-detached">${orphaned ? "▾" : "▸"} 未关联历史 (${detached.length})</button>` : ""}
      ${pending.length && !current && !orphaned ? `
      <div class="tray-actions">
        ${state.canSendMessage ? '<button class="btn btn-xs btn-primary" data-action="send-comments">发送给 AI 修改</button>' : ""}
        ${state.canUpdateContext ? '<button class="btn btn-xs" data-action="attach-comments">附到输入框</button>' : ""}
        <button class="btn btn-xs" data-action="copy-comments">复制</button>
        <button class="btn btn-xs btn-danger" data-action="clear-comments">清空当前待发</button>
      </div>` : ""}
    </div>
    ${state.trayExpanded || current || orphaned ? `<div class="review-tray-list">${rows(current ? history : orphaned ? detached : pending)}</div>` : ""}
  </div>`;
}

async function jumpToComment(c: ReviewComment): Promise<void>
{
  if (!c.afterBlob || c.archived === "legacy")
  {
    setToast("info", "原版本已不可用，可查看或复制保存的片段。");
    return;
  }
  state.selectedRelPath = c.relPath;
  state.fileFilter = "all";
  if (c.turnId && getActiveConversation()?.turns.some((t) => t.turnId === c.turnId))
  {
    state.pinnedTurnId = c.turnId;
    userPinnedConversation = true;
  }
  await loadSelectedDiff(c.id);
  if (!state.activeDiff)
  {
    setToast("warn", "原版本已清理，仍可查看保存的批注和片段。");
    return;
  }
  document.getElementById("review-comment-" + c.id)?.scrollIntoView({ block: "center" });
}

function renderWorkspaceOptions(): string
{
  if (!state.workspaces.length) return `<option value="">暂无已追踪工作区</option>`;
  return state.workspaces.map((w) =>
  {
    const label = `${shortWorkspaceName(w.workspacePath)} (${w.pendingCount} 待审)`;
    return `<option value="${escapeHtml(w.workspaceId)}" title="${escapeHtml(w.workspacePath)}" ${w.workspaceId === state.activeWorkspaceId ? "selected" : ""}>${escapeHtml(label)}</option>`;
  }).join("");
}

function render(preserveScroll = false): void
{
  const root = document.getElementById("app");
  if (!root) return;
  if (missingReviewLink)
  {
    root.innerHTML = `<div class="empty-state">
      <div class="empty-title">找不到这轮修改</div>
      <div class="empty-sub">这条 Review 链接对应的记录可能已清理。</div>
      <button class="btn" data-action="open-latest">查看最新修改</button>
    </div>`;
    return;
  }

  if (state.acceptPreview)
  {
    root.innerHTML = renderAcceptPreview(state.acceptPreview.files);
    return;
  }

  const ws = state.workspaceState;
  const activeConv = getActiveConversation();
  const activeTurn = getActiveTurn();
  const convList = ws?.conversations ?? [];
  const turns = activeConv?.turns ?? [];
  const scopeFiles = getConversationScope()?.files ?? [];
  const canAccept = scopeFiles.some((f) => f.status === "pending" && f.isLiveLatest);
  const pendingCount = scopeFiles.filter((f) => f.status === "pending").length;
  const reviewedCount = scopeFiles.filter((f) => f.status === "pending" && f.reviewed).length;
  const resolvedCount = scopeFiles.filter((f) => f.status !== "pending").length;
  const totalResolvedAll = ws ? ws.files.filter((f) => f.status !== "pending").length : 0;
  const visibleFiles = getVisibleFiles();

  const conversationSelector =
    convList.length > 0
      ? `
        <select class="select" id="conversation-select" aria-label="会话" style="max-width:100%;flex:1 1 140px;">
          ${convList
            .map((c) =>
            {
              const label = `${c.title} · ${c.turns?.length ?? 1} 轮 · ${formatTimeShort(c.updatedAt)}`;
              return `<option value="${escapeHtml(c.conversationId)}" ${c.conversationId === activeConv?.conversationId ? "selected" : ""}>${escapeHtml(label)}</option>`;
            })
            .join("")}
        </select>
      `
      : "";

  const turnSelector =
    turns.length > 0
      ? `
        <select class="select" id="turn-select" aria-label="修改轮次" style="max-width:100%;flex:2 1 220px;">
          ${turns.map((turn, i) =>
          {
            const label = `第 ${turns.length - i} 轮${i === 0 ? "（最新）" : ""} · ${turn.title} · ${turn.fileCount} 文件 · ${turn.batchCount} 批 · ${formatTimeShort(turn.startedAt)}`;
            return `<option value="${escapeHtml(turn.turnId)}" ${turn.turnId === activeTurn?.turnId ? "selected" : ""}>${escapeHtml(label)}</option>`;
          }).join("")}
          ${turns.length > 1 ? `<option value="all" ${!activeTurn ? "selected" : ""}>整个会话 · ${activeConv?.fileCount} 文件</option>` : ""}
        </select>
      `
      : "";

  const toastHtml = state.toast
    ? `
      <div class="toast toast-${state.toast.kind}">
        <span>${escapeHtml(state.toast.text)}</span>
        <button class="btn btn-xs" data-action="dismiss-toast">✕</button>
      </div>
    `
    : "";

  const fileItemsHtml =
    visibleFiles.length === 0
      ? `<div class="empty-state" style="padding:18px 10px;"><div class="empty-sub">${state.loading ? "加载中..." : "当前筛选下无文件"}</div></div>`
      : visibleFiles
          .map((f) =>
          {
            const { base, dir } = splitRelPath(f.relPath);
            const selected = f.relPath === state.selectedRelPath ? "selected" : "";
            const badge = f.created
              ? `<span class="pill pill-ok">N</span>`
              : f.externallyModified
                ? `<span class="pill pill-warn">E</span>`
                : f.status === "accepted"
                  ? `<span class="pill pill-accent">✓</span>`
                  : f.status === "reverted"
                    ? `<span class="pill">↺</span>`
                    : `<span class="pill">M</span>`;
            return `
              <div class="file-item ${selected} status-${f.status}" data-action="select-file" data-rel-path="${escapeHtml(f.relPath)}">
                ${
                  f.status === "pending" && f.isLiveLatest !== false
                    ? `<input type="checkbox" class="file-check" title="标记已审阅" data-action="toggle-reviewed" data-rel-path="${escapeHtml(f.relPath)}" ${f.reviewed ? "checked" : ""} />`
                    : ""
                }
                <div class="file-meta">
                  <div class="file-name-row">
                    ${badge}
                    ${f.external ? `<span class="pill pill-warn" title="位于当前项目目录之外的追踪文件">外部</span>` : ""}
                    <span class="file-basename" title="${escapeHtml(f.relPath)}">${escapeHtml(base)}</span>
                    ${f.source === "mixed" ? `<span class="pill" title="含 agy-fast 与原生编辑">F+N</span>` : f.source === "native" ? `<span class="pill" title="原生 edit_file/write_file 修改">NTV</span>` : ""}
                    ${f.editCount && f.editCount > 1 ? `<span class="pill" title="本视图内合并了 ${f.editCount} 次修改">×${f.editCount}</span>` : ""}
                    ${f.commentCount > 0 ? `<span class="pill pill-accent">💬${f.commentCount}</span>` : ""}
                  </div>
                  ${dir ? `<div class="file-dir">${escapeHtml(dir)}</div>` : ""}
                </div>
                <div class="file-stats">
                  ${f.addedLines > 0 ? `<span class="stat-add">+${f.addedLines}</span>` : ""}
                  ${f.deletedLines > 0 ? `<span class="stat-del">-${f.deletedLines}</span>` : ""}
                </div>
              </div>
            `;
          })
          .join("");

  const effectiveFilePaneWidth = getEffectiveFilePaneWidth();
  const collapsedBadgeCount = pendingCount > 0 ? pendingCount : visibleFiles.length;

  // Capture offsets just before replacing the DOM, including scrolling during the RPC.
  const scrollAreas = ".file-list, .diff-scroll, .diff-table-wrap";
  const offsets = preserveScroll
    ? Array.from(root.querySelectorAll(scrollAreas), (el) => ({ top: el.scrollTop, left: el.scrollLeft }))
    : [];

  root.innerHTML = `
    <div class="topbar">
      <div class="topbar-row">
        <div class="topbar-group">
          <span class="brand">⚡ agy-fast Review</span>
          <select class="select" id="workspace-select" title="${escapeHtml(ws?.workspacePath ?? "")}">
            ${renderWorkspaceOptions()}
          </select>
          ${pendingCount > 0 ? `<span class="pill pill-accent">${reviewedCount}/${pendingCount} 已审</span>` : ""}
        </div>
        <div class="topbar-group">
          <button class="btn btn-xs" data-action="refresh">刷新</button>
          ${
            canAccept
              ? `<button class="btn btn-xs btn-ok" data-action="accept-scope">Accept ${activeTurn ? "本轮" : "本会话"}</button>`
              : ""
          }
          ${totalResolvedAll > 0 ? `<button class="btn btn-xs" data-action="clear-resolved" title="清理已 Accept/Revert 记录">清理已处理</button>` : ""}
        </div>
      </div>
      ${
        conversationSelector || turnSelector
          ? `<div class="topbar-row">
              ${conversationSelector}
              ${turnSelector}
            </div>`
          : ""
      }
    </div>
    ${toastHtml}
    <div class="main-body" id="main-body" style="--file-pane-width:${effectiveFilePaneWidth}px;">
      <div class="file-pane ${state.filePaneCollapsed ? "collapsed" : ""}" id="file-pane">
        <div class="file-pane-header">
          ${
            state.filePaneCollapsed
              ? `<button class="btn btn-xs" data-action="toggle-file-pane" title="展开文件列表">▸</button>`
              : `
                <div class="file-filter-tabs">
                  <button class="${state.fileFilter === "pending" ? "active" : ""}" data-action="set-filter" data-filter="pending">待审 (${pendingCount})</button>
                  <button class="${state.fileFilter === "all" ? "active" : ""}" data-action="set-filter" data-filter="all">全部 (${scopeFiles.length})</button>
                  <button class="${state.fileFilter === "resolved" ? "active" : ""}" data-action="set-filter" data-filter="resolved">已处理 (${resolvedCount})</button>
                </div>
                <button class="btn btn-xs" data-action="toggle-file-pane" title="收起文件列表">◂</button>
              `
          }
        </div>
        ${
          state.filePaneCollapsed
            ? `
              <div class="file-pane-collapsed-body" data-action="toggle-file-pane" title="点击展开文件列表">
                <span class="pill ${pendingCount > 0 ? "pill-accent" : ""}">${collapsedBadgeCount}</span>
                <span class="file-pane-collapsed-label">文件列表</span>
              </div>
            `
            : `<div class="file-list">${fileItemsHtml}</div>`
        }
      </div>
      <div
        class="pane-resizer"
        id="pane-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整文件列表与 Diff 宽度（双击复位）"
        aria-valuemin="${MIN_FILE_PANE_WIDTH}"
        aria-valuenow="${state.filePaneCollapsed ? 0 : effectiveFilePaneWidth}"
        tabindex="0"
        title="拖动调整宽度 · 拖至最左收起 · 双击复位默认宽度"
      ></div>
      ${renderDiffPane()}
    </div>
    ${renderReviewTray()}
  `;

  if (offsets.length)
  {
    root.querySelectorAll(scrollAreas).forEach((el, index) =>
    {
      const offset = offsets[index];
      if (!offset) return;
      el.scrollTop = offset.top;
      el.scrollLeft = offset.left;
    });
  }

  // Focus active comment textarea if just opened.
  const ta = document.getElementById("comment-textarea") as HTMLTextAreaElement | null;
  if (ta)
  {
    ta.addEventListener("input", () =>
    {
      if (state.commentDraft) state.commentDraft.body = ta.value;
    });
    ta.addEventListener("keydown", (ev) =>
    {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter")
      {
        ev.preventDefault();
        void handleSaveComment();
      }
      else if (ev.key === "Escape")
      {
        state.commentDraft = null;
        render();
      }
    });
    ta.focus();
  }
}

function bindGlobalEvents(): void
{
  const root = document.getElementById("app");
  if (!root) return;

  root.addEventListener("change", (ev) =>
  {
    const target = ev.target as HTMLElement;
    if (target.id === "workspace-select")
    {
      const wsId = (target as HTMLSelectElement).value;
      if (wsId)
      {
        userPinnedWorkspace = wsId !== state.workspaces[0]?.workspaceId;
        userPinnedConversation = false;
        state.activeWorkspaceId = wsId;
        state.selectedRelPath = null;
        state.activeConversationId = null;
        state.pinnedTurnId = null;
        void loadWorkspaceState(wsId);
      }
      return;
    }
    if (target.id === "conversation-select" || target.id === "turn-select")
    {
      state.historyView = null;
      const value = (target as HTMLSelectElement).value;
      if (!value) return;
      if (target.id === "conversation-select")
      {
        state.activeConversationId = value;
        state.pinnedTurnId = null;
      }
      else
      {
        // Following the newest turn is the default. Only pin history on explicit selection.
        state.pinnedTurnId = value === getActiveConversation()?.turns?.[0]?.turnId ? null : value;
      }
      userPinnedConversation = Boolean(state.pinnedTurnId) ||
        state.activeConversationId !== state.workspaceState?.conversations?.[0]?.conversationId;
      state.fileFilter = "all";
      const visible = getVisibleFiles();
      state.selectedRelPath = visible.find((f) => f.relPath === state.selectedRelPath)?.relPath ??
        visible[0]?.relPath ?? null;
      void loadSelectedDiff();
      return;
    }
    if (target.getAttribute("data-action") === "toggle-reviewed")
    {
      ev.stopPropagation();
      const relPath = target.getAttribute("data-rel-path");
      const checked = (target as HTMLInputElement).checked;
      if (relPath)
      {
        void handleToggleReviewed(relPath, checked);
      }
    }
  });

  root.addEventListener("click", (ev) =>
  {
    const target = (ev.target as HTMLElement).closest("[data-action]") as HTMLElement | null;
    if (!target) return;
    const action = target.getAttribute("data-action");

    if (action === "toggle-reviewed")
    {
      ev.stopPropagation();
      return;
    }

    switch (action)
    {
      case "open-latest":
        void openSidecarReview("latest");
        break;
      case "refresh":
        void loadWorkspaces();
        break;
      case "cancel-accept":
        state.acceptPreview = null;
        render();
        break;
      case "confirm-accept":
        void confirmAccept();
        break;
      case "accept-scope":
      {
        const conv = getConversationScope();
        const pendingRelPaths = (conv?.files ?? [])
          .filter((f) => f.status === "pending" && f.isLiveLatest)
          .map((f) => f.relPath);
        if (pendingRelPaths.length > 0)
        {
          void handleAccept(pendingRelPaths);
        }
        break;
      }
      case "clear-resolved":
        void handleClearResolved();
        break;
      case "set-filter":
      {
        const filter = target.getAttribute("data-filter") as "pending" | "all" | "resolved";
        if (filter)
        {
          state.fileFilter = filter;
          const visible = getVisibleFiles();
          if (!visible.some((f) => f.relPath === state.selectedRelPath))
          {
            state.selectedRelPath = visible[0]?.relPath ?? null;
          }
          render();
          void loadSelectedDiff();
        }
        break;
      }
      case "toggle-file-pane":
        state.filePaneCollapsed = !state.filePaneCollapsed;
        persistLayoutPrefs();
        render();
        break;
      case "select-file":
      {
        const relPath = target.getAttribute("data-rel-path");
        if (relPath)
        {
          state.selectedRelPath = relPath;
          state.acceptPreview = null;
          clearArmedAction();
          render();
          void loadSelectedDiff();
        }
        break;
      }
      case "set-layout":
      {
        const layout = target.getAttribute("data-layout") as "unified" | "split";
        if (layout)
        {
          state.diffLayout = layout;
          render();
        }
        break;
      }
      case "open-original":
      {
        const absPath = target.getAttribute("data-abs-path");
        if (absPath) void openOriginalFile(absPath);
        break;
      }
      case "toggle-reviewed-active":
      {
        if (state.activeDiff)
        {
          void handleToggleReviewed(state.activeDiff.relPath, !state.activeDiff.reviewed);
        }
        break;
      }
      case "accept-active":
      {
        if (state.activeDiff)
        {
          void handleAccept([state.activeDiff.relPath]);
        }
        break;
      }
      case "revert-file":
      {
        if (!state.activeDiff) break;
        const armKey = `revert-file:${state.activeDiff.relPath}`;
        if (state.armedAction === armKey)
        {
          void handleRevertFile();
        }
        else
        {
          armAction(armKey);
        }
        break;
      }
      case "revert-hunk":
      {
        if (!state.activeDiff) break;
        const idx = Number(target.getAttribute("data-hunk-index"));
        const header = target.getAttribute("data-hunk-header") ?? "";
        const armKey = `revert-hunk:${state.activeDiff.relPath}:${idx}`;
        if (state.armedAction === armKey)
        {
          void handleRevertHunk(idx, header);
        }
        else
        {
          armAction(armKey);
        }
        break;
      }
      case "open-comment":
      {
        if (!state.activeDiff) break;
        const side = (target.getAttribute("data-side") as "new" | "old") ?? "new";
        const line = Number(target.getAttribute("data-line"));
        const snippet = target.getAttribute("data-snippet") ?? "";
        state.commentDraft = {
          version: state.activeDiff.version,
          relPath: state.activeDiff.relPath,
          side,
          line: Number.isFinite(line) ? line : null,
          snippet,
          body: "",
        };
        render();
        break;
      }
      case "open-file-comment":
      {
        if (!state.activeDiff) break;
        state.commentDraft = {
          version: state.activeDiff.version,
          relPath: state.activeDiff.relPath,
          side: "file",
          line: null,
          snippet: "",
          body: "",
        };
        render();
        break;
      }
      case "edit-comment":
      {
        ev.stopPropagation();
        const id = target.getAttribute("data-id");
        const existing = state.workspaceState?.comments.find((c) => c.id === id);
        if (existing)
        {
          state.commentDraft = {
            id: existing.id,
            version: state.activeDiff?.version ?? "",
            relPath: existing.relPath,
            side: existing.side,
            line: existing.line,
            snippet: existing.snippet,
            body: existing.body,
          };
          render();
        }
        break;
      }
      case "delete-comment":
      {
        ev.stopPropagation();
        const id = target.getAttribute("data-id");
        if (id) void updateComments([id]);
        break;
      }
      case "save-comment":
        void handleSaveComment();
        break;
      case "cancel-comment":
        state.commentDraft = null;
        render();
        break;
      case "toggle-tray":
        state.historyView = null;
        state.trayExpanded = !state.trayExpanded;
        render();
        break;
      case "toggle-history":
      case "toggle-detached":
        state.trayExpanded = false;
        if (action === "toggle-history") state.historyView = state.historyView === "current" ? null : "current";
        else state.historyView = state.historyView === "detached" ? null : "detached";
        render();
        break;
      case "return-diff":
        void loadSelectedDiff();
        break;
      case "copy-comment":
      case "jump-comment":
      {
        const id = target.getAttribute("data-id");
        const c = state.workspaceState?.comments.find((item) => item.id === id);
        if (!c) break;
        if (action === "copy-comment") void handleCopyComments([c]);
        else void jumpToComment(c);
        break;
      }
      case "send-comments":
        void handleSendCommentsToAi();
        break;
      case "attach-comments":
        void handleAttachCommentsToContext();
        break;
      case "copy-comments":
        void handleCopyComments();
        break;
      case "clear-comments":
        void updateComments(scopedComments().map((c) => c.id));
        break;
      case "dismiss-toast":
        state.toast = null;
        render();
        break;
    }
  });

  // Resizable split pane drag / double-click reset / keyboard accessibility.
  root.addEventListener("pointerdown", (ev) =>
  {
    const target = (ev.target as HTMLElement | null)?.closest("#pane-resizer") as HTMLElement | null;
    if (!target || ev.button !== 0) return;

    const mainBody = document.getElementById("main-body");
    const filePane = document.getElementById("file-pane");
    if (!mainBody || !filePane) return;

    ev.preventDefault();
    const pointerId = ev.pointerId;
    const rect = mainBody.getBoundingClientRect();
    const containerWidth = rect.width;
    const wasCollapsed = state.filePaneCollapsed;
    let latestResult = {
      collapsed: wasCollapsed,
      width: wasCollapsed ? null : getEffectiveFilePaneWidth(),
      snapPreview: null as "collapse" | "expand" | null,
    };
    let moved = false;

    isResizingPane = true;
    document.body.classList.add("is-resizing-pane");
    target.classList.add("dragging");

    try
    {
      target.setPointerCapture(pointerId);
    }
    catch
    {
      // Ignore if synthetic/unsupported pointer cannot be captured.
    }

    const onPointerMove = (moveEv: PointerEvent) =>
    {
      if (moveEv.pointerId !== pointerId) return;
      moved = true;
      const rawWidth = moveEv.clientX - rect.left;
      const next = resolveDragLayout(rawWidth, containerWidth, wasCollapsed);
      latestResult = next;

      target.classList.toggle("snap-collapse", next.snapPreview === "collapse");
      filePane.classList.toggle("collapsed", next.collapsed);
      if (!next.collapsed && next.width !== null)
      {
        mainBody.style.setProperty("--file-pane-width", `${next.width}px`);
        target.setAttribute("aria-valuenow", String(next.width));
      }
      else
      {
        target.setAttribute("aria-valuenow", "0");
      }
    };

    const finishDrag = (endEv: PointerEvent) =>
    {
      if (endEv.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);

      isResizingPane = false;
      document.body.classList.remove("is-resizing-pane");
      target.classList.remove("dragging", "snap-collapse");

      try
      {
        if (target.hasPointerCapture(pointerId))
        {
          target.releasePointerCapture(pointerId);
        }
      }
      catch
      {
        // Ignore capture release errors.
      }

      if (!moved) return;

      const collapseChanged = latestResult.collapsed !== state.filePaneCollapsed;
      state.filePaneCollapsed = latestResult.collapsed;
      if (!latestResult.collapsed && latestResult.width !== null)
      {
        state.filePaneWidth = latestResult.width;
      }
      persistLayoutPrefs();

      // Re-render only when collapsed state toggled so file list / collapsed badge DOM syncs.
      if (collapseChanged)
      {
        render();
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
  });

  root.addEventListener("dblclick", (ev) =>
  {
    const target = (ev.target as HTMLElement | null)?.closest("#pane-resizer");
    if (!target) return;
    ev.preventDefault();
    state.filePaneCollapsed = false;
    state.filePaneWidth = DEFAULT_FILE_PANE_WIDTH;
    persistLayoutPrefs();
    render();
  });

  root.addEventListener("keydown", (ev) =>
  {
    const target = (ev.target as HTMLElement | null)?.closest("#pane-resizer");
    if (!target) return;

    const containerWidth = getMainBodyWidth();
    if (ev.key === "ArrowLeft" || ev.key === "ArrowRight")
    {
      ev.preventDefault();
      const delta = ev.key === "ArrowRight" ? KEYBOARD_RESIZE_STEP : -KEYBOARD_RESIZE_STEP;
      const baseWidth = state.filePaneCollapsed
        ? MIN_FILE_PANE_WIDTH
        : getEffectiveFilePaneWidth();
      const wasCollapsed = state.filePaneCollapsed;
      state.filePaneCollapsed = false;
      state.filePaneWidth = clampFilePaneWidth(baseWidth + delta, containerWidth);
      persistLayoutPrefs();
      if (wasCollapsed)
      {
        render();
      }
      else
      {
        applyEffectiveWidthToDom();
      }
    }
    else if (ev.key === "Enter" || ev.key === " ")
    {
      ev.preventDefault();
      state.filePaneCollapsed = false;
      state.filePaneWidth = DEFAULT_FILE_PANE_WIDTH;
      persistLayoutPrefs();
      render();
    }
    else if (ev.key === "Home")
    {
      ev.preventDefault();
      state.filePaneCollapsed = !state.filePaneCollapsed;
      persistLayoutPrefs();
      render();
    }
  });

  window.addEventListener("resize", () =>
  {
    if (!isResizingPane)
    {
      applyEffectiveWidthToDom();
    }
  });
}

interface SidecarContext
{
  conversationId?: string;
  workspaceId?: string;
  turnId?: string;
}

function sidecarParam(name: string): string | undefined
{
  const params = new URLSearchParams(host.__ANTIGRAVITY_SIDECAR_SEARCH__ || location.search);
  return params.get(name)?.trim() || undefined;
}

async function fetchSidecarContext(batchId?: string): Promise<SidecarContext>
{
  const conversationId = sidecarParam("conversationId") || host.sidecar?.conversationId;
  const query = new URLSearchParams();
  if (conversationId) query.set("conversationId", conversationId);
  if (batchId) query.set("batchId", batchId);
  try
  {
    const resp = await sidecarFetch(query.size ? `/api/context?${query}` : "/api/context");
    if (resp.ok)
    {
      const ctx = await resp.json() as SidecarContext;
      return {
        conversationId: ctx.conversationId || conversationId,
        workspaceId: ctx.workspaceId || undefined,
        turnId: ctx.turnId || undefined,
      };
    }
  }
  catch
  {
    // Only an unscoped entry can safely fall back to the host conversation.
  }
  return { conversationId };
}

async function openSidecarReview(target: "link" | "latest"): Promise<void>
{
  lastSidecarBatchId = sidecarParam("batchId");
  const batchId = target === "link" ? lastSidecarBatchId : undefined;
  const ctx = await fetchSidecarContext(batchId);
  missingReviewLink = Boolean(batchId && (!ctx.workspaceId || !ctx.conversationId || !ctx.turnId));
  userPinnedWorkspace = Boolean(batchId);
  userPinnedConversation = Boolean(batchId);
  state.fileFilter = batchId ? "all" : "pending";
  state.activeWorkspaceId = ctx.workspaceId ?? null;
  state.workspaceState = null;
  state.activeConversationId = ctx.conversationId ?? null;
  state.pinnedTurnId = ctx.turnId ?? null;
  state.selectedRelPath = null;
  state.activeDiff = null;
  state.acceptPreview = null;
  clearArmedAction();
  if (missingReviewLink)
  {
    render();
    return;
  }
  await loadWorkspaces(ctx.workspaceId, undefined, ctx.conversationId);
}

/**
 * Checks for newer edits across workspaces and conversations and refreshes automatically
 * when the panel opens, regains focus, or receives background writes—no manual Refresh needed.
 */
async function syncLatestSilently(): Promise<void>
{
  if (document.hidden || syncInFlight || isResizingPane || !state.connected || state.commentDraft || state.acceptPreview || state.activeDiff?.commentId) return;
  syncInFlight = true;
  try
  {
    // A reused panel can receive a new reply link without any change to the files.
    // Consume it once so polling never overrides a later manual selection.
    if (isSidecarMode && sidecarParam("batchId") !== lastSidecarBatchId)
    {
      await openSidecarReview("link");
      return;
    }
    if (missingReviewLink) return;
    const ctx = isSidecarMode && !userPinnedWorkspace ? await fetchSidecarContext() : {};
    const data = await callServer<{ workspaces: WorkspaceSummary[] }>("review_list_workspaces");
    if (!data) return;
    const { workspaces } = data;
    const topWs = workspaces[0];
    const globalAdvanced = (topWs?.updatedAt ?? 0) > (state.workspaces[0]?.updatedAt ?? 0);
    const activeWs = workspaces.find((w) => w.workspaceId === state.activeWorkspaceId);
    const contextWs = workspaces.find((w) => w.workspaceId === ctx.workspaceId);
    const nextWs = (userPinnedWorkspace ? activeWs : contextWs)
      ?? (globalAdvanced ? topWs : activeWs)
      ?? topWs;
    const nextWsId = nextWs?.workspaceId ?? null;
    const wsSwitched = nextWsId !== state.activeWorkspaceId;
    state.workspaces = workspaces;

    // The host can report a conversation with no edits. Keep the fallback selection
    // until a tracked conversation is available or a write advances the workspace.
    const preferredConvId = nextWsId && ctx.workspaceId === nextWsId && (wsSwitched || !userPinnedConversation)
      ? ctx.conversationId
      : undefined;
    const convSwitched =
      preferredConvId && preferredConvId !== state.activeConversationId &&
      state.workspaceState?.conversations.some((c) => c.conversationId === preferredConvId);
    const activeWsAdvanced = (activeWs?.updatedAt ?? 0) > (state.workspaceState?.updatedAt ?? 0);
    if (!wsSwitched && !convSwitched && !activeWsAdvanced)
    {
      // A write in another workspace only changes the dropdown.
      if (globalAdvanced)
      {
        const select = document.getElementById("workspace-select");
        if (select) select.innerHTML = renderWorkspaceOptions();
      }
      return;
    }

    state.activeWorkspaceId = nextWsId;
    if (!nextWsId)
    {
      state.workspaceState = null;
      state.selectedRelPath = null;
      state.activeDiff = null;
      render();
      return;
    }

    // When a newer edit lands and user did not pin an old conversation, jump to the latest conversation.
    if (wsSwitched)
    {
      userPinnedConversation = false;
      state.activeConversationId = null;
      state.pinnedTurnId = null;
    }
    else if (!userPinnedConversation && activeWsAdvanced && !preferredConvId)
    {
      state.activeConversationId = null;
      state.fileFilter = "pending";
    }

    await loadWorkspaceState(
      nextWsId,
      wsSwitched ? undefined : (state.selectedRelPath ?? undefined),
      preferredConvId,
    );
  }
  finally
  {
    syncInFlight = false;
  }
}

function startLiveSync(): void
{
  // Returning to the tab checks for changes just like a regular poll.
  const check = () => void syncLatestSilently();
  window.addEventListener("focus", check);
  window.addEventListener("popstate", check);
  document.addEventListener("visibilitychange", check);
  if (liveSyncTimer !== null)
  {
    window.clearInterval(liveSyncTimer);
  }
  liveSyncTimer = window.setInterval(check, 2000);
}

async function bootstrapSidecar(): Promise<void>
{
  state.connected = true;
  await openSidecarReview("link");
  startLiveSync();
}

async function bootstrap(): Promise<void>
{
  bindGlobalEvents();
  render();

  if (isSidecarMode || !app)
  {
    await bootstrapSidecar();
    return;
  }

  // Register MCP App handlers BEFORE app.connect() so no initial notification is missed.
  app.ontoolinput = () =>
  {
    state.loading = true;
    render();
  };

  app.ontoolresult = (result) =>
  {
    const sc = (result as { structuredContent?: Record<string, unknown> })?.structuredContent;
    const wsId = typeof sc?.workspaceId === "string" ? sc.workspaceId : undefined;
    const convId = typeof sc?.conversationId === "string" ? sc.conversationId : undefined;
    const files = Array.isArray(sc?.changedFiles)
      ? (sc.changedFiles as Array<{ relPath?: string }>)
      : [];
    const firstChanged = typeof files[0]?.relPath === "string" ? files[0].relPath : undefined;
    if (wsId)
    {
      userPinnedWorkspace = false;
      userPinnedConversation = false;
      state.pinnedTurnId = null;
      state.fileFilter = "pending";
    }
    const prevUpdatedAt = state.workspaceState?.updatedAt ?? 0;
    void loadWorkspaces(wsId, firstChanged, convId).then(() =>
    {
      if (postBindRecheckTimer !== null)
      {
        window.clearTimeout(postBindRecheckTimer);
      }
      const targetWs = wsId ?? state.activeWorkspaceId;
      if (!targetWs) return;
      postBindRecheckTimer = window.setTimeout(() =>
      {
        postBindRecheckTimer = null;
        void callServer<{ state: WorkspaceStateView | null }>("review_get_state", {
          workspaceId: targetWs,
        }).then((fresh) =>
        {
          if (!fresh?.state) return;
          if (fresh.state.updatedAt > Math.max(prevUpdatedAt, state.workspaceState?.updatedAt ?? 0))
          {
            const latestConv = fresh.state.conversations?.[0]?.conversationId;
            void loadWorkspaceState(targetWs, firstChanged ?? state.selectedRelPath ?? undefined, latestConv);
          }
        });
      }, 320);
    });
  };

  app.onhostcontextchanged = (ctx) =>
  {
    applyThemeContext(ctx);
  };

  try
  {
    await app.connect();
    state.connected = true;
    applyThemeContext(app.getHostContext());
    const caps = app.getHostCapabilities();
    state.canSendMessage = Boolean(caps?.message);
    state.canUpdateContext = Boolean(caps?.updateModelContext);
    await loadWorkspaces();
    startLiveSync();
  }
  catch (err)
  {
    state.loading = false;
    setToast("err", `MCP App 连接失败：${err instanceof Error ? err.message : String(err)}`, 0);
  }
}

void bootstrap();
