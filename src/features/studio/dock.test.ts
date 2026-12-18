import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const windows = vi.hoisted(() => ({ visible: new Set<string>() }));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/workbench/contributions", () => ({
  toolWindowService: () => ({
    show: (id: string) => windows.visible.add(id),
    hide: (id: string) => windows.visible.delete(id),
    isVisible: (id: string) => windows.visible.has(id),
  }),
}));

import { installDock, showProblems, showProfiler, useDock } from "./dock";
import { useArrangement } from "./arrangement";
import { useStudioLayout } from "./layout";
import { usePause, type Pause } from "./pause";
import { PROFILER_WINDOW } from "./stepCost";

let off: () => void;

beforeEach(() => {
  windows.visible.clear();
  useStudioLayout.setState({ layout: "studio" });
  useDock.setState({ panel: null });
  off = installDock();
});

afterEach(() => off());

describe("one dock in both of a game's layouts", () => {
  it("keeps a panel open when the layout changes", async () => {
    useDock.setState({ panel: "profiler" });
    useStudioLayout.setState({ layout: "code" });
    await Promise.resolve();
    expect(useDock.getState().panel).toBe("profiler");
    expect(windows.visible.has(PROFILER_WINDOW)).toBe(false);
    useStudioLayout.setState({ layout: "studio" });
    await Promise.resolve();
    expect(useDock.getState().panel).toBe("profiler");
  });

  it("opens the Profiler and the Problems as its tabs in Code too, never a window", () => {
    useStudioLayout.setState({ layout: "code" });
    showProfiler();
    expect(useDock.getState().panel).toBe("profiler");
    showProblems();
    expect(useDock.getState().panel).toBe("problems");
    expect(windows.visible.size).toBe(0);
  });

  it("takes over a Profiler window left showing from before", async () => {
    windows.visible.add(PROFILER_WINDOW);
    useStudioLayout.setState({ layout: "code" });
    await Promise.resolve();
    expect(windows.visible.has(PROFILER_WINDOW)).toBe(false);
    expect(useDock.getState().panel).toBe("profiler");
  });

  it("opens nothing that was not open", async () => {
    useStudioLayout.setState({ layout: "code" });
    await Promise.resolve();
    expect(useDock.getState().panel).toBeNull();
    expect(windows.visible.size).toBe(0);
  });
});

describe("a held script's stop when the layout changes", () => {
  const held = { frames: [], values: [] } as unknown as Pause;
  afterEach(() => {
    usePause.setState({ pause: null });
    useArrangement.setState({ arrangement: "game" });
  });

  it("shows the Stopped panel again in the layout arrived at, though it was shut", () => {
    usePause.setState({ pause: held });
    for (const [from, to] of [
      ["code", "studio"],
      ["studio", "code"],
      ["focus", "studio"],
    ] as const) {
      useStudioLayout.setState({ layout: from });
      useDock.setState({ panel: null });
      useStudioLayout.setState({ layout: to });
      expect(useDock.getState().panel, `${from} to ${to}`).toBe("stopped");
    }
  });

  it("takes the place of another panel that was open, as the stop does when it begins", () => {
    usePause.setState({ pause: held });
    useDock.setState({ panel: "profiler" });
    useStudioLayout.setState({ layout: "code" });
    expect(useDock.getState().panel).toBe("stopped");
  });

  it("opens nothing with no script held, and nothing in the Debug layout, whose stop is under the ruler", () => {
    useStudioLayout.setState({ layout: "code" });
    expect(useDock.getState().panel).toBe(null);
    usePause.setState({ pause: held });
    useArrangement.setState({ arrangement: "debug" });
    useStudioLayout.setState({ layout: "studio" });
    expect(useDock.getState().panel).toBe(null);
    // Out of Debug's own layout the dock is the stop's place again.
    useStudioLayout.setState({ layout: "code" });
    expect(useDock.getState().panel).toBe("stopped");
  });
});
