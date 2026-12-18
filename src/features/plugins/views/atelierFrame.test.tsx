import { afterEach, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import type { PluginInfo } from "@/bindings";
import { createMemoryPluginsBackend, setPluginsBackend } from "../backend";
import { usePlugins } from "../store";
import { FRAME_TAG } from "./frame";
import { WebView } from "./WebView";
afterEach(() => {
  setPluginsBackend(null);
  usePlugins.setState({ plugins: [] });
  vi.clearAllMocks();
});
it("delivers structured error replies to the iframe when viewEvent rejects during plugin restart or timeout", async () => {
  const viewEvent = vi
    .fn()
    .mockRejectedValueOnce(new Error('plugin "coldwave.atelier" crashed and restarts in 1.0s'))
    .mockRejectedValueOnce(new Error('plugin "coldwave.atelier" timed out after 5s'));
  setPluginsBackend({
    ...createMemoryPluginsBackend([]),
    webPageUrl: async () => "about:blank",
    viewEvent,
  });
  const plugin = {
    id: "coldwave.atelier",
    path: "/plugin",
    version: "1",
    enabled: true,
    status: "active",
    hasCode: true,
    capabilities: [{ id: "secrets", granted: true }],
  } as unknown as PluginInfo;
  usePlugins.setState({ plugins: [plugin] });

  const view = render(<WebView pluginId="coldwave.atelier" view="editor" label="Atelier" />);
  const frame = await waitFor(() => {
    const f = view.container.querySelector("iframe");
    expect(f).not.toBeNull();
    return f!;
  });
  const posted: Record<string, unknown>[] = [];
  vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation((value) => posted.push(value));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

  const sendText = (payload: unknown) =>
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          data: { tag: FRAME_TAG, instance: "a", text: JSON.stringify(payload) },
        }),
      ),
    );

  sendText({ id: "req-1", clientId: "client-a", method: "recovery.delete", params: { key: "doc:hola" } });
  await waitFor(() => {
    const replyMsg = posted.find(
      (msg) => typeof msg.text === "string" && (JSON.parse(msg.text) as { id?: string }).id === "req-1",
    );
    expect(replyMsg).toBeDefined();
    expect(JSON.parse(replyMsg!.text as string)).toEqual({
      id: "req-1",
      clientId: "client-a",
      error: {
        code: "unavailable",
        retryable: true,
        retryAfterMs: 1000,
        message: 'plugin "coldwave.atelier" crashed and restarts in 1.0s',
      },
    });
  });

  sendText({ id: "req-2", clientId: "client-a", method: "remote.spaces", params: {} });
  await waitFor(() => {
    const replyMsg = posted.find(
      (msg) => typeof msg.text === "string" && (JSON.parse(msg.text) as { id?: string }).id === "req-2",
    );
    expect(replyMsg).toBeDefined();
    expect(JSON.parse(replyMsg!.text as string)).toEqual({
      id: "req-2",
      clientId: "client-a",
      error: {
        code: "failed",
        retryable: false,
        message: 'plugin "coldwave.atelier" timed out after 5s',
      },
    });
  });

  warn.mockRestore();
  view.unmount();
});
