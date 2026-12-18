/** Eager document ownership and events; the editor model loads with the first document. */
import { tx } from "@/platform/i18n";
import { create } from "zustand";
import type { Annotation, ChangeSet, EditorState, Transaction } from "@codemirror/state";
import type { DocId, DocumentInfo, LineEnding, OutlineItem, Settings } from "@/platform/ipc";
import { _emitEditorEvent, useEditorRegistry } from "@/editor/api";
import { isUntitledUri, isVirtualUri } from "@/platform/virtualDocs";
import type { DocBackend, LanguageInfo } from "../backend";
import { backendFolds, type BackendFold } from "../cm/folding";
import { logError } from "@/platform/errorLog";
import { frameScheduler, type Scheduler } from "../sync/scheduler";
import { loadLanguageInfos } from "../cm/languageCatalog";
import { WorkspaceHistory } from "./workspaceHistory";
import { loadDocumentModel } from "./engine";
import type { DocModel } from "./docModel";
export type { DocModel } from "./docModel";

/**
 * Whether a comment fold is the file header (as opposed to a documentation
 * comment). Both conditions must hold: the fold sits at the top of the file
 * (its first line is at or before the first code line) and that line starts
 * with a comment token. Otherwise ordinary documentation comments further down
 * would follow the file-header toggle. A Python module docstring opens with
 * quotes, so it is documentation even though it is the first thing in the file.
 *
 * Line numbers are 1-based; `firstCodeLine` is 0 when the file has no code line
 * (only blanks / shebang), in which case nothing is a header.
 */
export function isFileHeaderFold(
  foldLine: number,
  firstCodeLine: number,
  line: string,
  lineComment: string | null | undefined,
  blockComment: readonly [string, string] | null | undefined,
): boolean {
  if (firstCodeLine === 0 || foldLine > firstCodeLine) return false;
  const text = line.trimStart();
  if (lineComment && text.startsWith(lineComment)) return true;
  if (blockComment && text.startsWith(blockComment[0])) return true;
  return false;
}

/** 1-based number of the first line that is neither blank nor a shebang; 0 when there is none. */
export function firstCodeLine(state: EditorState): number {
  for (let n = 1; n <= state.doc.lines; n++) {
    const t = state.doc.line(n).text.trim();
    if (t && !t.startsWith("#!")) return n;
  }
  return 0;
}

/** Whether comment fold `r` is the file header (see `isFileHeaderFold`). */
export function isHeaderComment(state: EditorState, r: BackendFold, firstCode: number, info: LanguageInfo | undefined) {
  const first = state.doc.lineAt(r.from);
  return isFileHeaderFold(first.number, firstCode, first.text, info?.lineComment, info?.blockComment);
}

/** The documentation comment folds: every comment fold but the file header. */
export function docCommentFolds(state: EditorState, info: LanguageInfo | undefined): BackendFold[] {
  const firstCode = firstCodeLine(state);
  return (state.field(backendFolds, false) ?? []).filter(
    (r) => r.kind === "comment" && !isHeaderComment(state, r, firstCode, info),
  );
}

/** User events of edits that put back text from the VCS version: a diff's revert arrow, a gutter rollback. */
const RESTORE_EVENTS = ["revert", "input.rollback"];

/** Whether `tr` (or an edit with user event `event`) puts back text from the VCS version. */
export function restoresVcsText(tr: Transaction | string): boolean {
  return typeof tr === "string"
    ? RESTORE_EVENTS.some((e) => tr === e || tr.startsWith(`${e}.`))
    : RESTORE_EVENTS.some((e) => tr.isUserEvent(e));
}

export type Banner = "binary" | "tooLarge" | "readOnly" | "library" | null;

/** A view attached to a document outside the tab system (see `attachment.ts`). */
export interface DocAttachmentTarget {
  /** Applies changes that are already in the model (another view / the backend). */
  applyExternal(changes: ChangeSet, annotations: Annotation<unknown>[]): void;
  /** Secondary views that share the text tab's undo history hand it over as tabs open/close. */
  historyState?(): EditorState | null;
  adoptHistory?(state: EditorState): void;
}

export interface DocMeta {
  doc: DocId;
  path: string;
  language: string;
  uiMode: string | null;
  encoding: string;
  hasBom: boolean;
  lineEnding: LineEnding;
  readOnly: boolean;
  dirty: boolean;
  /** "Reload with Encoding" can re-decode this document's source bytes. */
  canReloadEncoding: boolean;
  banner: Banner;
  indent: { tabSize: number; insertSpaces: boolean };
}

/** Reactive per-path document metadata (tabs, status bar, banners). */
export const useDocMeta = create<Record<string, DocMeta>>(() => ({}));
/** Outline per path for breadcrumbs (refreshed after edits settle). */
export const useOutline = create<Record<string, OutlineItem[]>>(() => ({}));

export interface ManagerHost {
  generation?(): number;
  /** Stable backend owner; null while project routing is changing. */
  origin?(): unknown;
  whenSettled?(): Promise<void>;
  settings(): Settings | null | undefined;
  notify(n: { level: "info" | "warning" | "error"; title: string; body?: string }): void;
  /**
   * An untitled buffer's explicit save: asks for a path, writes the buffer
   * there and re-points the model. `false` = cancelled or failed.
   */
  saveAs?(model: DocModel): Promise<boolean>;
}

export class DocumentManager {
  readonly workspaceHistory = new WorkspaceHistory(
    async () => {
      await Promise.all([...this.byPath.values()].map((m) => m.sync.whenIdle()));
    },
    (n) => this.notify(n),
  );
  readonly byPath = new Map<string, DocModel>();
  readonly byId = new Map<DocId, DocModel>();
  /** Every model sharing a backend document; a file open under two path spellings has more than one. */
  private readonly byDoc = new Map<DocId, Set<DocModel>>();
  private opening = new Map<string, { generation: number; origin: unknown; promise: Promise<DocModel> }>();
  private releasing = new WeakMap<DocModel, object>();
  private construction = new Map<number, Map<string, { count: number; models: Set<DocModel> }>>();
  private owners = new WeakMap<DocModel, { generation: number; origin: unknown }>();
  private releaseOptions = new WeakMap<DocModel, { autoSave?: boolean }>();
  contributionsVersion = 0;
  private disposers: Array<() => void> = [];

  constructor(
    readonly backend: DocBackend,
    private host: ManagerHost,
    readonly scheduler: Scheduler = frameScheduler,
  ) {}

  settings() {
    return this.host.settings();
  }

  notify(n: Parameters<ManagerHost["notify"]>[0]) {
    this.host.notify(n);
  }

  start() {
    this.disposers.push(
      this.workspaceHistory.start(),
      this.backend.onPatched((e) => this.modelsOf(e.doc).forEach((m) => m.sync.remote(e))),
      this.backend.onLanguage?.((e) => this.modelsOf(e.doc).forEach((m) => m.setLanguage(e.language, e.uiMode))) ??
        (() => {}),
      this.backend.onDirty((e) => this.modelsOf(e.doc).forEach((m) => m.onBackendDirty(e))),
    );
    let prev = useEditorRegistry.getState().contributions;
    this.disposers.push(
      useEditorRegistry.subscribe((s) => {
        if (s.contributions === prev) return;
        prev = s.contributions;
        this.contributionsVersion++;
        for (const m of this.byPath.values()) for (const slot of m.slots) slot.syncContributions();
      }),
    );
    void loadLanguageInfos(this.backend);
  }

  stop() {
    this.disposers.splice(0).forEach((d) => d());
    this.byDoc.clear();
  }

  private generation() {
    return this.host.generation?.() ?? 0;
  }
  private origin() {
    return this.host.origin ? this.host.origin() : this.generation();
  }

  async whenSettled() {
    if (this.origin() === null) await this.host.whenSettled?.();
  }

  private async closeOwned(doc: DocId, origin: unknown) {
    await this.whenSettled();
    if (origin !== null && origin === this.origin()) await this.backend.close(doc);
  }

  ownsBackend(model: DocModel): boolean {
    const owner = this.owners.get(model);
    return !!owner && owner.origin !== null && owner.origin === this.origin();
  }

  isCurrent(model: DocModel): boolean {
    return (
      !model.closed &&
      this.ownsBackend(model) &&
      this.owners.get(model)?.generation === this.generation() &&
      this.byPath.get(model.path) === model
    );
  }

  get(path: string): DocModel | undefined {
    const model = this.byPath.get(path);
    return model && this.isCurrent(model) ? model : undefined;
  }

  private modelsOf(doc: DocId): DocModel[] {
    const models = this.byDoc.get(doc);
    return models ? [...models] : [];
  }

  private remember(model: DocModel) {
    this.byId.set(model.doc, model);
    const models = this.byDoc.get(model.doc) ?? new Set<DocModel>();
    models.add(model);
    this.byDoc.set(model.doc, models);
  }

  private forgetModel(model: DocModel) {
    const models = this.byDoc.get(model.doc);
    if (!models) return;
    models.delete(model);
    if (!models.size) this.byDoc.delete(model.doc);
  }

  /** Registers a backend document opened outside `acquire` (a minted untitled buffer). */
  async adopt(info: DocumentInfo): Promise<DocModel> {
    const generation = this.generation();
    const origin = this.origin();
    const { DocModel } = await loadDocumentModel();
    await this.whenSettled();
    if (origin === null || origin !== this.origin() || generation !== this.generation()) {
      void this.closeOwned(info.id, origin).catch(() => {});
      throw new Error(tx("The project changed while opening the document"));
    }
    const model = new DocModel(this, info);
    this.owners.set(model, { generation, origin });
    void model.loadLanguage();
    this.byPath.set(model.path, model);
    this.remember(model);
    _emitEditorEvent({ type: "docOpened", doc: model.doc, path: model.path, language: info.language });
    return model;
  }

  /** An untitled buffer's explicit save (Save As); `false` = cancelled or failed. */
  saveAs(model: DocModel): Promise<boolean> {
    return this.isCurrent(model) ? (this.host.saveAs?.(model) ?? Promise.resolve(false)) : Promise.resolve(false);
  }

  /** Save As re-pointed `model` from its untitled URI to a real file path. */
  retarget(model: DocModel, info: DocumentInfo) {
    if (!this.isCurrent(model) || model.path === info.path) return;
    this.byPath.delete(model.path);
    this.byPath.set(info.path, model);
    model.retarget(info);
  }

  /** Opens (or returns the already open) document model for `path`. */
  acquire(path: string): Promise<DocModel> {
    const existing = this.get(path);
    if (existing) {
      // A reopened file reuses this model; the ranges it touched before say nothing about the
      // text the new tab starts from, and only poison save-time whitespace trimming.
      if (!existing.getMeta().dirty) existing.modified.clear();
      return Promise.resolve(existing);
    }
    const generation = this.generation();
    const origin = this.origin();
    if (origin === null) return Promise.reject(new Error(tx("The project is changing while opening the document")));
    const current = () => generation === this.generation() && origin === this.origin();
    const entry = this.opening.get(path);
    let p = entry?.generation === generation && entry.origin === origin ? entry.promise : undefined;
    if (!p) {
      p = (async () => {
        const catalog = loadLanguageInfos(this.backend);
        const opening = isUntitledUri(path)
          ? this.backend.openUntitled(path)
          : isVirtualUri(path)
            ? this.backend.openVirtual(path)
            : this.backend.open(path);
        const engine = loadDocumentModel();
        void Promise.all([catalog, import("../cm/languages")])
          .then(([, modes]) => {
            const desc = modes.findLanguageDescription(modes.uiModeForPath(path) ?? null, path);
            if (desc) return modes.loadSupport(desc);
          })
          .catch(() => {});
        const [info, { DocModel }] = await Promise.all([opening, engine, catalog]).catch((error: unknown) => {
          void opening.then((info) => this.closeOwned(info.id, origin)).catch(() => {});
          throw error;
        });
        await this.whenSettled();
        if (!current()) {
          void this.closeOwned(info.id, origin).catch(() => {});
          throw new Error(tx("The project changed while opening the document"));
        }
        const raced = this.get(path);
        if (raced) {
          void this.backend.close(info.id);
          return raced;
        }
        const model = new DocModel(this, info);
        this.owners.set(model, { generation, origin });
        // The first slot must include the lazy mode, not briefly render plain text.
        await model.loadLanguage();
        await this.whenSettled();
        if (!current()) {
          model.dispose();
          void this.closeOwned(info.id, origin).catch(() => {});
          if (useDocMeta.getState()[path] === model.getMeta()) {
            useDocMeta.setState((state) => {
              const next = { ...state };
              delete next[path];
              return next;
            }, true);
          }
          throw new Error(tx("The project changed while opening the document"));
        }
        this.byPath.set(path, model);
        this.remember(model);
        this.construction.get(generation)?.get(path)?.models.add(model);
        _emitEditorEvent({ type: "docOpened", doc: model.doc, path, language: info.language });
        return model;
      })().finally(() => {
        if (this.opening.get(path)?.promise === p) this.opening.delete(path);
      });
      this.opening.set(path, { generation, origin, promise: p });
    }
    return p;
  }

  /** Keep ownership while an editor constructor is loading, before its view can attach. */
  retainForConstruction(path: string): () => void {
    const generation = this.generation();
    let paths = this.construction.get(generation);
    if (!paths) this.construction.set(generation, (paths = new Map()));
    let hold = paths.get(path);
    if (!hold) paths.set(path, (hold = { count: 0, models: new Set() }));
    hold.count++;
    const model = this.get(path);
    if (model) hold.models.add(model);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--hold.count) return;
      paths.delete(path);
      if (!paths.size) this.construction.delete(generation);
      for (const model of hold.models) this.release(model);
    };
  }

  private held(model: DocModel): boolean {
    return (this.construction.get(this.owners.get(model)?.generation ?? -1)?.get(model.path)?.count ?? 0) > 0;
  }

  /** A real view supersedes a previous detached owner's release decision. */
  retain(model: DocModel) {
    this.releasing.delete(model);
    this.releaseOptions.delete(model);
  }

  /** Called when the last slot of a model goes away. */
  release(model: DocModel, options?: { autoSave?: boolean }) {
    if (model.closed) return;
    if (model.inUse()) {
      this.releaseOptions.delete(model);
      return;
    }
    const previous = this.releaseOptions.get(model);
    const releaseOptions =
      options?.autoSave === false || previous?.autoSave === false ? { autoSave: false } : (options ?? previous ?? {});
    this.releaseOptions.set(model, releaseOptions);
    if (this.held(model)) return;
    const release = {};
    this.releasing.set(model, release);
    const stale = () => {
      const attached = model.inUse();
      if (attached) this.releaseOptions.delete(model);
      return this.releasing.get(model) !== release || attached || model.closed || this.held(model);
    };
    const sameOrigin = () => this.owners.get(model)?.origin === this.origin();
    // Read now: the tab's move to another window is decided when the release is asked for.
    const handoff = model.handoffRelease;
    model.handoffRelease = false;
    queueMicrotask(async () => {
      if (stale()) return;
      const files = this.settings()?.files;
      if (
        sameOrigin() &&
        !handoff &&
        releaseOptions.autoSave !== false &&
        files?.autoSave !== false &&
        model.getMeta().dirty
      ) {
        try {
          await model.save("auto");
        } catch (e) {
          logError(`autosave of ${model.path} failed`, e);
        }
      }
      if (stale()) return;
      // As in IDEA, a file whose changes are not saved (autosave off, or a failed save) stays
      // open without a tab: reopening shows the changes, and Save All and the exit check still
      // cover them. An untitled buffer was asked about when its tab closed.
      // Handoff to an aux editor: the sibling window already references the same document.
      // A replaced project's document, or one released without saving, is not kept.
      if (
        sameOrigin() &&
        !handoff &&
        releaseOptions.autoSave !== false &&
        model.getMeta().dirty &&
        !isUntitledUri(model.path)
      )
        return;
      if (sameOrigin()) await model.sync.whenIdle();
      if (stale()) return;
      this.forget(model, sameOrigin());
      // A replaced project owns another backend; its recycled document IDs must not be closed here.
      try {
        await this.closeOwned(model.doc, this.owners.get(model)?.origin);
      } catch (e) {
        console.warn(`doc_close ${model.path} failed`, e);
      }
    });
  }

  /**
   * The project closed or another one replaced it: its backend documents are gone, including
   * those kept open without a tab for their unsaved changes (the leave guard already saved or
   * discarded them). Untitled buffers follow the window and stay.
   */
  releaseProjectDocuments() {
    for (const model of [...this.byPath.values()]) if (!isUntitledUri(model.path)) this.forget(model);
  }

  /** Drops `model` from this window; maps and stores are touched only where it is still the owner. */
  private forget(model: DocModel, announce = true) {
    this.releasing.delete(model);
    this.releaseOptions.delete(model);
    model.dispose();
    const ownsPath = this.byPath.get(model.path) === model;
    const ownsId = this.byId.get(model.doc) === model;
    if (ownsPath) this.byPath.delete(model.path);
    if (ownsId) this.byId.delete(model.doc);
    this.forgetModel(model);
    if (useDocMeta.getState()[model.path] === model.getMeta()) {
      useDocMeta.setState((s) => {
        const next = { ...s };
        delete next[model.path];
        return next;
      }, true);
    }
    if (ownsPath)
      useOutline.setState((s) => {
        const next = { ...s };
        delete next[model.path];
        return next;
      }, true);
    if (announce && ownsId) _emitEditorEvent({ type: "docClosed", doc: model.doc, path: model.path });
  }

  applySettings() {
    for (const m of this.byPath.values()) if (this.isCurrent(m)) m.applySettings();
  }

  /** Saves dirty documents; failures are notified, and an explicit Save All also rejects with them. */
  async saveAll(reason: "explicit" | "auto", skipUntitled = false) {
    const errors: unknown[] = [];
    await Promise.all(
      [...this.byPath.values()]
        .filter((m) => this.isCurrent(m) && !(skipUntitled && isUntitledUri(m.path)))
        .map((m) =>
          m.save(reason).catch((e) => {
            // The notification shows the message only; the log keeps the stack for reports.
            logError(`saving ${m.path} failed`, e);
            errors.push(e);
          }),
        ),
    );
    if (errors.length) {
      const e = errors[0];
      this.notify({ level: "error", title: "Could not save", body: e instanceof Error ? e.message : String(e) });
      if (reason === "explicit")
        throw errors.length === 1 ? e : new AggregateError(errors, e instanceof Error ? e.message : String(e));
    }
  }
}
