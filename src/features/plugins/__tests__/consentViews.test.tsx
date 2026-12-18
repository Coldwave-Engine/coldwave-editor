import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PluginInfo, UiContribution } from "@/bindings";
import { Icon } from "@/ui/icons";
import { useContributions } from "@/workbench/contributions";
import { createMemoryPluginsBackend, setPluginsBackend } from "@/features/plugins/backend";
import { syncProjection } from "@/features/plugins/bridge";
import { defineBuiltinUiPoints } from "@/features/plugins/points";
import { setConsentPrompt, usePlugins } from "@/features/plugins/store";

const pnglessIcon = { light: '<svg viewBox="0 0 24 24"><path d="M1 1h20v20H1z"/></svg>', dark: null };
function plugin(extra: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: "example.tools",
    name: "Example Tools",
    version: "1.0.0",
    source: "linked",
    enabled: true,
    status: "needsConsent",
    activation: ["on-command:*", "on-view:home", "on-view:detail"],
    icon: pnglessIcon,
    capabilities: [{ id: "process:tool", description: "Run tool", risk: "high", optional: false, granted: false }],
    warnings: [],
    contributions: [],
    ...extra,
  } as PluginInfo;
}
const id = "plugin.example.tools.home";
const windows = () => useContributions.getState().toolWindows;
let stop = () => {};
let undefine = () => {};
let backend: ReturnType<typeof createMemoryPluginsBackend>;
let snapshot: { plugins: PluginInfo[]; ui: UiContribution[]; activeTheme: null };
function publish(plugins: PluginInfo[], ui: UiContribution[] = []) {
  snapshot = { plugins, ui, activeTheme: null };
  act(() => usePlugins.setState(snapshot));
}
function liveView(group?: string): UiContribution {
  return {
    pluginId: "example.tools",
    point: "views",
    key: "home",
    decl: {
      id: "home",
      title: "Example Tools",
      location: "left",
      native: "test.workspace",
      ...(group ? { group } : {}),
    },
  };
}
beforeEach(() => {
  undefine = defineBuiltinUiPoints();
  backend = createMemoryPluginsBackend([]);
  for (const name of ["assets", "activationEvent", "renderView", "webPageUrl", "runCommand", "grant"] as const)
    vi.spyOn(backend, name);
  vi.spyOn(backend, "list").mockImplementation(async () => snapshot);
  setPluginsBackend(backend);
  publish([]);
  usePlugins.setState({ busy: {} });
  stop = syncProjection();
});
afterEach(() => {
  stop();
  undefine();
  setConsentPrompt(null);
  setPluginsBackend(null);
});

describe("permission review sidebar", () => {
  it.each(["installed", "linked", "dev"] as const)(
    "offers a host-only launcher for an enabled %s view package",
    (source) => {
      publish([plugin({ source })]);
      const entry = windows().get(id)!;
      expect(entry).toMatchObject({ title: "Example Tools", anchor: "left", stripe: "shown" });
      expect(entry.icon).toMatch(/^ext:pluginIcon\/example.tools\//);
      const Body = entry.component;
      const result = render(
        <>
          <Icon name={entry.icon} />
          <Body id={id} />
        </>,
      );
      expect(result.container.querySelector("svg path")).not.toBeNull();
      expect(screen.getByText("Needs permission")).toBeVisible();
      expect(screen.queryByText("Example Tools")).not.toBeInTheDocument();
      expect(result.container.querySelector("iframe, script, img")).toBeNull();
      for (const name of ["assets", "activationEvent", "renderView", "webPageUrl", "runCommand", "grant"] as const)
        expect(backend[name]).not.toHaveBeenCalled();
      expect(windows().has("plugin.example.tools.detail")).toBe(false);
    },
  );

  it("suppresses stale live declarations while the package awaits consent", () => {
    publish([plugin()], [liveView()]);
    const Body = windows().get(id)!.component;
    render(<Body id={id} />);
    expect(screen.getByRole("button", { name: "Review Permissions…" })).toBeVisible();
    expect(screen.queryByText("This native workspace is unavailable")).not.toBeInTheDocument();
    expect(backend.activationEvent).not.toHaveBeenCalled();
    expect(backend.renderView).not.toHaveBeenCalled();
    expect(backend.webPageUrl).not.toHaveBeenCalled();
  });

  it("uses the normal permission prompt and keeps the plugin off when cancelled", async () => {
    publish([plugin()]);
    const prompt = vi.fn(async () => null);
    setConsentPrompt(prompt);
    const Body = windows().get(id)!.component;
    render(<Body id={id} />);
    fireEvent.click(screen.getByRole("button", { name: "Review Permissions…" }));
    await waitFor(() =>
      expect(prompt).toHaveBeenCalledWith(
        expect.objectContaining({
          pluginId: "example.tools",
          kind: "grant",
          capabilities: plugin().capabilities,
        }),
      ),
    );
    expect(backend.grant).not.toHaveBeenCalled();
    expect(usePlugins.getState().plugins[0]?.status).toBe("needsConsent");
    expect(windows().has(id)).toBe(true);
  });

  it("replaces the same sidebar ID only after explicit consent, then restores it on revocation", async () => {
    publish([plugin()]);
    const pending = windows().get(id)!;
    const prompt = vi.fn(async () => ({ optional: [] }));
    setConsentPrompt(prompt);
    vi.mocked(backend.grant).mockImplementation(async () => {
      snapshot = { plugins: [plugin({ status: "inactive" })], ui: [liveView()], activeTheme: null };
      return snapshot.plugins[0]!;
    });
    const observed: boolean[] = [];
    const unsubscribe = useContributions.subscribe(() => observed.push(windows().has(id)));
    const Body = pending.component;
    const result = render(<Body id={id} />);
    fireEvent.click(screen.getByRole("button", { name: "Review Permissions…" }));
    await waitFor(() => expect(backend.grant).toHaveBeenCalledWith("example.tools", { optional: [] }));
    await waitFor(() => expect(windows().get(id)).not.toBe(pending));
    expect([...windows().keys()].filter((key) => key.startsWith("plugin.example.tools."))).toEqual([id]);
    expect(observed).not.toContain(false);
    const active = windows().get(id)!;
    publish([plugin()]);
    expect(windows().get(id)).not.toBe(active);
    expect(observed).not.toContain(false);
    expect(screen.getByRole("button", { name: "Review Permissions…" })).toBeVisible();
    result.unmount();
    unsubscribe();
  });

  it.each(["disabled", "uninstalled"])("withdraws a %s launcher and leaves no registered orphan", (state) => {
    publish([plugin()]);
    const Body = windows().get(id)!.component;
    render(<Body id={id} />);
    publish(state === "disabled" ? [plugin({ enabled: false })] : []);
    expect(windows().has(id)).toBe(false);
    expect(screen.queryByRole("button", { name: "Review Permissions…" })).not.toBeInTheDocument();
  });

  it("never projects invalid activation names or non-view packages", () => {
    for (const activation of [
      ["on-command:*"],
      ["on-view:"],
      ["on-view:*"],
      ["on-view:../../private"],
      ["on-view: home"],
    ]) {
      publish([plugin({ activation })]);
      expect(windows().has(id)).toBe(false);
      expect([...windows().keys()].some((key) => key.startsWith("plugin.example.tools."))).toBe(false);
    }
  });

  it("only supplies a fallback while enabled and awaiting consent", () => {
    for (const status of ["active", "inactive", "static", "disabled", "blocked", "failed"] as const) {
      publish([plugin({ status })]);
      expect(windows().has(id)).toBe(false);
    }
    publish([plugin({ icon: null, name: "<img src=x onerror=alert(1)>" })]);
    expect(windows().get(id)?.icon).toBe("plugin");
    expect(windows().get(id)?.title).toBe("<img src=x onerror=alert(1)>");
    expect(windows().get(id)?.verbatim).toBe(true);
  });

  it("removes its fallback when the real declaration belongs to a group", () => {
    publish([plugin()]);
    publish([plugin({ status: "inactive" })], [liveView("workspace")]);
    expect(windows().has(id)).toBe(false);
    expect(windows().has("plugin.example.tools.group:workspace")).toBe(true);
  });

  it("keeps unchanged launchers stable and disposes them at shutdown", () => {
    publish([plugin()]);
    const first = windows().get(id);
    publish([plugin()]);
    expect(windows().get(id)).toBe(first);
    publish([plugin({ name: "Renamed" })]);
    expect(windows().get(id)?.title).toBe("Renamed");
    stop();
    expect(windows().has(id)).toBe(false);
    stop = () => {};
  });
});
