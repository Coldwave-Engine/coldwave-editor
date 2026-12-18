/**
 * Plugin custom editors (`[[contributes.customEditors]]`): a file matching
 * the declared patterns opens in a tab whose content the plugin renders from
 * the file's document. The tab joins the document shared by every editor of
 * the file (`attachDocument`), so:
 *
 * - the plugin edits the document (versioned `apply-edits`), and a text tab
 *   of the same file shows the change at once — and the other way round;
 * - Undo / Redo work on the document's one history: the text tab's when one
 *   is open, else this tab's own;
 * - unsaved changes, Save, and the close prompts are the document's.
 */
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useMemo, useState } from "react";
import { attachDocument, registerDocumentSaveGuard, type DocumentAttachment } from "@/editor/api";
import { tx } from "@/platform/i18n";
import { EmptyState, Spinner } from "@/ui";
import {
  editorService,
  notifyEditorDocumentChanged,
  type EditorDocumentLifecycle,
  type EditorInput,
} from "@/workbench/contributions";
import { pluginsBackend } from "../backend";
import { PluginView } from "./PluginView";
import { WebView } from "./WebView";
import { BoundDocument, attachmentOwner, type FrameDocument } from "./boundDocument";
import styles from "./PluginView.module.css";

export const CUSTOM_EDITOR_KIND = "pluginEditor";

export interface CustomEditorData {
  pluginId: string;
  editorId: string;
  title: string;
  /** A web page of the package (`web`) rather than content the code renders. */
  web?: boolean;
  binary?: boolean;
}

export interface CustomEditorDecl {
  id: string;
  title: string;
  patterns: string[];
  titleSuffixes?: string[];
  priority: "default" | "option";
  /** `tab`: its own tab; `split` / `preview`: beside the text editor, starting in that layout. */
  layout?: "tab" | "split" | "preview";
  web?: string;
  binary?: boolean;
}

export function customEditorInput(pluginId: string, decl: CustomEditorDecl, path: string): EditorInput {
  const data: CustomEditorData = {
    pluginId,
    editorId: decl.id,
    title: decl.title,
    web: !!decl.web,
    ...(decl.binary ? { binary: true } : {}),
  };
  return { kind: CUSTOM_EDITOR_KIND, key: `${CUSTOM_EDITOR_KIND}:${pluginId}/${decl.id}:${path}`, path, data };
}

/** File name glob (`*`, `?`, `[abc]`, `{a,b}`), case-insensitive. */
export function matchesPattern(pattern: string, name: string): boolean {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "{") {
      const end = pattern.indexOf("}", i);
      if (end < 0) re += "\\{";
      else {
        re += `(?:${pattern
          .slice(i + 1, end)
          .split(",")
          .map((p) => p.replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))
          .join("|")})`;
        i = end;
      }
    } else if (c === "[") {
      const end = pattern.indexOf("]", i);
      if (end < 0) re += "\\[";
      else {
        re += pattern.slice(i, end + 1);
        i = end;
      }
    } else re += c.replace(/[.+^$()|\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i").test(name);
}

export function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Display-only: keep the full path and persisted editor identity unchanged. */
export function customEditorTitle(input: EditorInput, suffixes: readonly string[] = []): string {
  const name = basename(input.path ?? input.key);
  const lower = name.toLowerCase();
  const suffix = suffixes.filter((value) => lower.endsWith(value.toLowerCase())).sort((a, b) => b.length - a.length)[0];
  const stem = suffix ? name.slice(0, -suffix.length) : name;
  return stem.trim() ? stem : name;
}

// --- sessions: one per document shown by a custom editor (splits share it) -----------

interface Session {
  attachment: DocumentAttachment;
  view: EditorView;
  revision: number;
  listeners: Set<(revision: number) => void>;
  frameDocument: BoundDocument;
  cancelTimer: () => void;
  disposeSaveGuard: () => void;
  discarded: boolean;
}

const sessions = new Map<string, Promise<Session>>();
const sessionsByPath = new Map<string, Promise<Session>>();
const previewReferences = new Map<string, number>();
const settled = new Map<string, Session>();
const RENDER_DELAY_MS = 120;

function session(key: string, path: string): Promise<Session> {
  const current = sessions.get(key);
  if (current) return current;
  let pending = sessionsByPath.get(path);
  if (!pending) {
    pending = attachDocument(path, { sharedHistory: true }).then((attachment) => {
      const listeners = new Set<(revision: number) => void>();
      let timer: ReturnType<typeof setTimeout> | null = null;
      let document: BoundDocument | null = null;
      const changed = () => {
        document?.changed();
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          void attachment.synced().then(() => {
            state.revision++;
            for (const listener of listeners) listener(state.revision);
          });
        }, RENDER_DELAY_MS);
      };
      const view = new EditorView({
        dispatchTransactions: attachment.dispatchTransactions,
        state: EditorState.create({
          doc: attachment.text(),
          extensions: [attachment.extension, EditorView.updateListener.of((update) => update.docChanged && changed())],
        }),
      });
      document = new BoundDocument(
        attachmentOwner(
          attachment,
          basename(path),
          () => view.state.doc.toString(),
          () => pluginsBackend().readFileBytes(path),
          notifyEditorDocumentChanged,
        ),
      );
      const state: Session = {
        attachment,
        view,
        revision: 0,
        discarded: false,
        listeners,
        frameDocument: document,
        cancelTimer: () => timer && clearTimeout(timer),
        disposeSaveGuard: registerDocumentSaveGuard({
          doc: attachment.doc,
          run: (write, reason) => document!.saveWithBarrier(write, reason),
        }),
      };
      return state;
    });
    sessionsByPath.set(path, pending);
    const created = pending;
    pending.catch(() => {
      if (sessionsByPath.get(path) === created) sessionsByPath.delete(path);
      for (const [owner, value] of sessions) if (value === created) sessions.delete(owner);
    });
  }
  sessions.set(key, pending);
  const owned = pending;
  void pending.then(
    (state) => {
      if (sessions.get(key) === owned) settled.set(key, state);
    },
    () => {},
  );
  return pending;
}

async function closeSession(key: string) {
  const pending = sessions.get(key);
  sessions.delete(key);
  settled.delete(key);
  if (!pending) return;
  const state = await pending.catch(() => null);
  if (!state) return;
  if ([...sessions.values()].includes(pending)) {
    state.discarded = false;
    state.frameDocument.cancelClose();
    return;
  }
  for (const [path, value] of sessionsByPath) if (value === pending) sessionsByPath.delete(path);
  state.cancelTimer();
  state.disposeSaveGuard();
  state.frameDocument.dispose();
  state.attachment.release({ autoSave: !state.discarded });
  state.view.destroy();
}

async function withSession<T>(input: EditorInput, f: (s: Session) => T | Promise<T>): Promise<T | undefined> {
  const pending = sessions.get(input.key);
  return pending ? f(await pending) : undefined;
}

export const customEditorDocument: EditorDocumentLifecycle = {
  isDirty: (input) => settled.get(input.key)?.frameDocument.isDirty() ?? false,
  sharedDocumentId: (input) => settled.get(input.key)?.attachment.doc,
  flush: async (input) => {
    await withSession(input, (s) => s.frameDocument.flush());
  },
  prepareLayout: async (input) => (await withSession(input, (s) => s.frameDocument.prepareLayout())) ?? (() => {}),
  save: async (input) => {
    await withSession(input, (s) => s.frameDocument.save());
  },
  prepareClose: async (input) => {
    await withSession(input, (s) => s.frameDocument.prepareClose());
  },
  cancelClose: (input) => {
    const state = settled.get(input.key);
    if (state) {
      state.discarded = false;
      state.frameDocument.cancelClose();
    }
  },
  discard: async (input) => {
    await withSession(input, async (s) => {
      await s.frameDocument.discard();
      s.discarded = true;
    });
  },
  close: (input) => closeSession(input.key),
  undo: async (input) => {
    await withSession(input, (s) => s.frameDocument.history("undo"));
  },
  redo: async (input) => {
    await withSession(input, (s) => s.frameDocument.history("redo"));
  },
};

type SessionState = { session: Session; revision: number } | { error: string } | null;

/** The session `key` of `path`, kept for as long as the component shows it. */
function useSession(key: string, path: string, release: boolean): SessionState {
  const [state, setState] = useState<SessionState>(null);
  useEffect(() => {
    let live = true;
    let off = () => {};
    if (release) previewReferences.set(key, (previewReferences.get(key) ?? 0) + 1);
    session(key, path).then(
      (s) => {
        if (!live) return;
        settled.set(key, s);
        const listener = (revision: number) => setState({ session: s, revision });
        s.listeners.add(listener);
        off = () => s.listeners.delete(listener);
        setState({ session: s, revision: s.revision });
      },
      (e: unknown) => live && setState({ error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
      off();
      // A tab's session lives until the tab closes (its lifecycle); a preview's until it unmounts.
      if (release) {
        const remaining = (previewReferences.get(key) ?? 1) - 1;
        if (remaining) previewReferences.set(key, remaining);
        else {
          previewReferences.delete(key);
          void closeSession(key);
        }
      }
    };
  }, [key, path, release]);
  return state;
}

function SessionBody({
  state,
  pluginId,
  editorId,
  web,
  label,
  path,
}: {
  state: Exclude<SessionState, null | { error: string }>;
  pluginId: string;
  editorId: string;
  web: boolean;
  label: string;
  path: string;
}) {
  const { session: s, revision } = state;
  if (web)
    return (
      <WebView pluginId={pluginId} view={editorId} label={label} document={s.frameDocument} doc={s.attachment.doc} />
    );
  return (
    <PluginView
      pluginId={pluginId}
      view={editorId}
      doc={s.attachment.doc}
      revision={revision}
      label={label}
      key={path}
    />
  );
}

export function CustomEditor({ input }: { input: EditorInput }) {
  return (input.data as CustomEditorData).binary ? (
    <BinaryCustomEditor input={input} />
  ) : (
    <DocumentCustomEditor input={input} />
  );
}

function BinaryCustomEditor({ input }: { input: EditorInput }) {
  const { pluginId, editorId, title } = input.data as CustomEditorData;
  const path = input.path!;
  const name = basename(path);
  const document = useMemo<FrameDocument>(
    () => ({
      read: () => ({ version: 0, text: "", readOnly: true, name }),
      bytes: () => pluginsBackend().readFileBytes(path),
      size: async () => (await pluginsBackend().readFileRange(path, 0, 0)).total,
      readRange: async (offset, length) => (await pluginsBackend().readFileRange(path, offset, length)).data,
      edit: () => {
        throw new Error("the document is read-only");
      },
      subscribe: () => () => {},
    }),
    [path, name],
  );
  return (
    <WebView pluginId={pluginId} view={editorId} document={document} binaryPath={path} label={tx`${title}: ${name}`} />
  );
}

function DocumentCustomEditor({ input }: { input: EditorInput }) {
  const data = input.data as CustomEditorData;
  const state = useSession(input.key, input.path ?? "", false);

  if (!state)
    return (
      <div className={styles.empty}>
        <Spinner label={tx("Loading")} />
      </div>
    );
  if ("error" in state)
    return (
      <EmptyState className={styles.empty} title={tx`Cannot open ${basename(input.path ?? "")}`}>
        {state.error}
      </EmptyState>
    );
  return (
    <div className={styles.view}>
      <SessionBody
        state={state}
        pluginId={data.pluginId}
        editorId={data.editorId}
        web={!!data.web}
        label={tx`${data.title}: ${basename(input.path ?? "")}`}
        path={input.path ?? ""}
      />
      <div className={styles.status}>
        <button
          type="button"
          className={styles.textButton}
          onClick={() => input.path && void editorService().openFile(input.path, { asText: true })}
        >
          {tx("Open as Text")}
        </button>
      </div>
    </div>
  );
}

/**
 * A custom editor beside the text editor (`layout = "split"` / `"preview"`):
 * the same document, so each follows the other's edits.
 */
export function CustomEditorPreview({
  pluginId,
  decl,
  path,
}: {
  pluginId: string;
  decl: CustomEditorDecl;
  path: string;
}) {
  const key = useMemo(() => `pluginPreview:${pluginId}/${decl.id}:${path}`, [pluginId, decl.id, path]);
  const state = useSession(key, path, true);
  const label = tx`${decl.title}: ${basename(path)}`;
  if (!state)
    return (
      <div className={styles.empty}>
        <Spinner label={tx("Loading")} />
      </div>
    );
  if ("error" in state)
    return (
      <EmptyState className={styles.empty} title={tx`Cannot open ${basename(path)}`}>
        {state.error}
      </EmptyState>
    );
  return (
    <div className={styles.view}>
      <SessionBody state={state} pluginId={pluginId} editorId={decl.id} web={!!decl.web} label={label} path={path} />
    </div>
  );
}
