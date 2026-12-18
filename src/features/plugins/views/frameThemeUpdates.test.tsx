import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import type { PluginInfo } from "@/bindings";
import { createMemoryPluginsBackend, setPluginsBackend } from "../backend";
import { usePlugins } from "../store";
import { WebView } from "./WebView";
import type { FrameTheme } from "./frame";

afterEach(() => {
  setPluginsBackend(null);
  usePlugins.setState({ plugins: [] });
});

it.each(["light", "dark"])("updates a loaded %s frame's density and custom metrics without reload", async (theme) => {
  const root = document.documentElement;
  const attributes = [...root.attributes].map(({ name, value }) => [name, value] as const);
  root.removeAttribute("style");
  root.removeAttribute("data-compact");
  root.dataset.theme = theme;
  const style = document.createElement("style");
  style.textContent = readFileSync("src/styles/tokens.css", "utf8");
  document.head.append(style);
  const url = vi.fn(async () => "about:blank");
  setPluginsBackend({ ...createMemoryPluginsBackend([]), webPageUrl: url });
  usePlugins.setState({
    plugins: [{ id: "acme.metrics", hasCode: false, enabled: true, capabilities: [] } as unknown as PluginInfo],
  });
  const view = render(<WebView pluginId="acme.metrics" view="main" label="Metrics" header="none" />);
  try {
    const frame = await waitFor(() => {
      const result = view.container.querySelector("iframe");
      expect(result).not.toBeNull();
      return result!;
    });
    const posted: Array<{ theme?: FrameTheme }> = [];
    vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation((message: unknown) => {
      posted.push(message as { theme?: FrameTheme });
    });
    fireEvent.load(frame);
    const latest = () => posted.filter((message) => message.theme).at(-1)?.theme;
    await waitFor(() => expect(latest()?.vars["--openidea-field-height"]).toBe("28px"));
    expect(latest()?.dark).toBe(theme === "dark");
    expect(latest()?.vars["--openidea-row-height"]).toBe("24px");

    act(() => root.setAttribute("data-compact", ""));
    await waitFor(() => expect(latest()?.vars["--openidea-field-height"]).toBe("24px"));
    expect(latest()?.vars["--openidea-row-height"]).toBe("22px");
    expect(latest()?.vars["--openidea-corner-inset-height"]).toBe("32px");

    act(() => root.style.setProperty("--h-field", "31px"));
    await waitFor(() => expect(latest()?.vars["--openidea-field-height"]).toBe("31px"));
    expect(latest()?.vars["--openidea-corner-inset-height"]).toBe("32px");
    act(() => {
      root.style.setProperty("--space-2", "10px");
      root.style.setProperty("--fs-small", "14px");
      root.dataset.theme = theme === "dark" ? "light" : "dark";
    });
    await waitFor(() => expect(latest()?.dark).toBe(theme !== "dark"));
    expect(latest()?.vars["--openidea-space-2"]).toBe("10px");
    expect(latest()?.vars["--openidea-font-size-small"]).toBe("14px");
    expect(view.container.querySelector("iframe")).toBe(frame);
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    expect(url).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    style.remove();
    for (const { name } of [...root.attributes]) root.removeAttribute(name);
    for (const [name, value] of attributes) root.setAttribute(name, value);
  }
});
