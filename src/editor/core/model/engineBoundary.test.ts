import { ChangeSet } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";
import { DocumentManager, useDocMeta, useOutline } from "./document";
import { loadDocumentModel, loadEditorSlot, loadDocumentAttachment } from "./engine";
import { attachDocument } from "./attachment";
import { createMemoryBackend } from "../backend";
import { EditorController, openFilePaths, useTabs } from "../controller";
import { useProject } from "@/platform/project";
import { initialTabsState } from "./tabs";
import { _resetLanguages } from "../cm/languageCatalog";

vi.mock("./engine", async (original) => {
  const actual = await original<typeof import("./engine")>();
  return {
    loadDocumentModel: vi.fn(actual.loadDocumentModel),
    loadEditorSlot: vi.fn(actual.loadEditorSlot),
    loadDocumentAttachment: vi.fn(actual.loadDocumentAttachment),
  };
});

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let ctrl: EditorController | undefined;
const initialProject = useProject.getState();
afterEach(() => {
  ctrl?.stop();
  ctrl = undefined;
  useTabs.setState(initialTabsState(), true);
  useProject.setState(initialProject, true);
  useDocMeta.setState({}, true);
  useOutline.setState({}, true);
  _resetLanguages();
  vi.mocked(loadDocumentModel).mockClear();
  vi.mocked(loadEditorSlot).mockClear();
  vi.mocked(loadDocumentAttachment).mockClear();
  localStorage.clear();
});

it.each(["/a/document.txt", "jdt://contents/document.txt"])(
  "issues %s on its original route before a delayed model import",
  async (path) => {
    const delayed = gate();
    vi.mocked(loadDocumentModel).mockImplementationOnce(async () => {
      await delayed.promise;
      return import("./docModel");
    });
    const backend = createMemoryBackend({ [path]: "original document" });
    const method = path.startsWith("jdt:") ? "openVirtual" : "open";
    const original = backend[method].bind(backend);
    let route = "project-a";
    const routes: string[] = [];
    const open = vi.spyOn(backend, method).mockImplementation((requested) => {
      routes.push(route);
      return original(requested);
    });
    const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn() });
    const first = manager.acquire(path);
    const duplicate = manager.acquire(path);
    expect(first).toBe(duplicate);
    expect(open).toHaveBeenCalledExactlyOnceWith(path);
    expect(routes).toEqual(["project-a"]);
    route = "project-b";
    expect(manager.get(path)).toBeUndefined();
    delayed.resolve();
    const model = await first;
    expect(model.sync.localText.toString()).toBe("original document");
    expect(routes).toEqual(["project-a"]);
    model.dispose();
    manager.stop();
  },
);

it("does not attach a delayed slot or report its errors into a successor project", async () => {
  const delayed = gate();
  vi.mocked(loadEditorSlot).mockImplementationOnce(async () => {
    await delayed.promise;
    return import("./slot");
  });
  const backend = createMemoryBackend({ "/a/original.txt": "original", "/b/next.txt": "successor" });
  const open = vi.spyOn(backend, "open");
  const close = vi.spyOn(backend, "close");
  useProject.setState({
    project: { root: "/a", settings: {} } as never,
    settings: { files: { autoSave: false } } as never,
  });
  ctrl = new EditorController(backend);
  ctrl.start();
  const pending = ctrl.openFile("/a/original.txt", { asText: true, focus: false });
  await vi.waitFor(() => expect(loadEditorSlot).toHaveBeenCalledOnce());
  expect(open).toHaveBeenCalledExactlyOnceWith("/a/original.txt");
  expect(ctrl.activeSlot).toBeNull();
  useProject.setState({ project: { root: "/b", settings: {} } as never });
  await ctrl.openFile("/b/next.txt", { asText: true, focus: false });
  const next = ctrl.activeSlot;
  expect(next?.model.path).toBe("/b/next.txt");
  delayed.resolve();
  await pending;
  expect(ctrl.activeSlot).toBe(next);
  expect(openFilePaths(useTabs.getState())).toEqual(["/b/next.txt"]);
  expect(close).not.toHaveBeenCalled();
  expect(ctrl.manager.get("/a/original.txt")).toBeUndefined();
});

it("closes an opened backend document when the model chunk fails and permits a later retry", async () => {
  const backend = createMemoryBackend({ "/a/retry.txt": "retained" });
  const open = vi.spyOn(backend, "open");
  const close = vi.spyOn(backend, "close");
  const failure = new Error("chunk unavailable");
  vi.mocked(loadDocumentModel).mockRejectedValueOnce(failure);
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn() });
  await expect(manager.acquire("/a/retry.txt")).rejects.toBe(failure);
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(manager.get("/a/retry.txt")).toBeUndefined();
  const model = await manager.acquire("/a/retry.txt");
  expect(open).toHaveBeenCalledTimes(2);
  expect(model.sync.localText.toString()).toBe("retained");
  model.dispose();
  manager.stop();
});

it("does not reuse a delayed open for the same path in a successor project", async () => {
  const delayed = gate();
  vi.mocked(loadDocumentModel).mockImplementationOnce(async () => {
    await delayed.promise;
    return import("./docModel");
  });
  const path = "/shared/config.txt";
  const backend = createMemoryBackend({ [path]: "source" });
  const info = await backend.open(path);
  let generation = 1;
  const open = vi.spyOn(backend, "open").mockImplementation(async () => ({
    ...info,
    id: generation,
    text: `project-${generation}`,
  }));
  const close = vi.spyOn(backend, "close");
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), generation: () => generation });
  const original = manager.acquire(path);
  const originalResult = original.catch((error: unknown) => error);
  generation = 2;
  const successor = await manager.acquire(path);
  expect(open).toHaveBeenCalledTimes(2);
  expect(successor.sync.localText.toString()).toBe("project-2");
  delayed.resolve();
  expect(await originalResult).toEqual(new Error("The project changed while opening the document"));
  expect(manager.get(path)).toBe(successor);
  expect(close).not.toHaveBeenCalled();
  successor.dispose();
  manager.stop();
});

it.each(["slot", "attachment"])("releases a late document when its %s chunk fails first", async (kind) => {
  const delayed = gate();
  const path = "/a/late.txt";
  const backend = createMemoryBackend({ [path]: "retained" });
  const original = backend.open.bind(backend);
  vi.spyOn(backend, "open").mockImplementation(async (name) => {
    await delayed.promise;
    return original(name);
  });
  const close = vi.spyOn(backend, "close");
  const failure = new Error("view chunk unavailable");
  ctrl = new EditorController(backend);
  ctrl.start();
  if (kind === "slot") {
    vi.mocked(loadEditorSlot).mockRejectedValueOnce(failure);
    await ctrl.openFile(path, { asText: true, focus: false });
  } else {
    vi.mocked(loadDocumentAttachment).mockRejectedValueOnce(failure);
    await expect(attachDocument(ctrl.manager, path)).rejects.toBe(failure);
  }
  delayed.resolve();
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(ctrl.manager.get(path)).toBeUndefined();
});

it("never reuses a constructed model whose old slot chunk is still loading across projects", async () => {
  const delayed = gate();
  const path = "/shared/held.txt";
  vi.mocked(loadEditorSlot).mockImplementationOnce(async () => {
    await delayed.promise;
    return import("./slot");
  });
  const backend = createMemoryBackend({ [path]: "source" });
  const close = vi.spyOn(backend, "close");
  useProject.setState({
    project: { root: "/a", settings: {} } as never,
    settings: { files: { autoSave: false } } as never,
  });
  ctrl = new EditorController(backend);
  ctrl.start();
  const first = ctrl.openFile(path, { asText: true, focus: false });
  await vi.waitFor(() => expect(ctrl!.manager.get(path)).toBeDefined());
  const original = ctrl.manager.get(path)!;
  useProject.setState({ project: { root: "/b", settings: {} } as never });
  await ctrl.openFile(path, { asText: true, focus: false });
  const successor = ctrl.activeSlot!.model;
  try {
    expect(successor).not.toBe(original);
  } finally {
    delayed.resolve();
    await first;
  }
  expect(ctrl.manager.get(path)).toBe(successor);
  expect(successor.closed).toBe(false);
  await vi.waitFor(() => expect(original.closed).toBe(true));
  expect(close).not.toHaveBeenCalled();
});

it("rejects a late attachment without disturbing the successor model or its lease", async () => {
  const delayed = gate();
  const path = "/shared/attachment.txt";
  vi.mocked(loadDocumentAttachment).mockImplementationOnce(async () => {
    await delayed.promise;
    return import("./attachmentView");
  });
  const backend = createMemoryBackend({ [path]: "source" });
  let generation = 1;
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), generation: () => generation });
  const pending = attachDocument(manager, path);
  const outcome = pending.catch((error: unknown) => error);
  await vi.waitFor(() => expect(manager.get(path)).toBeDefined());
  const original = manager.get(path)!;
  generation = 2;
  const replacement = await attachDocument(manager, path);
  const view = new EditorView({ doc: replacement.text(), extensions: [replacement.extension] });
  const successor = manager.get(path)!;
  try {
    expect(successor).not.toBe(original);
    delayed.resolve();
    expect(await outcome).toEqual(new Error("The project changed while opening the editor"));
    expect(manager.get(path)).toBe(successor);
    expect(successor.closed).toBe(false);
  } finally {
    delayed.resolve();
    await outcome;
    view.destroy();
    replacement.release({ autoSave: false });
    manager.stop();
  }
});

it("preserves explicit non-autosave release while a replacement constructor is held", async () => {
  const path = "/a/discard.txt";
  const backend = createMemoryBackend({ [path]: "saved" });
  const manager = new DocumentManager(backend, {
    settings: () => ({ files: { autoSave: true } }) as never,
    notify: vi.fn(),
  });
  const attachment = await attachDocument(manager, path);
  const view = new EditorView({ doc: attachment.text(), extensions: [attachment.extension] });
  const model = manager.get(path)!;
  attachment.edit({ from: 0, to: 5, insert: "unsaved" });
  await attachment.synced();
  const release = manager.retainForConstruction(path);
  attachment.release({ autoSave: false });
  view.destroy();
  release();
  await vi.waitFor(() => expect(model.closed).toBe(true));
  expect(backend.files.get(path)).toBe("saved");
  manager.stop();
});

it("does not issue a backend open while project routing is changing", async () => {
  const backend = createMemoryBackend();
  const open = vi.spyOn(backend, "open");
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), origin: () => null });
  await expect(manager.acquire("/a/pending.txt")).rejects.toThrow("project is changing");
  expect(open).not.toHaveBeenCalled();
  manager.stop();
});

it.each(["original", "successor"])(
  "only closes a failed cold open when the %s backend owns its ID after settling",
  async (next) => {
    const path = "/shared/failed.txt";
    const backend = createMemoryBackend({ [path]: "saved" });
    const close = vi.spyOn(backend, "close");
    const delayed = gate();
    const settled = gate();
    let origin: string | null = "original";
    vi.mocked(loadDocumentModel).mockImplementationOnce(async () => {
      await delayed.promise;
      throw new Error("chunk failed");
    });
    const manager = new DocumentManager(backend, {
      settings: () => ({}),
      notify: vi.fn(),
      origin: () => origin,
      whenSettled: () => settled.promise,
    });
    const result = manager.acquire(path).catch((error: unknown) => error);
    origin = null;
    delayed.resolve();
    expect(await result).toEqual(new Error("chunk failed"));
    expect(close).not.toHaveBeenCalled();
    origin = next;
    settled.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(close).toHaveBeenCalledTimes(next === "original" ? 1 : 0);
    manager.stop();
  },
);

it("keeps a held constructor usable when a project transition returns to its original owner", async () => {
  const delayed = gate();
  const path = "/a/resume.txt";
  vi.mocked(loadEditorSlot).mockImplementationOnce(async () => {
    await delayed.promise;
    return import("./slot");
  });
  const backend = createMemoryBackend({ [path]: "retained" });
  const close = vi.spyOn(backend, "close");
  useProject.setState({
    project: { root: "/a", settings: {} } as never,
    settings: { files: { autoSave: false } } as never,
  });
  ctrl = new EditorController(backend);
  ctrl.start();
  const pending = ctrl.openFile(path, { asText: true, focus: false });
  await vi.waitFor(() => expect(ctrl!.manager.get(path)).toBeDefined());
  const original = ctrl.manager.get(path)!;
  useProject.setState({ opening: true });
  delayed.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(ctrl.activeSlot).toBeNull();
  expect(close).not.toHaveBeenCalled();
  useProject.setState({ opening: false });
  await pending;
  expect(ctrl.activeSlot?.model).toBe(original);
  expect(original.closed).toBe(false);
  expect(close).not.toHaveBeenCalled();
});

it("does not run a held model's background refresh against a successor backend", async () => {
  vi.useFakeTimers();
  const backend = createMemoryBackend({ "/a/held.txt": "saved" });
  const outline = vi.spyOn(backend, "outline");
  let origin = "original";
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), origin: () => origin });
  const model = await manager.acquire("/a/held.txt");
  try {
    origin = "successor";
    await vi.runAllTimersAsync();
    expect(outline).not.toHaveBeenCalled();
  } finally {
    model.dispose();
    manager.stop();
    vi.useRealTimers();
  }
});

it("ignores a held model's refresh result after its backend owner changes", async () => {
  const path = "/a/outline.txt";
  const delayed = gate();
  const backend = createMemoryBackend({ [path]: "saved" });
  const outline = vi.spyOn(backend, "outline").mockImplementation(async () => {
    await delayed.promise;
    return [];
  });
  let origin = "original";
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), origin: () => origin });
  const model = await manager.acquire(path);
  try {
    await vi.waitFor(() => expect(outline).toHaveBeenCalledOnce());
    origin = "successor";
    delayed.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useOutline.getState()[path]).toBeUndefined();
  } finally {
    delayed.resolve();
    model.dispose();
    manager.stop();
  }
});

it("does not dispatch a queued save into a new backend route", async () => {
  const backend = createMemoryBackend({ "/a/save.txt": "saved" });
  const save = vi.spyOn(backend, "save");
  let origin: string | null = "original";
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), origin: () => origin });
  const model = await manager.acquire("/a/save.txt");
  model.setMeta({ dirty: true });
  const saving = model.save("exact");
  origin = null;
  await saving;
  expect(save).not.toHaveBeenCalled();
  expect(model.getMeta().dirty).toBe(true);
  model.dispose();
  manager.stop();
});

it("settles a delayed constructor after the controller stops during a project transition", async () => {
  const delayed = gate();
  const path = "/a/stopped.txt";
  vi.mocked(loadDocumentModel).mockImplementationOnce(async () => {
    await delayed.promise;
    return import("./docModel");
  });
  const backend = createMemoryBackend({ [path]: "saved" });
  const close = vi.spyOn(backend, "close");
  ctrl = new EditorController(backend);
  ctrl.start();
  const pending = ctrl.openFile(path, { asText: true, focus: false });
  await vi.waitFor(() => expect(loadDocumentModel).toHaveBeenCalledOnce());
  useProject.setState({ opening: true });
  ctrl.stop();
  delayed.resolve();
  await pending;
  expect(close).not.toHaveBeenCalled();
  expect(ctrl.manager.get(path)).toBeUndefined();
});

it("keeps queued edits local while the held model's backend route is unavailable", async () => {
  const backend = createMemoryBackend({ "/a/buffered.txt": "saved" });
  const edit = vi.spyOn(backend, "edit");
  const snapshot = vi.spyOn(backend, "snapshot");
  const scheduled: Array<() => void> = [];
  let origin: string | null = "original";
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), origin: () => origin }, (fn) =>
    scheduled.push(fn),
  );
  const model = await manager.acquire("/a/buffered.txt");
  const release = manager.retainForConstruction(model.path);
  try {
    model.sync.local(ChangeSet.of({ from: 0, to: 5, insert: "pending" }, 5));
    origin = null;
    scheduled.splice(0).forEach((fn) => fn());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(edit).not.toHaveBeenCalled();
    expect(snapshot).not.toHaveBeenCalled();
    expect(model.sync.localText.toString()).toBe("pending");
    origin = "original";
    await model.sync.whenIdle();
    expect(edit).toHaveBeenCalledOnce();
    expect(backend.docs.get(model.doc)?.text).toBe("pending");
  } finally {
    manager.release(model, { autoSave: false });
    release();
    manager.stop();
  }
});

it("does not recover an old in-flight edit through the successor backend", async () => {
  const backend = createMemoryBackend({ "/a/inflight.txt": "saved" });
  const delayed = gate();
  const edit = vi.spyOn(backend, "edit").mockImplementation(async () => {
    await delayed.promise;
    throw new Error("old request failed");
  });
  const snapshot = vi.spyOn(backend, "snapshot");
  let origin = "original";
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), origin: () => origin });
  const model = await manager.acquire("/a/inflight.txt");
  const release = manager.retainForConstruction(model.path);
  try {
    model.sync.local(ChangeSet.of({ from: 0, to: 5, insert: "pending" }, 5));
    const settled = model.sync.whenIdle();
    expect(edit).toHaveBeenCalledOnce();
    origin = "successor";
    delayed.resolve();
    await settled;
    expect(snapshot).not.toHaveBeenCalled();
    expect(model.sync.localText.toString()).toBe("pending");
  } finally {
    delayed.resolve();
    model.dispose();
    release();
    manager.stop();
  }
});
