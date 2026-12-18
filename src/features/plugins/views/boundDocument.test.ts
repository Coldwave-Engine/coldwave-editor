import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, isolateHistory, redo, undo, undoDepth } from "@codemirror/commands";
import { BoundDocument, attachmentOwner, type DocumentSnapshot } from "./boundDocument";
import { attachDocument } from "@/editor/core/model/attachment";
import { createMemoryBackend } from "@/editor/core/backend";
import { DocumentManager, useDocMeta } from "@/editor/core/model/document";
import { EditorSlot, type SlotHost } from "@/editor/core/model/slot";
import { _resetLanguages } from "@/editor/core/cm/languages";

const previewView = vi.hoisted(() => vi.fn((_props: { document: BoundDocument }) => null));
vi.mock("./WebView", () => ({ WebView: previewView }));

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  useDocMeta.setState({}, true);
});

function setup(options: { readOnly?: boolean; timeout?: number; failSave?: boolean } = {}) {
  let saved = "{}";
  const view = new EditorView({
    state: EditorState.create({
      doc: saved,
      extensions: [
        history(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) document.changed();
        }),
      ],
    }),
  });
  const save = vi.fn(async () => {
    if (options.failSave) throw new Error("disk full");
    saved = view.state.doc.toString();
  });
  const synced = vi.fn(async () => {});
  const document = new BoundDocument(
    {
      read: () => ({
        text: view.state.doc.toString(),
        name: "scene.atelier.json",
        readOnly: !!options.readOnly,
        dirty: view.state.doc.toString() !== saved,
      }),
      bytes: async () => new TextEncoder().encode(saved),
      edit: (changes) =>
        view.dispatch({ changes: [...changes], userEvent: "input.plugin", annotations: isolateHistory.of("full") }),
      save,
      synced,
      history: (command) => (command === "undo" ? undo : redo)(view),
      changed: vi.fn(),
    },
    options.timeout ?? 100,
  );
  cleanup.push(() => {
    document.dispose();
    view.destroy();
  });
  return { document, view, save, synced, saved: () => saved };
}

function expectCode(run: () => unknown, code: string) {
  let error: unknown;
  try {
    run();
  } catch (caught) {
    error = caught;
  }
  expect(error).toMatchObject({ code });
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe("bound custom-editor documents", () => {
  it("broadcasts frame edits to siblings and isolates document identities", () => {
    const a = setup();
    const b = setup();
    const first = a.document.registerFrame();
    const second = a.document.registerFrame();
    const foreign = b.document.registerFrame();
    const seen: DocumentSnapshot[] = [];
    second.subscribe((state) => seen.push(state));
    const base = first.read();
    first.replace(base, '{"shape":1}', "create");
    expect(seen).toMatchObject([{ generation: base.generation, version: 1, text: '{"shape":1}' }]);
    expect(foreign.read().text).toBe("{}");
    expect(foreign.read().generation).not.toBe(base.generation);
    expectCode(() => foreign.replace(base, '{"shape":1}', "create"), "stale");
    first.dispose();
    second.replace(second.read(), '{"shape":2}', "update");
    expect(second.read().version).toBe(2);
    expectCode(() => first.read(), "closed");
  });

  it("replays raw replacement receipts before computing a diff or testing the old version", () => {
    const { document, view } = setup();
    const frame = document.registerFrame();
    const base = frame.read();
    const result = frame.replace(base, '{"a":1}', "tx1");
    frame.replace(frame.read(), '{"a":2}', "tx2");
    expect(frame.replace(base, '{"a":1}', "tx1")).toEqual(result);
    expect(frame.read().text).toBe('{"a":2}');
    expect(undoDepth(view.state)).toBe(2);
    expectCode(() => frame.replace(base, '{"a":3}', "tx1"), "transaction-conflict");
    expectCode(() => frame.replace(frame.read(), '{"a":1}', "tx1"), "transaction-conflict");
    expectCode(() => frame.replace(base, '{"a":1}', "new-id"), "stale");
  });

  it("undo/redo use one history and monotonically advance host versions across repeated JSON revisions", async () => {
    const { document, view } = setup();
    const first = document.registerFrame();
    const second = document.registerFrame();
    first.replace(first.read(), '{"revision":1}', "tx1");
    second.replace(second.read(), '{"revision":2}', "tx2");
    expect(undoDepth(view.state)).toBe(2);
    expect(await first.history("undo")).toMatchObject({ version: 3, changed: true });
    expect(second.read().text).toBe('{"revision":1}');
    expect(await second.history("undo")).toMatchObject({ version: 4, changed: true });
    expect(first.read().text).toBe("{}");
    expect(await first.history("redo")).toMatchObject({ version: 5, changed: true });
    expect(second.read().text).toBe('{"revision":1}');
  });

  it("drains both frames, freezes acknowledged frames and saves only after the slow sibling settles", async () => {
    const { document, save, saved } = setup();
    const first = document.registerFrame();
    const second = document.registerFrame();
    const barrier = deferred();
    const started = deferred();
    const resumes = vi.fn();
    first.onResume(resumes);
    first.setPending(true);
    second.setPending(true);
    first.onDrain(async () => {
      first.replace(first.read(), '{"first":1}', "first");
      first.setPending(false);
    });
    second.onDrain(async () => {
      started.resolve();
      await barrier.promise;
      second.replace(second.read(), '{"both":2}', "second");
      second.setPending(false);
    });
    const saving = first.save();
    await started.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(save).not.toHaveBeenCalled();
    expect(document.isDirty()).toBe(true);
    expectCode(() => first.replace(first.read(), '{"late":1}', "late"), "busy");
    barrier.resolve();
    await saving;
    expect(saved()).toBe('{"both":2}');
    expect(save).toHaveBeenCalledOnce();
    expect(resumes).toHaveBeenCalledOnce();
    expect(document.isDirty()).toBe(false);
  });

  it("holds close frozen until Cancel, and saves a prepared document without another renderer drain", async () => {
    const { document, save } = setup();
    const frame = document.registerFrame();
    const drain = vi.fn(async () => {});
    const resumed = vi.fn();
    frame.onDrain(drain);
    frame.onResume(resumed);
    await document.prepareClose();
    expect(drain).toHaveBeenCalledWith(expect.objectContaining({ reason: "close" }), expect.any(AbortSignal));
    expectCode(() => frame.replace(frame.read(), '{"x":1}', "blocked"), "busy");
    await document.save();
    expect(save).toHaveBeenCalledOnce();
    expect(drain).toHaveBeenCalledOnce();
    document.cancelClose();
    expect(resumed).toHaveBeenCalledOnce();
    frame.replace(frame.read(), '{"x":1}', "allowed");
    expect(frame.read().text).toBe('{"x":1}');
  });

  it("rejects an unacknowledged pending draft and resumes after failed disk save", async () => {
    const { document } = setup({ failSave: true });
    const frame = document.registerFrame();
    const resumed = vi.fn();
    frame.onResume(resumed);
    frame.setPending(true);
    await expect(frame.save()).rejects.toMatchObject({ code: "pending" });
    expect(document.isDirty()).toBe(true);
    frame.setPending(false);
    frame.replace(frame.read(), '{"x":1}', "change");
    await expect(frame.save()).rejects.toThrow("disk full");
    expect(document.isDirty()).toBe(true);
    frame.replace(frame.read(), '{"x":2}', "after-failure");
    expect(resumed).toHaveBeenCalled();
  });

  it("rejects a joining frame during drain and accepts it after Save resumes", async () => {
    const { document } = setup();
    const frame = document.registerFrame();
    const entered = deferred();
    const barrier = deferred();
    frame.onDrain(async () => {
      entered.resolve();
      await barrier.promise;
    });
    const saving = frame.save();
    await entered.promise;
    expectCode(() => document.registerFrame(), "busy");
    barrier.resolve();
    await saving;
    expect(document.registerFrame().id).not.toBe(frame.id);
  });

  it("times out a stalled frame and rejects reentrant history instead of deadlocking", async () => {
    const { document, save } = setup({ timeout: 10 });
    const frame = document.registerFrame();
    frame.onDrain(async () => {
      await new Promise(() => {});
    });
    await expect(frame.save()).rejects.toMatchObject({ code: "drain-timeout" });
    expect(save).not.toHaveBeenCalled();
    frame.onDrain(async () => {
      expectCode(() => frame.history("undo"), "busy");
    });
    await frame.save();
    expect(save).toHaveBeenCalledOnce();
  });

  it("aborts stalled drain and checkpoint callbacks at the lifecycle deadline", async () => {
    const { document } = setup({ timeout: 10 });
    const frame = document.registerFrame();
    let drainSignal: AbortSignal | undefined;
    frame.onDrain(async (_request, signal) => {
      drainSignal = signal;
      await new Promise(() => {});
    });
    await expect(frame.save()).rejects.toMatchObject({ code: "drain-timeout" });
    expect(drainSignal?.aborted).toBe(true);
    expect(drainSignal?.reason).toMatchObject({ code: "drain-timeout" });
    frame.onDrain(async () => {});
    let checkpointSignal: AbortSignal | undefined;
    frame.onCheckpoint(async (_kind, _snapshot, signal) => {
      checkpointSignal = signal;
      await new Promise(() => {});
    });
    await expect(frame.save()).rejects.toMatchObject({ code: "drain-timeout" });
    expect(checkpointSignal?.aborted).toBe(true);
    expect(document.isDirty()).toBe(true);
  });

  it("keeps an abandoned pending frame dirty and rejects saves until explicit discard", async () => {
    const { document, save } = setup();
    const frame = document.registerFrame();
    frame.setPending(true);
    frame.dispose();
    await expect(document.save()).rejects.toMatchObject({ code: "pending" });
    expect(document.isDirty()).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await document.prepareClose();
    await expect(document.save()).rejects.toMatchObject({ code: "pending" });
    await document.discard();
    expect(document.isDirty()).toBe(false);
  });

  it("waits for checkpoint deletion only after disk save and keeps failed acknowledgement dirty", async () => {
    const { document, saved } = setup();
    const frame = document.registerFrame();
    const barrier = deferred();
    const started = deferred();
    frame.replace(frame.read(), '{"x":1}', "change");
    frame.onCheckpoint(async (kind, snapshot) => {
      expect(kind).toBe("saved");
      expect(saved()).toBe('{"x":1}');
      expect(snapshot.dirty).toBe(false);
      expectCode(() => frame.save(), "busy");
      started.resolve();
      await barrier.promise;
    });
    let finished = false;
    const saving = frame.save().then(() => {
      finished = true;
    });
    await started.promise;
    expect(finished).toBe(false);
    barrier.reject(new Error("checkpoint unavailable"));
    await expect(saving).rejects.toThrow("checkpoint unavailable");
    expect(document.isDirty()).toBe(true);
    expectCode(() => frame.replace(frame.read(), '{"x":2}', "blocked"), "busy");
    document.cancelClose();
    expectCode(() => frame.replace(frame.read(), '{"x":2}', "still-blocked"), "busy");
    frame.onCheckpoint(async () => {
      expectCode(() => frame.save(), "busy");
    });
    await frame.save();
    expect(document.isDirty()).toBe(false);
    frame.replace(frame.read(), '{"x":2}', "after-retry");
    expect(frame.read().text).toBe('{"x":2}');
  });

  it("keeps a prepared close frozen after a failed checkpoint is retried successfully", async () => {
    const { document } = setup();
    const frame = document.registerFrame();
    frame.replace(frame.read(), '{"x":1}', "change");
    await document.prepareClose();
    frame.onCheckpoint(async () => {
      throw new Error("checkpoint unavailable");
    });
    await expect(document.save()).rejects.toThrow("checkpoint unavailable");
    frame.onCheckpoint(async () => {});
    await document.save();
    expectCode(() => frame.replace(frame.read(), '{"x":2}', "still-closing"), "busy");
    document.cancelClose();
    frame.replace(frame.read(), '{"x":2}', "after-cancel");
  });

  it("requires explicit current-version recovery acknowledgement after a frame is abandoned", async () => {
    const { document, saved } = setup();
    const lost = document.registerFrame();
    lost.setPending(true);
    lost.dispose();
    const restored = document.registerFrame();
    const before = restored.read();
    expect(before.recoveryRequired).toBe(true);
    const snapshots: DocumentSnapshot[] = [];
    restored.subscribe((state) => snapshots.push(state));
    restored.replace(before, '{"restored":true}', "reviewed-restore");
    await expect(document.save()).rejects.toMatchObject({ code: "pending" });
    expectCode(() => restored.resolveRecovery(before), "stale");
    const current = restored.read();
    expect(restored.resolveRecovery(current)).toEqual({
      generation: current.generation,
      version: current.version,
    });
    expect(snapshots.at(-1)).toMatchObject({ version: current.version, recoveryRequired: false });
    await document.save();
    expect(saved()).toBe('{"restored":true}');
    expect(document.isDirty()).toBe(false);
  });

  it("recovery acknowledgement leaves a live sibling's draft pending and respects close/read-only state", async () => {
    const { document } = setup();
    const lost = document.registerFrame();
    lost.setPending(true);
    lost.dispose();
    const reviewed = document.registerFrame();
    const sibling = document.registerFrame();
    sibling.setPending(true);
    reviewed.resolveRecovery(reviewed.read());
    expect(document.isDirty()).toBe(true);
    sibling.setPending(false);
    expect(document.isDirty()).toBe(false);
    await document.prepareClose();
    expectCode(() => reviewed.resolveRecovery(reviewed.read()), "busy");
    document.cancelClose();
    const locked = setup({ readOnly: true }).document.registerFrame();
    expectCode(() => locked.resolveRecovery(locked.read()), "read-only");
    expectCode(() => reviewed.resolveRecovery(locked.read()), "stale");
  });

  it("blocks read-only writes/history and stale generation replay after reopening", async () => {
    const { document } = setup({ readOnly: true });
    const frame = document.registerFrame();
    expectCode(() => frame.replace(frame.read(), "x", "tx"), "read-only");
    await expect(frame.history("undo")).rejects.toMatchObject({ code: "read-only" });
    const other = setup().document.registerFrame();
    expectCode(() => other.replace(frame.read(), "x", "tx"), "stale");
  });

  it("rejects a drain when the frame disappears and does not save", async () => {
    const { document, save } = setup();
    const frame = document.registerFrame();
    const entered = deferred();
    let signal: AbortSignal | undefined;
    frame.onDrain(async (_request, activeSignal) => {
      signal = activeSignal;
      entered.resolve();
      await new Promise(() => {});
    });
    const saving = frame.save();
    await entered.promise;
    frame.dispose();
    await expect(saving).rejects.toMatchObject({ code: "closed" });
    expect(signal?.aborted).toBe(true);
    expect(save).not.toHaveBeenCalled();
    document.dispose();
    expectCode(() => document.registerFrame(), "closed");
  });
});

const slotHost: SlotHost = {
  onFocus: () => {},
  onBlur: () => {},
  onSelection: () => {},
  onUserEdit: () => {},
  onContextMenu: () => {},
};

it("preserves isolated attachment history when a raw-text tab opens and closes", async () => {
  _resetLanguages();
  const path = "/p/scene.atelier.json";
  const backend = createMemoryBackend({ [path]: "{}" });
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn() }, (run) => queueMicrotask(run));
  manager.start();
  const attachment = await attachDocument(manager, path, { sharedHistory: true });
  const view = new EditorView({
    doc: attachment.text(),
    extensions: [
      attachment.extension,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) document.changed();
      }),
    ],
    dispatchTransactions: attachment.dispatchTransactions,
  });
  const document = new BoundDocument(
    attachmentOwner(
      attachment,
      "scene.atelier.json",
      () => view.state.doc.toString(),
      async () => new Uint8Array(),
      vi.fn(),
    ),
  );
  cleanup.push(() => {
    document.dispose();
    view.destroy();
    attachment.release();
    manager.stop();
  });
  const frame = document.registerFrame();
  frame.replace(frame.read(), '{"a":1}', "before-tab");
  expect(undoDepth(view.state)).toBe(1);
  const model = manager.get(path)!;
  const tab = new EditorSlot(model, "raw", slotHost);
  expect(undoDepth(tab.currentState())).toBe(1);
  frame.replace(frame.read(), '{"a":2}', "with-tab");
  expect(undoDepth(tab.currentState())).toBe(2);
  expect(undoDepth(view.state)).toBe(1);
  await frame.history("undo");
  expect(frame.read().text).toBe('{"a":1}');
  tab.dispose();
  expect(undoDepth(view.state)).toBe(1);
  await frame.history("undo");
  expect(frame.read().text).toBe("{}");
  expect(undoDepth(view.state)).toBe(0);
});

it("keeps one preview session alive until its last mounted split is released", async () => {
  const { CustomEditorPreview } = await import("./customEditor");
  const { _provideDocumentAttacher } = await import("@/editor/api");
  const { createElement } = await import("react");
  const { render, waitFor } = await import("@testing-library/react");
  _resetLanguages();
  const path = "/p/split.atelier.json";
  const backend = createMemoryBackend({ [path]: "{}" });
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn() }, (run) => queueMicrotask(run));
  manager.start();
  _provideDocumentAttacher((file, options) => attachDocument(manager, file, options));
  cleanup.push(() => {
    _provideDocumentAttacher(null);
    manager.stop();
  });
  previewView.mockClear();
  const props = {
    pluginId: "test.draw",
    decl: {
      id: "canvas",
      title: "Drawing",
      patterns: ["*.atelier.json"],
      priority: "default" as const,
      web: "web/index.html",
    },
    path,
  };
  const first = render(createElement(CustomEditorPreview, props));
  await waitFor(() => expect(previewView).toHaveBeenCalled());
  const document = previewView.mock.calls.at(-1)![0].document;
  const frame = document.registerFrame();
  const second = render(createElement(CustomEditorPreview, props));
  await waitFor(() => expect(previewView.mock.calls.at(-1)![0].document).toBe(document));
  first.unmount();
  await Promise.resolve();
  frame.replace(frame.read(), '{"split":2}', "after-first-close");
  expect(frame.read().text).toBe('{"split":2}');
  expect(manager.get(path)).toBeDefined();
  second.unmount();
  await waitFor(() => expectCode(() => frame.read(), "closed"));
  await waitFor(() => expect(manager.get(path)).toBeUndefined());
});

async function nativeDocument() {
  const { registerDocumentSaveGuard } = await import("@/editor/api");
  _resetLanguages();
  const path = "/p/pending.atelier.json";
  const backend = createMemoryBackend({ [path]: "{}" });
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn() }, (run) => queueMicrotask(run));
  manager.start();
  const attachment = await attachDocument(manager, path, { sharedHistory: true });
  const view = new EditorView({
    doc: attachment.text(),
    extensions: [
      attachment.extension,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) document.changed();
      }),
    ],
    dispatchTransactions: attachment.dispatchTransactions,
  });
  const document = new BoundDocument(
    attachmentOwner(
      attachment,
      "pending.atelier.json",
      () => view.state.doc.toString(),
      async () => new Uint8Array(),
      vi.fn(),
    ),
  );
  const removeGuard = registerDocumentSaveGuard({
    doc: attachment.doc,
    run: (write, reason) => document.saveWithBarrier(write, reason),
  });
  let disposed = false;
  const release = () => {
    if (disposed) return;
    disposed = true;
    removeGuard();
    document.dispose();
    view.destroy();
    attachment.release();
  };
  cleanup.push(() => {
    release();
    manager.stop();
  });
  return {
    path,
    backend,
    manager,
    attachment,
    document,
    release,
    model: manager.get(path)!,
    frame: document.registerFrame(),
  };
}

describe("native document save guards", () => {
  it.each(["explicit", "auto", "exact"] as const)(
    "drains pending renderer content before the native %s dirty check",
    async (reason) => {
      const { path, backend, model, frame, document } = await nativeDocument();
      const tab = new EditorSlot(model, "raw", slotHost);
      cleanup.push(() => tab.dispose());
      expect(model.getMeta().dirty).toBe(false);
      frame.setPending(true);
      frame.onDrain(async () => {
        frame.replace(frame.read(), '{"saved":true}', "renderer-draft");
        frame.setPending(false);
      });
      const checkpoint = vi.fn(async () => {});
      frame.onCheckpoint(checkpoint);
      await model.save(reason);
      expect(JSON.parse(backend.files.get(path)!)).toEqual({ saved: true });
      expect(checkpoint).toHaveBeenCalledWith(
        "saved",
        expect.objectContaining({ dirty: false }),
        expect.any(AbortSignal),
      );
      expect(document.isDirty()).toBe(false);
    },
  );

  it("serializes raw and custom saves without bypassing later drains or holding inverse locks", async () => {
    const { path, backend, model, frame, document } = await nativeDocument();
    const entered = deferred();
    const barrier = deferred();
    let drains = 0;
    frame.onDrain(async () => {
      drains++;
      if (drains === 1) {
        entered.resolve();
        await barrier.promise;
      }
      frame.replace(frame.read(), JSON.stringify({ drains }), "drain-" + drains);
      frame.setPending(false);
    });
    frame.setPending(true);
    const first = model.save("explicit");
    await entered.promise;
    const second = document.save();
    const third = model.save("auto");
    expect(drains).toBe(1);
    expect(backend.files.get(path)).toBe("{}");
    barrier.resolve();
    await Promise.all([first, second, third]);
    expect(drains).toBe(3);
    expect(JSON.parse(backend.files.get(path)!)).toEqual({ drains: 3 });
  });

  it("holds queued native saves through a drained frame replacement without dropping unsaved content", async () => {
    const { path, backend, model, frame, document } = await nativeDocument();
    const entered = deferred();
    const settle = deferred();
    frame.setPending(true);
    frame.onDrain(async () => {
      entered.resolve();
      await settle.promise;
      frame.replace(frame.read(), '{"pending":"before-split"}', "before-split");
      frame.setPending(false);
    });
    const preparing = document.prepareLayout();
    await entered.promise;
    const queued = model.save("auto");
    settle.resolve();
    const release = await preparing;
    expect(backend.files.get(path)).toBe("{}");
    expect(document.isDirty()).toBe(true);
    frame.dispose();
    release();
    await queued;
    expect(JSON.parse(backend.files.get(path)!)).toEqual({ pending: "before-split" });
    expect(document.isDirty()).toBe(false);
    const replacement = document.registerFrame();
    expect(replacement.read()).toMatchObject({ text: '{"pending":"before-split"}', recoveryRequired: false });
    expectCode(() => frame.read(), "closed");
    await model.save("explicit");
    expect(document.isDirty()).toBe(false);
  });

  it("does not remount a frame whose pending content failed to drain", async () => {
    const { path, backend, frame, document } = await nativeDocument();
    frame.setPending(true);
    frame.onDrain(async () => {
      throw new Error("uncommitted gesture");
    });
    await expect(document.prepareLayout()).rejects.toThrow("uncommitted gesture");
    expect(frame.read().recoveryRequired).toBe(false);
    expect(document.isDirty()).toBe(true);
    expect(backend.files.get(path)).toBe("{}");
    frame.onDrain(async () => {
      frame.replace(frame.read(), '{"kept":true}', "after-failure");
      frame.setPending(false);
    });
    const release = await document.prepareLayout();
    release();
    frame.onDrain(async () => {});
    await document.save();
    expect(JSON.parse(backend.files.get(path)!)).toEqual({ kept: true });
  });

  it("does not autosave a document while the user is deciding whether to discard it", async () => {
    const { path, backend, model, frame, document } = await nativeDocument();
    frame.setPending(true);
    frame.onDrain(async () => {
      frame.replace(frame.read(), '{"pending":true}', "before-close");
      frame.setPending(false);
    });
    await document.prepareClose();
    await model.save("auto");
    expect(backend.files.get(path)).toBe("{}");
    expect(document.isDirty()).toBe(true);
    await model.save("explicit");
    expect(JSON.parse(backend.files.get(path)!)).toEqual({ pending: true });
  });

  it("vetoes raw-text autosave when a renderer cannot drain", async () => {
    const { path, backend, model, frame, document } = await nativeDocument();
    frame.setPending(true);
    frame.onDrain(async () => {
      throw new Error("cannot checkpoint draft");
    });
    await expect(model.save("auto")).rejects.toThrow("cannot checkpoint draft");
    expect(backend.files.get(path)).toBe("{}");
    expect(document.isDirty()).toBe(true);
  });

  it("does not run an old session's queued write after its document is replaced", async () => {
    const { path, backend, model, frame, manager, release } = await nativeDocument();
    const entered = deferred();
    const barrier = deferred();
    frame.setPending(true);
    let signal: AbortSignal | undefined;
    frame.onDrain(async (_request, activeSignal) => {
      signal = activeSignal;
      entered.resolve();
      await barrier.promise;
    });
    const saving = model.save("explicit");
    await entered.promise;
    release();
    await expect(saving).rejects.toMatchObject({ code: "closed" });
    expect(signal?.aborted).toBe(true);
    barrier.resolve();
    await vi.waitFor(() => expect(manager.get(path)).toBeUndefined());
    await new Promise((resolve) => setTimeout(resolve, 0));
    backend.files.set(path, '{"replacement":true}');
    const replacement = await attachDocument(manager, path, { sharedHistory: true });
    const view = new EditorView({
      doc: replacement.text(),
      extensions: replacement.extension,
      dispatchTransactions: replacement.dispatchTransactions,
    });
    cleanup.push(() => {
      view.destroy();
      replacement.release();
    });
    expect(replacement.doc).not.toBe(model.doc);
    await replacement.save();
    expect(backend.files.get(path)).toBe('{"replacement":true}');
  });
});
