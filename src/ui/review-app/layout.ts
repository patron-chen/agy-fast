// Pure layout geometry and preference persistence helpers for agy-fast Review UI.
// Kept DOM-free so both browser bundle (tsconfig.ui.json) and Node unit tests (tsconfig.json) share one source of truth.

export const LAYOUT_STORAGE_KEY = "agy-fast-review:layout:v1";
export const DEFAULT_FILE_PANE_WIDTH = 270;
export const COLLAPSED_FILE_PANE_WIDTH = 38;
export const MIN_FILE_PANE_WIDTH = 150;
export const MIN_DIFF_PANE_WIDTH = 220;
export const MAX_FILE_PANE_RATIO = 0.65;
export const COLLAPSE_SNAP_THRESHOLD = 100;
export const RESIZER_WIDTH = 6;
export const KEYBOARD_RESIZE_STEP = 16;

export interface LayoutPrefs
{
  filePaneWidth: number;
  filePaneCollapsed: boolean;
}

export interface StorageLike
{
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface DragLayoutResult
{
  collapsed: boolean;
  width: number | null;
  snapPreview: "collapse" | "expand" | null;
}

/**
 * Computes the dynamic maximum allowed width for the file list pane
 * while always protecting a usable Diff pane width.
 */
export function getMaxFilePaneWidth(containerWidth: number): number
{
  if (!Number.isFinite(containerWidth) || containerWidth <= 0)
  {
    return DEFAULT_FILE_PANE_WIDTH;
  }

  const ratioBound = containerWidth * MAX_FILE_PANE_RATIO;
  const diffProtectedBound = containerWidth - MIN_DIFF_PANE_WIDTH - RESIZER_WIDTH;
  const upper = Math.floor(Math.min(ratioBound, diffProtectedBound));

  if (upper >= MIN_FILE_PANE_WIDTH)
  {
    return upper;
  }

  // Ultra-narrow viewport fallback: still keep at least 120px for the diff pane when possible.
  const narrowUpper = Math.floor(Math.min(ratioBound, containerWidth - 120 - RESIZER_WIDTH));
  return Math.max(COLLAPSED_FILE_PANE_WIDTH, narrowUpper);
}

/**
 * Clamps the desired file pane width into valid bounds for the current container width.
 */
export function clampFilePaneWidth(desiredWidth: number, containerWidth: number): number
{
  const normalized =
    Number.isFinite(desiredWidth) && desiredWidth > 0 ? desiredWidth : DEFAULT_FILE_PANE_WIDTH;

  if (!Number.isFinite(containerWidth) || containerWidth <= 0)
  {
    return Math.round(Math.max(MIN_FILE_PANE_WIDTH, normalized));
  }

  const maxWidth = getMaxFilePaneWidth(containerWidth);
  const effectiveMin = Math.min(MIN_FILE_PANE_WIDTH, maxWidth);
  return Math.round(Math.min(maxWidth, Math.max(effectiveMin, normalized)));
}

/**
 * Resolves live pointer drag geometry including snap-to-collapse and drag-to-expand gestures.
 */
export function resolveDragLayout(
  rawWidth: number,
  containerWidth: number,
  wasCollapsed: boolean,
): DragLayoutResult
{
  if (!Number.isFinite(rawWidth))
  {
    return { collapsed: wasCollapsed, width: null, snapPreview: null };
  }

  if (wasCollapsed)
  {
    if (rawWidth >= COLLAPSE_SNAP_THRESHOLD)
    {
      const expandedWidth = clampFilePaneWidth(
        Math.max(rawWidth, MIN_FILE_PANE_WIDTH),
        containerWidth,
      );
      return {
        collapsed: false,
        width: expandedWidth,
        snapPreview: "expand",
      };
    }
    return {
      collapsed: true,
      width: null,
      snapPreview: null,
    };
  }

  if (rawWidth < COLLAPSE_SNAP_THRESHOLD)
  {
    return {
      collapsed: true,
      width: null,
      snapPreview: "collapse",
    };
  }

  return {
    collapsed: false,
    width: clampFilePaneWidth(rawWidth, containerWidth),
    snapPreview: null,
  };
}

/**
 * Loads saved layout preferences from storage with full sandbox/corruption tolerance.
 */
export function loadLayoutPrefs(storage?: StorageLike | null): LayoutPrefs
{
  const fallback: LayoutPrefs = {
    filePaneWidth: DEFAULT_FILE_PANE_WIDTH,
    filePaneCollapsed: false,
  };
  if (!storage)
  {
    return fallback;
  }

  try
  {
    const raw = storage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw)
    {
      return fallback;
    }
    const parsed = JSON.parse(raw) as Partial<LayoutPrefs> | null;
    if (!parsed || typeof parsed !== "object")
    {
      return fallback;
    }

    const width =
      typeof parsed.filePaneWidth === "number" &&
      Number.isFinite(parsed.filePaneWidth) &&
      parsed.filePaneWidth >= MIN_FILE_PANE_WIDTH &&
      parsed.filePaneWidth <= 2400
        ? Math.round(parsed.filePaneWidth)
        : DEFAULT_FILE_PANE_WIDTH;
    const collapsed =
      typeof parsed.filePaneCollapsed === "boolean" ? parsed.filePaneCollapsed : false;

    return {
      filePaneWidth: width,
      filePaneCollapsed: collapsed,
    };
  }
  catch
  {
    return fallback;
  }
}

/**
 * Persists layout preferences safely; silently degrades to in-memory state if storage is blocked.
 */
export function saveLayoutPrefs(prefs: LayoutPrefs, storage?: StorageLike | null): void
{
  if (!storage)
  {
    return;
  }
  try
  {
    const sanitized: LayoutPrefs = {
      filePaneWidth:
        Number.isFinite(prefs.filePaneWidth) && prefs.filePaneWidth >= MIN_FILE_PANE_WIDTH
          ? Math.round(prefs.filePaneWidth)
          : DEFAULT_FILE_PANE_WIDTH,
      filePaneCollapsed: Boolean(prefs.filePaneCollapsed),
    };
    storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(sanitized));
  }
  catch
  {
    // Sandboxed iframes or restricted storage quotas fall back silently to session memory.
  }
}
