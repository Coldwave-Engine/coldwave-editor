import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { PluginInfo, PluginStatus, UiContribution } from "@/bindings";
import { EditorController, useTabs } from "@/editor/core/controller";
import { createMemoryBackend } from "@/editor/core/backend";
import { initialTabsState } from "@/editor/core/model/tabs";
import { provideEditorService, useContributions, type EditorService } from "@/workbench/contributions";
import { createMemoryPluginsBackend, setPluginsBackend } from "../backend";
import { usePlugins } from "../store";
import { startViewUi } from "../uiPoints";
import { FRAME_TAG } from "../views/frame";
import { PluginViewTab } from "../views/PluginViewEditor";
import { WebView } from "../views/WebView";
import { PLUGIN_VIEW_EDITOR_KIND, checkedViewTabInput, viewTabData, viewTabInput } from "../views/viewTab";

const plugin = {
  id: "acme.resources",
  enabled: true,
  hasCode: true,
  status: "active",
  capabilities: [],
} as unknown as PluginInfo;
const declaration: UiContribution = {
  pluginId: plugin.id,
  point: "views",
  key: "resources",
  decl: { id: "resources", title: "Resources", location: "left", web: "web/index.html" },
};
const request = {
  op: "open-view-tab",
  key: '["scope","resource:1"]',
  title: "Resource 1",
  view: "resources",
  state: { id: "resource:1", scope: { project: "fixture" } },
};
let controller: EditorController | null = null;
let openInput = vi.fn<EditorService["openInput"]>();
let viewEvent = vi.fn();

beforeEach(() => {
  openInput = vi.fn(async () => {});
  viewEvent = vi.fn(async () => {});
  provideEditorService({ openInput } as unknown as EditorService);
  usePlugins.setState({ plugins: [plugin], ui: [declaration] });
  setPluginsBackend({ ...createMemoryPluginsBackend([]), webPageUrl: async () => "about:blank", viewEvent });
});

afterEach(() => {
  cleanup();
  controller?.stop();
  controller = null;
  useTabs.setState(initialTabsState(), true);
  usePlugins.setState({ plugins: [], ui: [] });
  setPluginsBackend(null);
  vi.restoreAllMocks();
});

async function bridge(container: HTMLElement) {
  const frame = await waitFor(() => {
    const frame = container.querySelector("iframe");
    expect(frame).not.toBeNull();
    return frame!;
  });
  const messages: Array<Record<string, unknown>> = [];
  vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation((message: unknown) => {
    const text = (message as { text?: string }).text;
    if (text) messages.push(JSON.parse(text) as Record<string, unknown>);
  });
  const send = (message: unknown, source: MessageEventSource | null = frame.contentWindow) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source,
          data: { tag: FRAME_TAG, text: JSON.stringify(message) },
        }),
      );
    });
  return { frame, messages, send };
}

describe("packaged view editor tabs", () => {
  it("requires a live, consented plugin and its own declared packaged web view", () => {
    expect(viewTabData(plugin.id, request, 100)).toMatchObject({ pluginId: plugin.id, view: "resources" });
    for (const status of ["needsConsent", "failed", "disabled", "blocked"] satisfies PluginStatus[]) {
      usePlugins.setState({ plugins: [{ ...plugin, status }] });
      expect(() => viewTabData(plugin.id, request, 100)).toThrow();
    }
    usePlugins.setState({ plugins: [{ ...plugin, enabled: false }] });
    expect(() => viewTabData(plugin.id, request, 100)).toThrow();
    usePlugins.setState({ plugins: [plugin], ui: [{ ...declaration, pluginId: "other.plugin" }] });
    expect(() => viewTabData(plugin.id, request, 100)).toThrow();
    usePlugins.setState({ ui: [{ ...declaration, decl: { id: "resources", title: "Resources" } }] });
    expect(() => viewTabData(plugin.id, request, 100)).toThrow();
    usePlugins.setState({ ui: [] });
    expect(() => viewTabData(plugin.id, request, 100)).toThrow();
  });

  it("bounds metadata and rejects URLs, paths, unknown fields and forged stored keys", () => {
    for (const changed of [
      { key: "" },
      { key: "x\ny" },
      { key: "x".repeat(2049) },
      { title: "" },
      { title: "x".repeat(257) },
      { title: "x\0y" },
      { view: "https://example.com" },
      { view: "web/index.html" },
      { view: "../resources" },
      { pluginId: "other.plugin" },
      { url: "about:blank" },
      { op: "wrong" },
    ])
      expect(() => viewTabData(plugin.id, { ...request, ...changed }, 100)).toThrow();
    expect(() => viewTabData(plugin.id, request, 80 * 1024 + 1)).toThrow();
    const input = viewTabInput(plugin.id, request, 100);
    expect(() => checkedViewTabInput({ ...input, key: "forged" })).toThrow();
  });

  it("copies bounded JSON context and rejects cyclic, deep, oversized or non-JSON state", () => {
    const state = { resource: { id: "one" }, flags: [true, null, 3] };
    const data = viewTabData(plugin.id, { ...request, state }, 100);
    state.resource.id = "changed";
    expect(data.state).toEqual({ resource: { id: "one" }, flags: [true, null, 3] });
    expect(viewTabData(plugin.id, { ...request, state: undefined }, 100).state).toBeNull();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    let deep: unknown = "leaf";
    for (let i = 0; i < 18; i++) deep = { child: deep };
    const getter = Object.defineProperty({}, "value", {
      get() {
        throw new Error("must not execute");
      },
    });
    for (const invalid of [
      cyclic,
      deep,
      "x".repeat(64 * 1024),
      Array(10001).fill(1),
      { missing: undefined },
      { callback: () => {} },
      { number: Infinity },
      { number: NaN },
      new Date(),
      getter,
      { [Symbol("hidden")]: true },
    ]) {
      expect(() => viewTabData(plugin.id, { ...request, state: invalid }, 100)).toThrow();
    }
  });

  it("reuses a plugin-scoped editor key and updates state without adding a tab", async () => {
    controller = new EditorController(createMemoryBackend());
    controller.start();
    const first = viewTabInput(plugin.id, request, 100);
    await controller.openInput(first, { focus: false });
    const state = useTabs.getState();
    const firstTab = state.panes[state.activePane]!.tabs[0]!;
    await controller.openInput(
      viewTabInput(
        plugin.id,
        {
          ...request,
          title: "Updated",
          state: { id: "resource:1", revision: 2 },
        },
        100,
      ),
      { focus: false },
    );
    const updated = useTabs.getState().panes[state.activePane]!;
    expect(updated.tabs).toHaveLength(1);
    expect(updated.tabs[0]!.id).toBe(firstTab.id);
    expect(updated.tabs[0]!.input.data).toMatchObject({ title: "Updated", state: { revision: 2 } });
    const other = { ...plugin, id: "other.plugin" };
    usePlugins.setState({ plugins: [plugin, other], ui: [declaration, { ...declaration, pluginId: other.id }] });
    await controller.openInput(viewTabInput(other.id, request, 100), { focus: false });
    expect(useTabs.getState().panes[state.activePane]!.tabs).toHaveLength(2);
  });

  it("registers a kept-alive editor kind without adding another tool window or session restoration", () => {
    const windows = [...useContributions.getState().toolWindows.keys()];
    const stop = startViewUi(() => {});
    try {
      const kind = useContributions.getState().editorKinds.get(PLUGIN_VIEW_EDITOR_KIND)!;
      expect(kind.component).toBe(PluginViewTab);
      expect(kind.keepAlive).toBe(true);
      expect(kind.restorable).not.toBe(true);
      expect([...useContributions.getState().toolWindows.keys()]).toEqual(windows);
    } finally {
      stop();
    }
  });

  it("consumes host requests only from its own sandboxed frame and reports errors to that frame", async () => {
    const rendered = render(<WebView pluginId={plugin.id} view="resources" label="Resources" />);
    const { frame, messages, send } = await bridge(rendered.container);
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    send(request, window);
    expect(openInput).not.toHaveBeenCalled();
    send(request);
    await waitFor(() => expect(openInput).toHaveBeenCalledTimes(1));
    expect(openInput.mock.calls[0]![0]).toMatchObject({ kind: PLUGIN_VIEW_EDITOR_KIND, data: { pluginId: plugin.id } });
    send({ ...request, view: "another-plugin/resources" });
    await waitFor(() => expect(messages.at(-1)).toMatchObject({ op: "view-tab-error" }));
    openInput.mockRejectedValueOnce(new Error("Editor unavailable"));
    send(request);
    await waitFor(() => expect(messages.at(-1)).toEqual({ op: "view-tab-error", error: "Editor unavailable" }));
    send({ op: "view-tab-ready" });
    expect(messages.some((message) => message.op === "view-tab-context")).toBe(false);
    expect(viewEvent).not.toHaveBeenCalled();
  });

  it("delivers context after load, ready handshake, state updates and frame reload", async () => {
    const input = viewTabInput(plugin.id, request, 100);
    const rendered = render(<PluginViewTab input={input} />);
    const { frame, messages, send } = await bridge(rendered.container);
    fireEvent.load(frame);
    expect(messages.at(-1)).toEqual({ op: "view-tab-context", state: request.state });
    messages.length = 0;
    send({ op: "view-tab-ready" });
    expect(messages).toEqual([{ op: "view-tab-context", state: request.state }]);
    const updated = viewTabInput(plugin.id, { ...request, state: { id: "resource:2" } }, 100);
    rendered.rerender(<PluginViewTab input={updated} />);
    expect(rendered.container.querySelector("iframe")).toBe(frame);
    await waitFor(() => expect(messages.at(-1)).toEqual({ op: "view-tab-context", state: { id: "resource:2" } }));
    messages.length = 0;
    fireEvent.load(frame);
    expect(messages).toEqual([{ op: "view-tab-context", state: { id: "resource:2" } }]);
    expect(viewEvent).not.toHaveBeenCalled();
  });

  it.each(["disabled", "withdrawn"])("unmounts the editor frame when its plugin is %s", async (reason) => {
    const rendered = render(<PluginViewTab input={viewTabInput(plugin.id, request, 100)} />);
    await bridge(rendered.container);
    act(() => usePlugins.setState(reason === "disabled" ? { plugins: [{ ...plugin, enabled: false }] } : { ui: [] }));
    expect(rendered.container.querySelector("iframe")).toBeNull();
  });
});
