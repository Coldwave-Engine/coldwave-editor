import { afterEach, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import type { PluginInfo } from "@/bindings";
import { createMemoryPluginsBackend, setPluginsBackend } from "../backend";
import { usePlugins } from "../store";
import { BoundDocument } from "./boundDocument";
import { FRAME_TAG } from "./frame";
import { WebView } from "./WebView";

afterEach(() => {
  setPluginsBackend(null);
  usePlugins.setState({ plugins: [] });
});

it("retains the document lease during plugin activation and revokes it when grants change", async () => {
  setPluginsBackend({ ...createMemoryPluginsBackend([]), webPageUrl: async () => "about:blank" });
  const plugin = {
    id: "test.draw",
    path: "/plugin",
    version: "1",
    enabled: true,
    status: "inactive",
    hasCode: true,
    capabilities: [
      { id: "editor.read", granted: true },
      { id: "editor.write", granted: true },
    ],
  } as unknown as PluginInfo;
  usePlugins.setState({ plugins: [plugin] });
  const document = new BoundDocument({
    read: () => ({ text: "{}", readOnly: false, dirty: false, name: "test.draw" }),
    bytes: async () => new Uint8Array(),
    edit: () => {},
    synced: async () => {},
    save: async () => {},
    history: () => false,
    changed: () => {},
  });
  const register = vi.spyOn(document, "registerFrame");
  const view = render(<WebView pluginId="test.draw" view="drawing" label="Drawing" document={document} />);
  try {
    const frame = await waitFor(() => {
      const f = view.container.querySelector("iframe");
      expect(f).not.toBeNull();
      return f!;
    });
    const posted: Record<string, unknown>[] = [];
    vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation((message) => {
      posted.push(message);
    });
    const send = (call: number, op: string, args = {}, instance = "a") =>
      act(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            source: frame.contentWindow,
            data: { tag: FRAME_TAG, instance, call, op, args },
          }),
        ),
      );
    send(1, "document.get");
    await waitFor(() => expect(posted.some((message) => message.reply === 1)).toBe(true));
    expect(posted.find((message) => message.reply === 1)).toMatchObject({ value: { target: expect.any(String) } });
    const lease = register.mock.results[0]!.value;
    expect(() => lease.read()).not.toThrow();
    act(() => usePlugins.setState({ plugins: [{ ...plugin, status: "active" }] }));
    send(2, "document.pending", { pending: false });
    await waitFor(() => expect(posted.find((message) => message.reply === 2)).toMatchObject({ value: null }));
    expect(register).toHaveBeenCalledTimes(1);
    act(() =>
      usePlugins.setState({
        plugins: [{ ...plugin, status: "active", capabilities: [{ id: "editor.read", granted: true }] } as PluginInfo],
      }),
    );
    send(3, "document.pending", { pending: false });
    await waitFor(() => expect(posted.find((message) => message.reply === 3)).toMatchObject({ code: "stale" }));
    send(4, "document.get");
    await waitFor(() => expect(posted.find((message) => message.reply === 4)).toMatchObject({ code: "stale" }));
    send(5, "document.replace", { version: 0, text: "changed" }, "b");
    await waitFor(() =>
      expect(posted.find((message) => message.reply === 5)).toMatchObject({
        error: "The document plugin is unavailable or missing permissions.",
      }),
    );
    act(() => usePlugins.setState({ plugins: [{ ...plugin, enabled: false, status: "disabled" }] }));
    send(6, "document.get", {}, "c");
    await waitFor(() =>
      expect(posted.find((message) => message.reply === 6)).toMatchObject({
        error: "The document plugin is unavailable or missing permissions.",
      }),
    );
  } finally {
    view.unmount();
  }
});

it.each(["grant", "navigation"])("withholds an asynchronous clipboard read after %s changes", async (change) => {
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let resolveRead!: (text: string) => void;
  const readText = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        resolveRead = resolve;
      }),
  );
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
  setPluginsBackend({ ...createMemoryPluginsBackend([]), webPageUrl: async () => "about:blank" });
  const plugin = {
    id: "test.clip",
    enabled: true,
    status: "active",
    hasCode: false,
    capabilities: [{ id: "clipboard", granted: true }],
  } as unknown as PluginInfo;
  usePlugins.setState({ plugins: [plugin] });
  const view = render(<WebView pluginId="test.clip" view="home" label="Clipboard test" />);
  try {
    const frame = await waitFor(() => {
      const f = view.container.querySelector("iframe");
      expect(f).not.toBeNull();
      return f!;
    });
    const posted: Record<string, unknown>[] = [];
    vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation((message) => {
      posted.push(message);
    });
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: { tag: FRAME_TAG, instance: "a", call: 1, op: "clipboard.readText" },
        }),
      ),
    );
    await waitFor(() => expect(readText).toHaveBeenCalledOnce());
    if (change === "grant") act(() => usePlugins.setState({ plugins: [{ ...plugin, capabilities: [] }] }));
    else
      act(() =>
        window.dispatchEvent(
          new MessageEvent("message", {
            source: frame.contentWindow,
            data: { tag: FRAME_TAG, instance: "a", documentDisconnect: true },
          }),
        ),
      );
    resolveRead("sensitive clipboard value");
    await waitFor(() =>
      expect(posted.find((message) => message.reply === 1)).toMatchObject({
        error: "The plugin view changed before the request finished.",
      }),
    );
    expect(posted.some((message) => message.value === "sensitive clipboard value")).toBe(false);
  } finally {
    view.unmount();
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
