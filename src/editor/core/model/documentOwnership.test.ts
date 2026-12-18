import { afterEach, expect, it, vi } from "vitest";
import { DocumentManager, useDocMeta, useOutline } from "./document";
import { createMemoryBackend } from "../backend";
import { _resetLanguages } from "../cm/languages";
import { EditorController, useTabs } from "../controller";
import { initialTabsState } from "./tabs";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import type { ProjectInfo } from "@/bindings";

const gate = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
afterEach(() => {
  useDocMeta.setState({}, true);
  useOutline.setState({}, true);
  _resetLanguages();
});

it.each(["successor", null])("never saves or closes an old document on replacement route %s", async (next) => {
  const path = "/shared/drawing.json";
  const backend = createMemoryBackend({ [path]: "saved" });
  const save = vi.spyOn(backend, "save");
  const close = vi.spyOn(backend, "close");
  let origin: string | null = "original";
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), origin: () => origin });
  const model = await manager.acquire(path);
  model.setMeta({ dirty: true });
  manager.release(model);
  origin = next;
  await vi.waitFor(() => expect(model.closed).toBe(true));
  expect(save).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  manager.stop();
});

it("does not dispatch a queued explicit save after host replacement", async () => {
  const backend = createMemoryBackend({ "/shared/drawing.json": "saved" });
  const save = vi.spyOn(backend, "save");
  let origin = "original";
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), origin: () => origin });
  const model = await manager.acquire("/shared/drawing.json");
  model.setMeta({ dirty: true });
  const saving = model.save("exact");
  origin = "successor";
  await saving;
  expect(save).not.toHaveBeenCalled();
  expect(model.getMeta().dirty).toBe(true);
  model.dispose();
  manager.stop();
});

it("does not let an old same-path open overwrite or close the successor document", async () => {
  const path = "/shared/drawing.json";
  const backend = createMemoryBackend({ [path]: "old scene" });
  const delayed = gate();
  const open = backend.open.bind(backend);
  vi.spyOn(backend, "open").mockImplementationOnce(async (name) => {
    const info = await open(name);
    await delayed.promise;
    return info;
  });
  const close = vi.spyOn(backend, "close");
  let origin = "original";
  const manager = new DocumentManager(backend, { settings: () => ({}), notify: vi.fn(), origin: () => origin });
  const first = manager.acquire(path).catch((error: unknown) => error);
  origin = "successor";
  // The replacement host has its own table and can reuse the same document ID.
  const replacementBackend = createMemoryBackend({ [path]: "new scene" });
  vi.mocked(backend.open).mockImplementation((name) => replacementBackend.open(name));
  const replacement = manager.acquire(path);
  delayed.resolve();
  const successor = await replacement;
  expect(await first).toEqual(new Error("The project changed while opening the document"));
  expect(successor.sync.localText.toString()).toBe("new scene");
  expect(manager.get(path)).toBe(successor);
  expect(close).not.toHaveBeenCalled();
  successor.dispose();
  manager.stop();
});

it("closes a released handle when a failed project switch returns to its owner", async () => {
  const path = "/shared/drawing.json";
  const backend = createMemoryBackend({ [path]: "saved" });
  const close = vi.spyOn(backend, "close");
  const settled = gate();
  let origin: string | null = "original";
  const manager = new DocumentManager(backend, {
    settings: () => ({}),
    notify: vi.fn(),
    origin: () => origin,
    whenSettled: () => settled.promise,
  });
  const model = await manager.acquire(path);
  manager.release(model, { autoSave: false });
  origin = null;
  await vi.waitFor(() => expect(model.closed).toBe(true));
  expect(close).not.toHaveBeenCalled();
  origin = "original";
  settled.resolve();
  await vi.waitFor(() => expect(close).toHaveBeenCalledExactlyOnceWith(model.doc));
  manager.stop();
});

it.each(["project", "remote"] as const)("wires controller ownership through a %s replacement", async (kind) => {
  const oldProject = useProject.getState();
  const oldRemote = useRemote.getState();
  const path = "/shared/drawing.json";
  useRemote.setState({ session: null });
  useProject.setState({ project: { root: "/shared", settings: {} } as ProjectInfo, opening: false });
  const backend = createMemoryBackend({ [path]: "saved" });
  const save = vi.spyOn(backend, "save");
  const close = vi.spyOn(backend, "close");
  const controller = new EditorController(backend);
  controller.start();
  try {
    await controller.openFile(path, { asText: true, focus: false });
    const model = controller.manager.get(path)!;
    model.setMeta({ dirty: true });
    const saving = model.save("exact");
    if (kind === "remote")
      useRemote.setState({
        session: {
          target: { kind: "ssh", config: "successor" },
          root: "/shared",
          host: "successor",
          os: "linux",
          commands: [],
        },
      });
    else {
      useProject.setState({ opening: true });
      useProject.setState({ project: { root: "/other", settings: {} } as ProjectInfo });
      useProject.setState({ opening: false });
    }
    await saving;
    expect(save).not.toHaveBeenCalled();
    controller.stop();
    await vi.waitFor(() => expect(model.closed).toBe(true));
    expect(close).not.toHaveBeenCalled();
  } finally {
    controller.stop();
    useTabs.setState(initialTabsState(), true);
    useProject.setState(oldProject, true);
    useRemote.setState(oldRemote, true);
    localStorage.clear();
  }
});
