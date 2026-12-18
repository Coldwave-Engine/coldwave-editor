import { afterEach, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import type { PluginInfo } from "@/bindings";
import { _provideDocumentAttacher } from "@/editor/api";
import { attachDocument } from "@/editor/core/model/attachment";
import { createMemoryBackend } from "@/editor/core/backend";
import { _resetLanguages } from "@/editor/core/cm/languages";
import { EditorController, useTabs } from "@/editor/core/controller";
import { initialTabsState } from "@/editor/core/model/tabs";
import { EditorAreaView } from "@/editor/core/view/EditorArea";
import { useDocMeta } from "@/editor/core/model/document";
import { useProject } from "@/platform/project";
import { registerEditorKind } from "@/workbench/contributions";
import { createMemoryPluginsBackend, setPluginsBackend } from "../backend";
import { usePlugins } from "../store";
import { BoundDocument } from "./boundDocument";
import { CustomEditor, customEditorDocument, customEditorInput, CUSTOM_EDITOR_KIND } from "./customEditor";
import { FRAME_TAG } from "./frame";

const active = vi.hoisted(() => ({ controller: null as EditorController | null }));
vi.mock("@/editor/core/controller", async (original) => ({
  ...(await original<object>()),
  editorController: () => active.controller!,
}));
vi.mock("@/editor/core/view/TextEditorHost", () => ({ TextEditorHost: () => null }));
vi.mock("@/editor/core/view/FindBar", () => ({ FindBar: () => null }));
vi.mock("@/editor/core/view/Banner", () => ({ EditorBanners: () => null, VirtualBanner: () => null }));
vi.mock("@/editor/core/view/StatusItems", () => ({ CodeBreadcrumbs: () => null }));

afterEach(() => {
  _provideDocumentAttacher(null);
  setPluginsBackend(null);
  usePlugins.setState({ plugins: [] });
  useDocMeta.setState({}, true);
  useProject.setState({ project: null, settings: null });
  useTabs.setState(initialTabsState(), true);
  active.controller = null;
  vi.restoreAllMocks();
});

it("remounts real custom-editor frames before releasing queued saves and admits both replacements immediately", async () => {
  _resetLanguages();
  useTabs.setState(initialTabsState(), true);
  useProject.setState({ project: null, settings: { files: { autoSave: false } } as never });
  const path = "/p/layout.atelier.json";
  const backend = createMemoryBackend({ [path]: "{}" });
  const controller = new EditorController(backend);
  active.controller = controller;
  controller.start();
  _provideDocumentAttacher((file, options) => attachDocument(controller.manager, file, options));
  setPluginsBackend({ ...createMemoryPluginsBackend([]), webPageUrl: async () => "about:blank" });
  usePlugins.setState({
    plugins: [
      {
        id: "test.layout",
        path: "/plugin",
        version: "1",
        enabled: true,
        status: "active",
        hasCode: false,
        capabilities: [
          { id: "editor.read", granted: true },
          { id: "editor.write", granted: true },
        ],
      } as unknown as PluginInfo,
    ],
  });
  const removeKind = registerEditorKind({
    kind: CUSTOM_EDITOR_KIND,
    component: CustomEditor,
    title: () => "Layout",
    keepAlive: true,
    document: customEditorDocument,
  });
  const input = customEditorInput(
    "test.layout",
    { id: "drawing", title: "Drawing", patterns: ["*.atelier.json"], priority: "default", web: "web/index.html" },
    path,
  );
  const register = vi.spyOn(BoundDocument.prototype, "registerFrame");
  const errors: unknown[] = [];
  const frames = new Set<HTMLIFrameElement>();
  const ready: HTMLIFrameElement[] = [];
  let delayed: (() => void) | undefined;
  let holdFirstDrain = true;
  const install = (frame: HTMLIFrameElement) => {
    if (frames.has(frame)) return;
    frames.add(frame);
    const source = frame.contentWindow!;
    const instance = "layout-" + frames.size;
    const send = (message: object) =>
      window.dispatchEvent(new MessageEvent("message", { source, data: { tag: FRAME_TAG, instance, ...message } }));
    vi.spyOn(source, "postMessage").mockImplementation((raw: unknown) => {
      const message = raw as Record<string, unknown>;
      if (message.error) errors.push(message.error);
      if (message.reply === 1 && !message.error) send({ call: 2, op: "document.lifecycle", args: { enabled: true } });
      if (message.reply === 2 && !message.error) ready.push(frame);
      if (typeof message.hostCall === "string") {
        const reply = () => send({ hostReply: message.hostCall, value: null });
        if (message.op === "document.flush" && holdFirstDrain) {
          holdFirstDrain = false;
          delayed = reply;
        } else queueMicrotask(reply);
      }
    });
    send({ call: 1, op: "document.get" });
  };
  const observer = new MutationObserver(() => {
    for (const frame of document.querySelectorAll<HTMLIFrameElement>('iframe[data-plugin-webview="test.layout"]'))
      install(frame);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  await controller.openInput(input, { focus: false });
  const view = render(<EditorAreaView />);
  try {
    await waitFor(() => expect(ready).toHaveLength(1));
    const first = ready[0]!;
    const oldLease = register.mock.results[0]!.value;
    const generation = oldLease.read().generation;
    oldLease.replace(oldLease.read(), '{"kept":true}', "before-split");
    let splitting: void | Promise<void> = undefined;
    act(() => {
      splitting = controller.split(useTabs.getState().activePane, "row");
    });
    await waitFor(() => expect(delayed).toBeDefined());
    const writes: boolean[] = [];
    const originalSave = backend.save;
    vi.spyOn(backend, "save").mockImplementation(async (...args) => {
      writes.push(first.isConnected);
      return originalSave(...args);
    });
    // A real save is queued in DocModel while the layout owns the document operation queue.
    const queued = controller.manager.get(path)!.save("auto");
    await act(async () => {
      delayed!();
      await splitting;
      await queued;
    });
    await waitFor(() =>
      expect({
        ready: ready.length,
        frames: frames.size,
        errors,
        registrations: register.mock.results.map((r) => r.type),
      }).toEqual({ ready: 3, frames: 3, errors: [], registrations: ["return", "return", "return"] }),
    );
    expect(first.isConnected).toBe(false);
    expect(register).toHaveBeenCalledTimes(3);
    expect(register.mock.results.every((result) => result.type === "return")).toBe(true);
    expect(() => oldLease.read()).toThrow("no longer connected");
    for (const result of register.mock.results.slice(1))
      expect(result.value.read()).toMatchObject({ generation, text: '{"kept":true}', recoveryRequired: false });
    expect(errors).toEqual([]);
    expect(writes).toEqual([false]);
    expect(backend.files.get(path)).toBe('{"kept":true}');
  } finally {
    delayed?.();
    observer.disconnect();
    view.unmount();
    await customEditorDocument.close(input);
    controller.stop();
    removeKind();
  }
});
