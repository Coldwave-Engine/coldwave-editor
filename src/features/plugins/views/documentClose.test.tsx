import { afterEach, expect, it, vi } from "vitest";
import * as contributions from "@/workbench/contributions";
import { confirmLeave, type CloseDeps } from "@/features/app/closeGuard";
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
import { ask } from "@/workbench/messages";
import { provideNotificationService, registerEditorKind } from "@/workbench/contributions";
import { createMemoryPluginsBackend, setPluginsBackend } from "../backend";
import { usePlugins } from "../store";
import { BoundDocument, type BoundDocumentFrame, type DocumentSnapshot } from "./boundDocument";
import { CustomEditor, customEditorDocument, customEditorInput, CUSTOM_EDITOR_KIND } from "./customEditor";
import { FRAME_TAG } from "./frame";

const active = vi.hoisted(() => ({ controller: null as EditorController | null }));
vi.mock("@/editor/core/controller", async (original) => ({
  ...(await original<object>()),
  editorController: () => active.controller!,
}));
vi.mock("@/workbench/messages", async (original) => ({ ...(await original<object>()), ask: vi.fn() }));
vi.mock("@/editor/core/view/TextEditorHost", () => ({ TextEditorHost: () => null }));
vi.mock("@/editor/core/view/FindBar", () => ({ FindBar: () => null }));
vi.mock("@/editor/core/view/Banner", () => ({ EditorBanners: () => null, VirtualBanner: () => null }));
vi.mock("@/editor/core/view/StatusItems", () => ({ CodeBreadcrumbs: () => null }));

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  _provideDocumentAttacher(null);
  setPluginsBackend(null);
  usePlugins.setState({ plugins: [] });
  useDocMeta.setState({}, true);
  useProject.setState({ project: null, settings: null });
  useTabs.setState(initialTabsState(), true);
  provideNotificationService({ notify: () => {} });
  active.controller = null;
  vi.restoreAllMocks();
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

interface Renderer {
  frame: HTMLIFrameElement;
  ready: boolean;
  state?: DocumentSnapshot & { frameId: string };
  flush?: () => Promise<void>;
  checkpoint?: () => Promise<void>;
  call(op: string, args?: object): Promise<unknown>;
}

let sequence = 0;
async function mounted() {
  _resetLanguages();
  localStorage.clear();
  useTabs.setState(initialTabsState(), true);
  useProject.setState({ project: null, settings: { files: { autoSave: false } } as never });
  const path = "/p/close-" + ++sequence + ".atelier.json";
  const backend = createMemoryBackend({ [path]: "{}" });
  const controller = new EditorController(backend);
  active.controller = controller;
  const notify = vi.fn();
  provideNotificationService({ notify });
  controller.start();
  _provideDocumentAttacher((file, options) => attachDocument(controller.manager, file, options));
  setPluginsBackend({ ...createMemoryPluginsBackend([]), webPageUrl: async () => "about:blank" });
  usePlugins.setState({
    plugins: [
      {
        id: "test.close",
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
    title: () => "Drawing",
    keepAlive: true,
    document: customEditorDocument,
  });
  const removeFiller = registerEditorKind({ kind: "close-filler", component: () => null, title: () => "Filler" });
  const filler = { kind: "close-filler", key: "filler" };
  const input = customEditorInput(
    "test.close",
    {
      id: "drawing",
      title: "Drawing",
      patterns: ["*.atelier.json"],
      priority: "default",
      web: "web/index.html",
    },
    path,
  );
  const register = vi.spyOn(BoundDocument.prototype, "registerFrame");
  const renderers: Renderer[] = [];
  const install = (frame: HTMLIFrameElement) => {
    if (renderers.some((renderer) => renderer.frame === frame)) return;
    const source = frame.contentWindow!;
    const instance = "close-frame-" + renderers.length;
    let nextCall = 0;
    const replies = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
    const send = (message: object) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          source,
          data: { tag: FRAME_TAG, instance, ...message },
        }),
      );
    const renderer: Renderer = {
      frame,
      ready: false,
      call: (op, args = {}) =>
        new Promise((resolve, reject) => {
          const call = ++nextCall;
          replies.set(call, { resolve, reject });
          send({ call, op, args });
        }),
    };
    renderers.push(renderer);
    vi.spyOn(source, "postMessage").mockImplementation((raw: unknown) => {
      const message = raw as Record<string, unknown>;
      if (message.document)
        renderer.state = { ...renderer.state, ...(message.document as Renderer["state"]) } as Renderer["state"];
      if (typeof message.reply === "number") {
        const pending = replies.get(message.reply);
        replies.delete(message.reply);
        if (message.error) pending?.reject(new Error(String(message.error)));
        else pending?.resolve(message.value);
      }
      if (typeof message.hostCall === "string") {
        const action = message.op === "document.flush" ? renderer.flush : renderer.checkpoint;
        void Promise.resolve()
          .then(() => action?.())
          .then(
            () => send({ hostReply: message.hostCall, value: null }),
            (error: unknown) => send({ hostReply: message.hostCall, error: String(error) }),
          );
      }
    });
    void renderer.call("document.get").then(async (snapshot) => {
      renderer.state = snapshot as Renderer["state"];
      await renderer.call("document.lifecycle", { enabled: true });
      renderer.ready = true;
    });
  };
  const observer = new MutationObserver(() => {
    for (const frame of document.querySelectorAll<HTMLIFrameElement>('iframe[data-plugin-webview="test.close"]'))
      install(frame);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  await controller.openInput(filler, { focus: false });
  const firstPane = useTabs.getState().activePane;
  await controller.openInput(input, { focus: false });
  const view = render(<EditorAreaView />);
  cleanups.push(async () => {
    observer.disconnect();
    view.unmount();
    await customEditorDocument.close(input);
    controller.stop();
    removeKind();
    removeFiller();
  });
  await waitFor(() => expect(renderers.filter((r) => r.ready && r.frame.isConnected)).toHaveLength(1));
  await act(async () => {
    await controller.split(firstPane, "row");
  });
  await waitFor(() => expect(renderers.filter((r) => r.ready && r.frame.isConnected)).toHaveLength(2));
  const first = renderers.find(
    (r) => r.frame.isConnected && r.frame.closest("[data-pane-id]")?.getAttribute("data-pane-id") === firstPane,
  )!;
  const sibling = renderers.find((r) => r.frame.isConnected && r !== first)!;
  const tab = useTabs.getState().panes[firstPane]!.tabs.find((t) => t.input.key === input.key)!;
  const lease = (renderer: Renderer) =>
    register.mock.results
      .filter((r) => r.type === "return")
      .map((r) => r.value as BoundDocumentFrame)
      .find((r) => r.id === renderer.state!.frameId)!;
  return {
    path,
    backend,
    controller,
    notify,
    input,
    filler,
    firstPane,
    tab,
    first,
    sibling,
    lease,
    layout: useTabs.getState().layout,
    model: controller.manager.get(path)!,
  };
}

it.each(["flush", "checkpoint"] as const)(
  "waits for queued autosave %s before removing one same-layout split frame",
  async (phase) => {
    const s = await mounted();
    const entered = deferred(),
      release = deferred();
    s.first[phase] = async () => {
      entered.resolve();
      await release.promise;
    };
    const saving = s.controller.manager.saveAll("auto");
    let closed = false;
    let closing: Promise<boolean> | undefined;
    try {
      await entered.promise;
      act(() => {
        closing = s.controller.closeTab(s.firstPane, s.tab.id).then((result) => {
          closed = true;
          return result;
        });
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect.soft(s.first.frame.isConnected).toBe(true);
      expect.soft(closed).toBe(false);
    } finally {
      release.resolve();
    }
    await act(async () => {
      await saving;
      expect(await closing).toBe(true);
    });
    expect(s.notify).not.toHaveBeenCalled();
    expect(s.first.frame.isConnected).toBe(false);
    expect(s.sibling.frame.isConnected).toBe(true);
    expect(() => s.lease(s.first).read()).toThrow("no longer connected");
    expect(s.lease(s.sibling).read()).toMatchObject({ text: "{}", recoveryRequired: false, dirty: false });
    expect(useTabs.getState().layout).toBe(s.layout);
    expect(useTabs.getState().panes[s.firstPane]!.tabs.map((t) => t.input.key)).toContain(s.filler.key);
    expect(s.backend.files.get(s.path)).toBe("{}");
  },
);

it("drains exact pending text from the removed frame before its sibling explicitly saves", async () => {
  const s = await mounted();
  const text = '{"pending":"literal pending text"}';
  await act(async () => {
    await s.first.call("document.pending", { pending: true });
  });
  let drained = 0;
  s.first.flush = async () => {
    drained++;
    const base = s.first.state!;
    await s.first.call("document.replace", {
      generation: base.generation,
      version: base.version,
      transactionId: "pending-close",
      text,
    });
    await s.first.call("document.pending", { pending: false });
  };
  await act(async () => {
    expect(await s.controller.closeTab(s.firstPane, s.tab.id)).toBe(true);
  });
  expect(drained).toBe(1);
  expect(() => s.lease(s.first).read()).toThrow("no longer connected");
  expect(s.lease(s.sibling).read()).toMatchObject({ text, recoveryRequired: false, dirty: true });
  expect(s.backend.files.get(s.path)).toBe("{}");
  await act(async () => {
    await s.controller.saveAll();
  });
  expect(s.backend.files.get(s.path)).toBe(text);
  expect(s.lease(s.sibling).read().dirty).toBe(false);
  expect(s.notify).not.toHaveBeenCalled();
  expect(useTabs.getState().layout).toBe(s.layout);
});

it("preserves the pending frame and reports a drain failure instead of closing it", async () => {
  const s = await mounted();
  await act(async () => {
    await s.first.call("document.pending", { pending: true });
  });
  s.first.flush = async () => {
    throw new Error("renderer could not drain pending text");
  };
  await act(async () => {
    expect(await s.controller.closeTab(s.firstPane, s.tab.id)).toBe(false);
  });
  expect(s.first.frame.isConnected).toBe(true);
  expect(s.lease(s.first).read()).toMatchObject({ dirty: true, recoveryRequired: false });
  expect(s.sibling.frame.isConnected).toBe(true);
  expect(s.backend.files.get(s.path)).toBe("{}");
  expect(s.notify).toHaveBeenCalledWith(
    expect.objectContaining({ level: "error", body: expect.stringContaining("renderer could not drain") }),
  );
});

it("keeps last-reference dirty-close Cancel editable after draining pending text", async () => {
  const s = await mounted();
  await act(async () => {
    expect(await s.controller.closeTab(s.firstPane, s.tab.id)).toBe(true);
  });
  const text = '{"pending":"cancel keeps this"}';
  await act(async () => {
    await s.sibling.call("document.pending", { pending: true });
  });
  s.sibling.flush = async () => {
    const base = s.sibling.state!;
    await s.sibling.call("document.replace", {
      generation: base.generation,
      version: base.version,
      transactionId: "pending-cancel",
      text,
    });
    await s.sibling.call("document.pending", { pending: false });
  };
  vi.mocked(ask).mockResolvedValueOnce({ button: "cancel", checked: false });
  await act(async () => {
    expect(await s.controller.closeInput(s.input.key)).toBe(false);
  });
  expect(ask).toHaveBeenCalledOnce();
  expect(s.sibling.frame.isConnected).toBe(true);
  expect(s.lease(s.sibling).read()).toMatchObject({ text, dirty: true, recoveryRequired: false });
  const current = s.lease(s.sibling).read();
  expect(() => s.lease(s.sibling).replace(current, '{"still":"editable"}', "after-cancel")).not.toThrow();
  expect(s.backend.files.get(s.path)).toBe("{}");
  expect(s.notify).not.toHaveBeenCalled();
});

it("does not drain an unrelated custom document when only the filler tab closes", async () => {
  const s = await mounted();
  await act(async () => {
    await s.first.call("document.pending", { pending: true });
  });
  const flush = vi.fn(async () => {
    throw new Error("unrelated pending renderer");
  });
  s.first.flush = flush;
  const filler = useTabs.getState().panes[s.firstPane]!.tabs.find((tab) => tab.input.key === s.filler.key)!;
  await act(async () => {
    expect(await s.controller.closeTab(s.firstPane, filler.id)).toBe(true);
  });
  expect(flush).not.toHaveBeenCalled();
  expect(s.first.frame.isConnected).toBe(true);
  expect(s.lease(s.first).read()).toMatchObject({ dirty: true, recoveryRequired: false });
  expect(s.notify).not.toHaveBeenCalled();
});

it.each(["same-layout", "remove-pane"] as const)(
  "keeps saved bytes after Don't Save with autosave enabled (%s)",
  async (layout) => {
    const s = await mounted();
    const renderer = s.sibling;
    await act(async () => {
      expect(await s.controller.closeTab(s.firstPane, s.tab.id)).toBe(true);
      if (layout === "same-layout") {
        const pane = renderer.frame.closest("[data-pane-id]")!.getAttribute("data-pane-id")!;
        await s.controller.openInput(s.filler, { pane, focus: false });
        await s.controller.openInput(s.input, { pane, focus: false });
      }
    });
    const beforeLayout = useTabs.getState().layout;
    useProject.setState({ settings: { files: { autoSave: true } } as never });
    await act(async () => {
      const base = renderer.state!;
      await renderer.call("document.replace", {
        generation: base.generation,
        version: base.version,
        transactionId: "discard-native-repro",
        text: '{"elements":[{"id":"unsaved-third-shape"}]}',
      });
    });
    expect(s.model.getMeta().dirty).toBe(true);
    expect(s.backend.files.get(s.path)).toBe("{}");
    const save = vi.spyOn(s.backend, "save");
    let checkpointAutosave: Promise<unknown> | undefined;
    renderer.checkpoint = async () => {
      checkpointAutosave = Promise.all(Array.from({ length: 12 }, () => s.controller.manager.saveAll("auto")));
    };
    vi.mocked(ask).mockImplementationOnce(async () => {
      await s.controller.manager.saveAll("auto");
      expect(s.backend.files.get(s.path)).toBe("{}");
      return { button: "discard", checked: false };
    });
    await act(async () => {
      expect(await s.controller.closeInput(s.input.key)).toBe(true);
    });
    await checkpointAutosave;
    await waitFor(() => expect(s.controller.manager.get(s.path)).toBeUndefined());
    expect(s.backend.files.get(s.path)).toBe("{}");
    expect(save).not.toHaveBeenCalled();
    expect(renderer.frame.isConnected).toBe(false);
    expect(() => s.lease(renderer).read()).toThrow("no longer connected");
    expect(s.notify).not.toHaveBeenCalled();
    if (layout === "same-layout") expect(useTabs.getState().layout).toBe(beforeLayout);
    else expect(useTabs.getState().layout).not.toBe(beforeLayout);
    const reopened = await s.controller.manager.acquire(s.path);
    expect(reopened.sync.localText.toString()).toBe("{}");
    s.controller.manager.release(reopened);
  },
);

it.each(["cancel", "save"] as const)("preserves %s with autosave enabled", async (decision) => {
  const s = await mounted();
  const text = '{"pending":"literal close decision"}';
  useProject.setState({ settings: { files: { autoSave: true } } as never });
  await act(async () => {
    const base = s.first.state!;
    await s.first.call("document.replace", {
      generation: base.generation,
      version: base.version,
      transactionId: "save-cancel-control",
      text,
    });
  });
  vi.mocked(ask).mockResolvedValueOnce({ button: decision, checked: false });
  await act(async () => {
    expect(await s.controller.closeInput(s.input.key)).toBe(decision === "save");
  });
  if (decision === "save") {
    await waitFor(() => expect(s.controller.manager.get(s.path)).toBeUndefined());
    expect(s.backend.files.get(s.path)).toBe(text);
  } else {
    expect(s.first.frame.isConnected).toBe(true);
    expect(s.sibling.frame.isConnected).toBe(true);
    expect(s.backend.files.get(s.path)).toBe("{}");
    const current = s.lease(s.first).read();
    expect(() => s.lease(s.first).replace(current, '{"after":"cancel"}', "after-native-cancel")).not.toThrow();
    await s.controller.manager.saveAll("auto");
    expect(s.backend.files.get(s.path)).toBe('{"after":"cancel"}');
  }
  expect(s.notify).not.toHaveBeenCalled();
});

it("retains the document when discard checkpoint fails, then permits a successful discard retry", async () => {
  const s = await mounted();
  useProject.setState({ settings: { files: { autoSave: true } } as never });
  await act(async () => {
    const base = s.first.state!;
    await s.first.call("document.replace", {
      generation: base.generation,
      version: base.version,
      transactionId: "failed-discard",
      text: '{"keep":"until accepted"}',
    });
  });
  s.first.checkpoint = async () => {
    throw new Error("recovery checkpoint unavailable");
  };
  vi.mocked(ask).mockResolvedValueOnce({ button: "discard", checked: false });
  await act(async () => {
    expect(await s.controller.closeInput(s.input.key)).toBe(false);
  });
  expect(s.first.frame.isConnected).toBe(true);
  expect(s.sibling.frame.isConnected).toBe(true);
  expect(s.model.getMeta().dirty).toBe(true);
  expect(s.backend.files.get(s.path)).toBe("{}");
  expect(s.notify).toHaveBeenCalledWith(
    expect.objectContaining({
      level: "error",
      body: expect.stringContaining("recovery checkpoint unavailable"),
    }),
  );
  s.first.checkpoint = undefined;
  vi.mocked(ask).mockResolvedValueOnce({ button: "discard", checked: false });
  await act(async () => {
    expect(await s.controller.closeInput(s.input.key)).toBe(true);
  });
  await waitFor(() => expect(s.controller.manager.get(s.path)).toBeUndefined());
  expect(s.backend.files.get(s.path)).toBe("{}");
});

it.each(["accepted edit", "pending frame edit"] as const)(
  "counts one mounted split custom document once on project leave after %s",
  async (phase) => {
    const s = await mounted();
    const changed = '{"one":"dirty document"}';
    const replace = async () => {
      const base = s.first.state!;
      await s.first.call("document.replace", {
        generation: base.generation,
        version: base.version,
        transactionId: "project-close-count",
        text: changed,
      });
    };
    await act(async () => {
      if (phase === "accepted edit") await replace();
      else {
        await s.first.call("document.pending", { pending: true });
        s.first.flush = async () => {
          await replace();
          await s.first.call("document.pending", { pending: false });
        };
      }
    });
    vi.spyOn(contributions, "maybeEditorService").mockReturnValue({
      dirtyDocumentIds: () =>
        [...s.controller.manager.byId.values()].filter((m) => m.getMeta().dirty).map((m) => m.doc),
    } as never);
    const prompt = vi.fn(async () => ({ button: "cancel", checked: false }));
    const deps: CloseDeps = {
      ask: prompt,
      saveAll: () => s.controller.saveAll(),
      prepareClose: () => s.controller.prepareClose(),
      disableConfirmExit: async () => {},
      disableConfirmTerminate: async () => {},
      runningProcesses: async () => [],
      onSaveFailed: vi.fn(),
    };
    await act(async () => {
      expect(await confirmLeave(deps, "synthetic project")).toBe(false);
    });
    expect(prompt).toHaveBeenCalledOnce();
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining("1 file has") }));
    expect(s.backend.files.get(s.path)).toBe("{}");
    expect(s.model.getMeta().dirty).toBe(true);
    expect(s.first.frame.isConnected && s.sibling.frame.isConnected).toBe(true);
    expect(() =>
      s.lease(s.first).replace(s.lease(s.first).read(), '{"still":"editable"}', "after-count-cancel"),
    ).not.toThrow();
    expect(deps.onSaveFailed).not.toHaveBeenCalled();
  },
);
