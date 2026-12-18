/**
 * A plugin's web view (`web = "web/index.html"` on a view or custom editor):
 * a page shipped in the plugin package, loaded from the `openidea-plugin`
 * scheme into an `<iframe sandbox="allow-scripts">`. The frame is an opaque
 * origin with no network and no IDE API; the desktop serves only the files
 * under the page's directory, with a CSP of their own, and injects the bridge
 * (`frame-bridge.js`). Through it, and only it, the page:
 *
 * - follows the IDE theme;
 * - exchanges messages with the plugin's code, when it has any;
 * - reads and edits the document of the custom editor it is (versioned edits
 *   that join the document's undo history, Save and dirty state);
 * - as an editor panel, follows and scrolls its group's text editor (`openidea.editor`);
 * - asks the user to save or open a file (the IDE's dialogs: the user picks
 *   the path, the page never names one);
 * - uses the clipboard, when the plugin was granted `clipboard`;
 * - passes on IDE shortcuts it doesn't handle itself (Save, Close…).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { tx } from "@/platform/i18n";
import { writeClipboardText } from "@/platform/clipboard";
import { dispatchForwardedKey } from "@/platform/keymap";
import { useProject } from "@/platform/project";
import { subscribeTheme, themeKey } from "@/platform/themeWatch";
import { Button, EmptyState, IconButton, Spinner } from "@/ui";
import { editorService, registerFontZoomSurface } from "@/workbench/contributions";
import { notifyFocusElement } from "@/workbench/focus";
import { ToolWindowCornerActions, useOwnToolWindowHeader } from "@/workbench/toolwindows/ToolWindows";
import { pluginsBackend, type FileFilter } from "../backend";
import { errorText, isLive, usePlugins } from "../store";
import { FRAME_TAG, HEADERLESS_CORNER_INSET, frameTheme, frameThemeMessage } from "./frame";
import { syncContentTabSession } from "./contentEditor";
import {
  PLUGIN_CONTENT_EDITOR_KIND,
  contentTabData,
  contentTabKey,
  handleContentTabReplyText,
  openPluginDiffRequest,
  registerContentTabSender,
} from "./contentTab";
import { PLUGIN_LOG_EDITOR_KIND } from "./logEditor";
import { logTabData } from "./logTab";
import { webPtyBackend } from "./ptyBackend";
import { viewTabInput, type ViewTabState } from "./viewTab";
import { onViewMessage } from "./viewStore";
import { ptyBridge } from "./ptyBridge";
import styles from "./PluginView.module.css";

import { frameDocumentBridge } from "./frameDocumentBridge";
import type { FrameDocument, TextChange } from "./boundDocument";
export type { FrameDocument, DocumentState, TextChange } from "./boundDocument";

/**
 * Synthesizes an immediate JSON-RPC-style error reply when `viewEvent` rejects
 * (for example during a 1s plugin crash-restart backoff or Wasm call timeout),
 * so iframe request/response clients fail fast or retry instead of hanging
 * until their client-side timeout expires.
 */
export function buildViewEventErrorReply(rawText: string, message: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id || typeof record.method !== "string" || !record.method) {
    return null;
  }
  if ("result" in record || "error" in record) return null;
  const restartMatch = /restarts in (\d+(?:\.\d+)?)s/i.exec(message);
  const retryAfterMs = restartMatch ? Math.max(100, Math.ceil(Number(restartMatch[1]) * 1000)) : undefined;
  const retryable = retryAfterMs !== undefined;
  return JSON.stringify({
    id: record.id,
    ...(typeof record.clientId === "string" && record.clientId ? { clientId: record.clientId } : {}),
    error: {
      code: retryable ? "unavailable" : "failed",
      retryable,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      message,
    },
  });
}

/** What `openidea.editor.get()` returns. */
export interface EditorTarget {
  path: string;
  language: string;
  version: number;
  lineCount: number;
  /** The columns a tab takes, as the editor expands it. */
  tabSize: number;
}

/** What `openidea.editor.viewport()` returns: 0-based lines, fractional within a line. */
export interface EditorViewport {
  firstLine: number;
  lastLine: number;
  lineCount: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export interface HighlightSpan {
  from: number;
  to: number;
  color: string;
}

/** One problem of the marker bar, as `openidea.editor.problems()` returns it: 0-based lines. */
export interface EditorProblem {
  line: number;
  /** The last line the problem covers (`line` for most). */
  lastLine: number;
  severity: "error" | "warning" | "weakWarning";
}

/** A fold, as `openidea.editor.folded()` returns it: 0-based lines. */
export interface EditorFold {
  /** The line that stays visible, showing the placeholder. */
  fromLine: number;
  /** The last line the fold hides. */
  toLine: number;
}

/** A VCS change of the change-marker lane, as `openidea.editor.changes()` returns it: 0-based lines. */
export interface EditorChange {
  line: number;
  /** The last changed line; `line` for a deletion, marked on the line the deleted text was above. */
  lastLine: number;
  kind: "added" | "modified" | "deleted";
}

/** A position in the document: 0-based line, UTF-16 column. */
export interface EditorPosition {
  line: number;
  column: number;
}

/** A selection, as `openidea.editor.selections()` returns it; the caret is one whose `anchor` equals `head`. */
export interface EditorSelection {
  anchor: EditorPosition;
  head: EditorPosition;
}

/** What `openidea.editor.onLayout` hears: the folds, and whether long lines wrap. */
export interface EditorLayout {
  folded: EditorFold[];
  softWrap: boolean;
}

export type FrameEditorEvent =
  | { editor: "target"; value: EditorTarget | null }
  | { editor: "viewport"; value: EditorViewport }
  | { editor: "highlights"; value: { fromLine: number; toLine: number } }
  | { editor: "problems"; value: EditorProblem[] }
  | { editor: "layout"; value: EditorLayout }
  | { editor: "selections"; value: EditorSelection[] }
  | { editor: "changes"; value: EditorChange[] };

/** The text editor an editor panel's frame follows (`openidea.editor`). */
export interface FrameEditor {
  get(): EditorTarget | null;
  viewport(): EditorViewport | null;
  scrollTo(line: number): void;
  scrollBy(pixels: number): void;
  /** Lines `fromLine` up to `toLine` (exclusive); throws over {@link MAX_HIGHLIGHT_LINES}. */
  highlights(fromLine: number, toLine: number): HighlightSpan[][];
  problems(): EditorProblem[];
  folded(): EditorFold[];
  /** Visual rows of lines `fromLine` up to `toLine` (0 for lines folds hide), or null without soft wrap. */
  wrapped(fromLine: number, toLine: number): number[] | null;
  /** The main selection first, then the others in file order. */
  selections(): EditorSelection[];
  changes(): EditorChange[];
  subscribe(listener: (event: FrameEditorEvent) => void): () => void;
}

export const MAX_HIGHLIGHT_LINES = 2000;

/** The query that gives an editor panel's page `openidea.editor` (frame-bridge.js). */
export const EDITOR_PANEL_QUERY = "openidea=editor-panel";
/** The query that gives an overlay's page `openidea.overlay` (frame-bridge.js). */
export const OVERLAY_QUERY = "openidea=overlay";
/** The query that gives a plugin dialog's page `openidea.dialog` (frame-bridge.js). */
export const DIALOG_QUERY = "openidea=dialog";

/** A plugin dialog's frame: its page can close the dialog (`openidea.dialog.close()`). */
export interface FrameDialog {
  close(): void;
}

/** Where an overlay floats: one of nine anchors of the window, and its size in pixels. */
export interface OverlayPlacement {
  anchor: string;
  width: number;
  height: number;
}

/** An overlay frame's placement, which its page reads and changes (`openidea.overlay`). */
export interface FrameOverlay {
  get(): OverlayPlacement;
  /** Applies what `args` names (anchor, width, height) and returns the placement; throws on invalid values. */
  place(args: Record<string, unknown>): OverlayPlacement;
}

const finite = (v: unknown, what: string) => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} must be a number`);
  return v;
};

/** Largest text a frame may write in one edit. */
const MAX_EDIT = 64 << 20;

/** The smallest change turning `from` into `to`: their common prefix and suffix stay. */
export function minimalChange(from: string, to: string): TextChange | null {
  if (from === to) return null;
  let start = 0;
  const max = Math.min(from.length, to.length);
  while (start < max && from.charCodeAt(start) === to.charCodeAt(start)) start++;
  let end = 0;
  while (end < max - start && from.charCodeAt(from.length - 1 - end) === to.charCodeAt(to.length - 1 - end)) end++;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

/** Checks a frame's edits against the text they apply to: in range, sorted, not overlapping. */
export function validChanges(value: unknown, length: number): TextChange[] {
  if (!Array.isArray(value) || value.length > 100_000) throw new Error("edits must be an array");
  let at = 0;
  let size = 0;
  return value.map((c: unknown) => {
    const { from, to, insert } = (c ?? {}) as Partial<TextChange>;
    if (!Number.isInteger(from) || !Number.isInteger(to) || typeof insert !== "string")
      throw new Error("an edit is { from, to, insert }");
    if (from! < at || to! < from! || to! > length) throw new Error("edits must be sorted, in range and not overlap");
    size += insert.length;
    if (size > MAX_EDIT) throw new Error("the edit is too large");
    at = to!;
    return { from: from!, to: to!, insert };
  });
}

function validFilters(value: unknown): FileFilter[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .slice(0, 10)
    .filter(
      (f): f is FileFilter =>
        !!f &&
        typeof f.name === "string" &&
        Array.isArray(f.extensions) &&
        f.extensions.every((e: unknown) => typeof e === "string" && /^[\w.+-]{1,32}$/.test(e)),
    )
    .map((f) => ({ name: f.name.slice(0, 64), extensions: f.extensions.slice(0, 20) }));
}

type PageState = { url: string } | { error: string };

/**
 * The `openidea-plugin` URL of the page, or why there is none. Asked again
 * whenever the plugin changes (`plugin`: its info, a new object then): the URL
 * names the installed package's revision, so an update, a reinstall or
 * disabling it reach the frame, and the frame only reloads when the URL is new.
 */
function usePageUrl(pluginId: string, view: string, plugin: unknown, attempt: number) {
  const page = `${pluginId}/${view}`;
  const [state, setState] = useState<{ page: string; attempt: number; value: PageState } | null>(null);
  useEffect(() => {
    let live = true;
    const set = (value: PageState) =>
      live &&
      setState((s) =>
        s?.page === page && s.attempt === attempt && "url" in s.value && "url" in value && s.value.url === value.url
          ? s
          : { page, attempt, value },
      );
    pluginsBackend()
      .webPageUrl(pluginId, view)
      .then(
        (url) => set({ url }),
        (e: unknown) => set({ error: errorText(e) }),
      );
    return () => {
      live = false;
    };
  }, [pluginId, view, page, plugin, attempt]);
  return state?.page === page && state.attempt === attempt ? state.value : null;
}

export interface WebViewProps {
  pluginId: string;
  view: string;
  label: string;
  /** `none` hides the tool window's header row once the frame is ready and overlays corner actions. */
  header?: "default" | "none";
  /** The custom editor's document; none in a tool window. */
  document?: FrameDocument | null;
  /** The backend document, for messages to the plugin's code. */
  doc?: number | null;
  /** Host-validated context for a packaged view opened in an editor tab. */
  initialState?: ViewTabState;
  binaryPath?: string;
  /** The text editor an editor panel follows; none elsewhere. */
  editor?: FrameEditor | null;
  /** An overlay's placement: the frame shows nothing until its page loads and never takes the focus. */
  overlay?: FrameOverlay | null;
  /** A plugin dialog's page: it can close the dialog, and Escape there closes it. */
  pluginDialog?: FrameDialog | null;
}

export function WebView({
  pluginId,
  view,
  label,
  header = "default",
  document = null,
  doc = null,
  initialState,
  binaryPath,
  editor = null,
  overlay = null,
  pluginDialog = null,
}: WebViewProps) {
  const plugin = usePlugins((s) => s.plugins.find((p) => p.id === pluginId));
  const [attempt, setAttempt] = useState(0);
  const page = usePageUrl(pluginId, view, plugin, attempt);
  const [loadedPage, setLoadedPage] = useState<PageState | null>(null);
  const ownHeader = !document && initialState === undefined && header === "none";
  const headless = ownHeader && page !== null && "url" in page && loadedPage === page;
  const inToolWindow = useOwnToolWindowHeader(headless);
  const [headerRequest, setHeaderRequest] = useState<{
    page: PageState | null;
    pluginId: string;
    view: string;
    actions: { refresh: boolean; disabled: boolean };
  } | null>(null);
  const headerActions =
    ownHeader && headerRequest?.page === page && headerRequest.pluginId === pluginId && headerRequest.view === view
      ? headerRequest.actions
      : null;
  const hasCode = plugin?.hasCode ?? false;
  const eventEditor = useMemo(
    () => (binaryPath ? { path: binaryPath, language: "binary", selections: [] } : undefined),
    [binaryPath],
  );
  const clipboard = plugin?.capabilities.some((c) => c.id === "clipboard" && c.granted) ?? false;
  const anyAction = plugin?.capabilities.some((c) => c.id === "ide.commands" && c.granted) ?? false;
  const anyActionRef = useRef(anyAction);
  useEffect(() => {
    anyActionRef.current = anyAction;
  }, [anyAction]);
  const frame = useRef<HTMLIFrameElement>(null);
  const viewTabState = useRef(initialState);
  useEffect(() => {
    viewTabState.current = initialState;
  }, [initialState]);
  const loadedFrameUrl = useRef<string | null>(null);

  const post = useCallback((message: object, transfer: Transferable[] = []) => {
    frame.current?.contentWindow?.postMessage({ tag: FRAME_TAG, ...message }, "*", transfer);
  }, []);
  useEffect(() => {
    if (headless && inToolWindow && headerActions)
      post({ text: JSON.stringify({ op: "view-header-actions", refresh: headerActions.refresh }) });
  }, [headless, inToolWindow, headerActions, post]);
  const postViewTabContext = useCallback(() => {
    if (viewTabState.current !== undefined)
      post({ text: JSON.stringify({ op: "view-tab-context", state: viewTabState.current }) });
  }, [post]);
  useEffect(() => {
    if (page && "url" in page && loadedFrameUrl.current === page.url) postViewTabContext();
  }, [initialState, page, postViewTabContext]);
  useEffect(() => {
    const host = frame.current;
    if (host) return registerFontZoomSurface(host, (delta) => post({ fontZoomDelta: delta }));
  }, [page, post]);
  const postTheme = useCallback(() => {
    const t = frameTheme();
    if (ownHeader) {
      t.vars["--openidea-corner-inset-width"] =
        `${HEADERLESS_CORNER_INSET.width + (headerActions?.refresh ? 26 : 0)}px`;
      t.vars["--openidea-corner-inset-height"] =
        t.vars["--openidea-header-height"] || `${HEADERLESS_CORNER_INSET.height}px`;
    }
    post(frameThemeMessage(t));
  }, [ownHeader, headerActions?.refresh, post]);
  const theme = useSyncExternalStore(subscribeTheme, themeKey, () => "");
  useEffect(postTheme, [theme, postTheme]);

  useEffect(() => editor?.subscribe((event) => post(event)), [editor, post]);

  useLayoutEffect(() => {
    let dialog = false;
    let requestEpoch = 0;
    let requestInstance: string | null = null;
    const retiredRequests = new Set<string>();
    const tokenOf = (token: unknown) => (typeof token === "string" ? token : "legacy");
    const retireRequests = () => {
      if (requestInstance !== null) retiredRequests.add(requestInstance);
      requestInstance = null;
      requestEpoch++;
    };
    const acceptInstance = (token: unknown) => {
      const next = tokenOf(token);
      if (retiredRequests.has(next) || retiredRequests.size >= 1024) return false;
      if (requestInstance !== next) {
        retireRequests();
        requestInstance = next;
      }
      return true;
    };
    const documentBridge = frameDocumentBridge(document, pluginId, view, post, validChanges, minimalChange);
    const handleLogTabMessage = (rawText: string): boolean => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return false;
      }
      if (!parsed || typeof parsed !== "object" || !("op" in parsed) || parsed.op !== "open-log-tab") return false;
      try {
        const data = logTabData(pluginId, view, parsed, rawText.length);
        void editorService().openInput({
          kind: PLUGIN_LOG_EDITOR_KIND,
          key: `pluginLog:${JSON.stringify([pluginId, view, data.key ?? data.title])}`,
          data,
        });
      } catch (err) {
        post({ text: JSON.stringify({ op: "log-error", error: errorText(err) }) });
      }
      return true;
    };
    const handleViewTabMessage = (rawText: string): boolean => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return false;
      }
      if (!parsed || typeof parsed !== "object" || !("op" in parsed)) return false;
      if (parsed.op === "view-header-actions") {
        const request = parsed as { refresh?: unknown; disabled?: unknown };
        if (ownHeader && inToolWindow && typeof request.refresh === "boolean" && typeof request.disabled === "boolean")
          setHeaderRequest({ page, pluginId, view, actions: { refresh: request.refresh, disabled: request.disabled } });
        return true;
      }
      if (parsed.op === "view-tab-ready") {
        postViewTabContext();
        return true;
      }
      if (parsed.op !== "open-view-tab") return false;
      const fail = (error: unknown) =>
        post({ text: JSON.stringify({ op: "view-tab-error", error: errorText(error) }) });
      try {
        const input = viewTabInput(pluginId, parsed, rawText.length);
        void editorService().openInput(input).catch(fail);
      } catch (error) {
        fail(error);
      }
      return true;
    };
    const handleDiffMessage = (rawText: string): boolean => {
      if (!rawText.includes('"open-diff"')) return false;
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return false;
      }
      if (!parsed || typeof parsed !== "object" || !("op" in parsed) || parsed.op !== "open-diff") return false;
      try {
        openPluginDiffRequest(parsed, rawText.length);
      } catch (err) {
        post({ text: JSON.stringify({ op: "diff-error", error: errorText(err) }) });
      }
      return true;
    };
    const handleContentTabMessage = (rawText: string): boolean => {
      if (handleContentTabReplyText(pluginId, rawText)) return true;
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return false;
      }
      if (!parsed || typeof parsed !== "object" || !("op" in parsed) || parsed.op !== "open-content-tab") return false;
      try {
        const data = contentTabData(pluginId, view, parsed, rawText.length);
        const key = contentTabKey(pluginId, view, data.key);
        syncContentTabSession(key, data);
        void editorService().openInput({
          kind: PLUGIN_CONTENT_EDITOR_KIND,
          key,
          data,
        });
      } catch (err) {
        post({ text: JSON.stringify({ op: "content-tab-error", error: errorText(err) }) });
      }
      return true;
    };
    const offContentSender = registerContentTabSender(pluginId, view, (message) => post(message));
    const createPtys = () =>
      ptyBridge(pluginId, webPtyBackend(pluginId, view), (message) => post({ text: JSON.stringify(message) }));
    let ptys = createPtys();
    const resetPtys = () => {
      ptys.close();
      ptys = createPtys();
    };
    const offProject = useProject.subscribe((state, previous) => {
      if (state.project !== previous.project) {
        resetPtys();
        requestEpoch++;
      }
    });
    const pluginKey = (plugins: ReturnType<typeof usePlugins.getState>["plugins"]) => {
      const p = plugins.find((p) => p.id === pluginId);
      return p && JSON.stringify([p.path, p.version, p.enabled, p.status, p.capabilities]);
    };
    const offPlugins = usePlugins.subscribe((state, previous) => {
      if (pluginKey(state.plugins) !== pluginKey(previous.plugins)) {
        resetPtys();
        const before = previous.plugins.find((p) => p.id === pluginId);
        const after = state.plugins.find((p) => p.id === pluginId);
        const live = (status: string | undefined) =>
          status === "active" || status === "inactive" || status === "static";
        if (
          !after ||
          !live(after.status) ||
          before?.path !== after.path ||
          before?.version !== after.version ||
          before?.enabled !== after.enabled ||
          JSON.stringify(before?.capabilities) !== JSON.stringify(after.capabilities)
        ) {
          documentBridge.reset();
          retireRequests();
        }
      }
    });
    const onUnload = () => {
      ptys.close();
      documentBridge.reset();
      retireRequests();
    };
    window.addEventListener("pagehide", onUnload);
    const currentFrame = frame.current;
    // A navigation keeps the iframe's WindowProxy, but must drop its old sessions.
    let loaded = false;
    const onLoad = () => {
      // New frame requests can arrive before load; its instance already retires the old requests.
      if (loaded) resetPtys();
      loaded = true;
    };
    currentFrame?.addEventListener("load", onLoad);

    const livePlugin = () =>
      usePlugins.getState().plugins.find((p) => p.id === pluginId && p.enabled && isLive(p.status));
    const hasGrant = (grant: string) => livePlugin()?.capabilities.some((c) => c.id === grant && c.granted) ?? false;
    const documentAllowed = (op: string) =>
      hasGrant("editor.read") &&
      (["document.get", "document.bytes", "document.size", "document.readRange"].includes(op) ||
        hasGrant("editor.write"));
    const run = async (
      op: string,
      args: Record<string, unknown>,
      source: Window | null,
    ): Promise<[unknown, Transferable[]?]> => {
      switch (op) {
        case "clipboard.writeText":
        case "clipboard.readText": {
          if (!hasGrant("clipboard")) throw new Error(tx("Clipboard permission is required."));
          if (op === "clipboard.writeText") {
            if (typeof args.text !== "string" || new TextEncoder().encode(args.text).length > 1 << 20)
              throw new Error(tx("Clipboard text exceeds 1 MiB."));
            await writeClipboardText(args.text);
            return [null];
          }
          if (!navigator.clipboard?.readText) throw new Error(tx("Clipboard reading is unavailable. Use Paste."));
          const text = await navigator.clipboard.readText();
          if (!hasGrant("clipboard") || frame.current?.contentWindow !== source)
            throw new Error(tx("Clipboard permission is required."));
          if (new TextEncoder().encode(text).length > 1 << 20) throw new Error(tx("Clipboard text exceeds 1 MiB."));
          return [text];
        }
        case "editor.get":
        case "editor.viewport":
        case "editor.scrollTo":
        case "editor.scrollBy":
        case "editor.highlights":
        case "editor.problems":
        case "editor.folded":
        case "editor.selections":
        case "editor.changes":
        case "editor.wrapped": {
          if (!editor) throw new Error("this view is not an editor panel");
          if (op === "editor.get") return [editor.get()];
          if (op === "editor.problems") return [editor.problems()];
          if (op === "editor.folded") return [editor.folded()];
          if (op === "editor.selections") return [editor.selections()];
          if (op === "editor.changes") return [editor.changes()];
          if (op === "editor.viewport") return [editor.viewport()];
          if (op === "editor.scrollTo") return [editor.scrollTo(finite(args.line, "line"))];
          if (op === "editor.scrollBy") return [editor.scrollBy(finite(args.pixels, "pixels"))];
          const from = finite(args.fromLine, "fromLine");
          const to = finite(args.toLine, "toLine");
          if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from)
            throw new Error("lines are 0 ≤ fromLine ≤ toLine, whole numbers");
          if (to - from > MAX_HIGHLIGHT_LINES) throw new Error(`at most ${MAX_HIGHLIGHT_LINES} lines at a time`);
          return [op === "editor.wrapped" ? editor.wrapped(from, to) : editor.highlights(from, to)];
        }
        case "dialog.close": {
          if (!pluginDialog) throw new Error("this view is not a dialog");
          pluginDialog.close();
          return [null];
        }
        case "overlay.get":
        case "overlay.place": {
          if (!overlay) throw new Error("this view is not an overlay");
          return [op === "overlay.get" ? overlay.get() : overlay.place(args)];
        }
        case "saveFile":
        case "openFile": {
          // One dialog at a time per frame.
          if (dialog) throw new Error("a file dialog is already open");
          dialog = true;
          try {
            const filters = validFilters(args.filters);
            if (op === "openFile") {
              const file = await pluginsBackend().openWebFile(filters);
              return file ? [file, [file.data.buffer]] : [null];
            }
            if (!(args.bytes instanceof Uint8Array)) throw new Error("data must be bytes");
            const name = typeof args.name === "string" ? args.name.slice(0, 255) : "untitled";
            return [await pluginsBackend().saveWebFile(name, filters, args.bytes)];
          } finally {
            dialog = false;
          }
        }
        default:
          throw new Error(`unknown request ${op}`);
      }
    };
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as {
        tag?: unknown;
        text?: unknown;
        call?: unknown;
        cancelCall?: unknown;
        op?: unknown;
        args?: unknown;
        key?: unknown;
        instance?: unknown;
        hostReply?: unknown;
        documentDisconnect?: unknown;
        value?: unknown;
        error?: unknown;
        focus?: unknown;
      } | null;
      if (m?.tag !== FRAME_TAG) return;
      if (documentBridge.receive(m)) return;
      if (m.documentDisconnect === true) {
        documentBridge.disconnect(m.instance);
        if (tokenOf(m.instance) === requestInstance) retireRequests();
        return;
      }
      if (m.focus === true) {
        const host = frame.current.ownerDocument;
        if (host.activeElement === frame.current && host.hasFocus()) notifyFocusElement(frame.current);
      } else if (m.key && typeof m.key === "object") {
        if (typeof m.instance === "string" && !acceptInstance(m.instance)) return;
        // A shortcut the page didn't handle: as if pressed on the frame, for the IDE's keymap. The
        // page can post one at any time and can take the focus, but it cannot fake the user's own
        // input, so it counts only right after the user pressed a key or clicked in the frame.
        const host = frame.current.ownerDocument;
        const activation = host.defaultView?.navigator.userActivation;
        if (host.activeElement !== frame.current || !host.hasFocus() || (activation && !activation.isActive)) return;
        const k = m.key as KeyboardEventInit;
        const init: KeyboardEventInit = {};
        for (const f of ["key", "code"] as const) if (typeof k[f] === "string") init[f] = k[f];
        for (const f of ["metaKey", "ctrlKey", "altKey", "shiftKey", "repeat"] as const) init[f] = k[f] === true;
        dispatchForwardedKey(frame.current, init, anyActionRef.current);
      } else if (typeof m.call === "number" && typeof m.op === "string") {
        const id = m.call;
        const instance = m.instance;
        if (!acceptInstance(instance)) {
          post({
            instance,
            reply: id,
            error: tx("The plugin view changed before the request finished."),
            code: "stale",
          });
          return;
        }
        const atEpoch = requestEpoch;
        const documentOp = m.op.startsWith("document.") ? m.op : null;
        const request = documentOp
          ? documentAllowed(documentOp)
            ? documentBridge.run(documentOp, (m.args ?? {}) as Record<string, unknown>, instance)
            : Promise.reject(new Error(tx("The document plugin is unavailable or missing permissions.")))
          : run(m.op, (m.args ?? {}) as Record<string, unknown>, frame.current.contentWindow);
        request.then(
          ([value, transfer]) => {
            if (atEpoch !== requestEpoch || tokenOf(instance) !== requestInstance)
              post({
                instance,
                reply: id,
                error: tx("The plugin view changed before the request finished."),
                code: "stale",
              });
            else if (documentOp && !documentAllowed(documentOp))
              post({ instance, reply: id, error: tx("The document plugin is unavailable or missing permissions.") });
            else post({ instance, reply: id, value }, transfer);
          },
          (err: unknown) => {
            const stale = atEpoch !== requestEpoch || tokenOf(instance) !== requestInstance;
            post({
              instance,
              reply: id,
              error: stale ? tx("The plugin view changed before the request finished.") : errorText(err),
              code: stale ? "stale" : err instanceof Error && "code" in err ? err.code : undefined,
            });
          },
        );
      } else if (typeof m.text === "string") {
        if (typeof m.instance === "string" && !acceptInstance(m.instance)) return;
        if (handleViewTabMessage(m.text)) return;
        if (handleLogTabMessage(m.text)) return;
        if (handleContentTabMessage(m.text)) return;
        if (handleDiffMessage(m.text)) return;
        if (ptys.handle(m.text)) return;
        if (hasCode) {
          const rawText = m.text;
          pluginsBackend()
            .viewEvent(pluginId, view, { kind: "message", text: rawText }, doc, eventEditor)
            .catch((err: unknown) => {
              const message = errorText(err);
              console.warn(`plugin ${pluginId}: ${message}`);
              const reply = buildViewEventErrorReply(rawText, message);
              if (reply) post({ text: reply });
            });
        }
      }
    };
    window.addEventListener("message", onMessage);
    const off = onViewMessage(pluginId, view, (text) => post({ text }));
    return () => {
      retireRequests();
      window.removeEventListener("message", onMessage);
      documentBridge.dispose();
      off();
      offContentSender();
      ptys.close();
      offPlugins();
      offProject();
      window.removeEventListener("pagehide", onUnload);
      currentFrame?.removeEventListener("load", onLoad);
    };
  }, [
    pluginId,
    view,
    document,
    doc,
    eventEditor,
    editor,
    overlay,
    pluginDialog,
    hasCode,
    post,
    page,
    postViewTabContext,
    ownHeader,
    inToolWindow,
  ]);

  // An overlay floats over the workbench: no spinner or error card in its place.
  if (overlay && (!page || "error" in page)) return null;
  if (!page)
    return (
      <div className={styles.empty}>
        <Spinner label={tx("Loading")} />
      </div>
    );
  if ("error" in page)
    return (
      <EmptyState
        className={styles.empty}
        title={tx`Cannot show ${label}`}
        actions={
          <Button size="small" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </Button>
        }
      >
        {page.error}
      </EmptyState>
    );
  const frameQuery = editor ? EDITOR_PANEL_QUERY : overlay ? OVERLAY_QUERY : pluginDialog ? DIALOG_QUERY : null;
  // No `allow-same-origin`: an opaque origin without access to the IDE. `onLoad` sends the theme.
  const iframe = (
    <iframe
      ref={frame}
      className={styles.frame}
      data-plugin-webview={pluginId}
      title={label}
      sandbox="allow-scripts"
      allow={clipboard ? "clipboard-read; clipboard-write" : undefined}
      tabIndex={overlay ? -1 : undefined}
      src={frameQuery ? `${page.url}${page.url.includes("?") ? "&" : "?"}${frameQuery}` : page.url}
      onLoad={() => {
        postTheme();
        loadedFrameUrl.current = page.url;
        postViewTabContext();
        setLoadedPage(page);
      }}
    />
  );
  if (!ownHeader) return iframe;
  return (
    <div className={styles.webWrap}>
      {headless && (
        <ToolWindowCornerActions className={styles.cornerActions}>
          {headerActions?.refresh && (
            <IconButton
              icon="refresh"
              title={tx("Refresh")}
              size="small"
              iconSize={16}
              disabled={headerActions.disabled}
              onClick={() => post({ text: JSON.stringify({ op: "view-refresh" }) })}
            />
          )}
        </ToolWindowCornerActions>
      )}
      {iframe}
    </div>
  );
}
