/**
 * The dock: which of its panels is open (the Profiler, Tests, the Problems, where a picture's
 * time goes, the stop, the game's saves, the assets opened large). Both of a game's layouts have it: over the lanes
 * under the game's timeline in Game, under the editor in Code (CodeDock.tsx, code frames 1
 * and 2). A panel open stays open when the layout changes, and a held script's stop is shown
 * again in the layout arrived at; no upstream window stands for one.
 */
import { create } from "zustand";
import { toolWindowService } from "@/workbench/contributions";
import { useArrangement } from "./arrangement";
import { useStudioLayout } from "./layout";
import { usePause } from "./pause";
import { PROFILER_WINDOW } from "./stepCost";

/** The dock's panel: the Landing (the copies' changes landed and held), the Profiler, the Tests, the Problems, where a picture's time goes, the editor's own speed, the stop of a script held at a line, the game's saves, what its scripts keep, the assets opened large, or the code Fusion made of the game's C#. */
export type DockPanel =
  | "landing"
  | "profiler"
  | "tests"
  | "problems"
  | "pace"
  | "self"
  | "behind"
  | "stopped"
  | "saves"
  | "state"
  | "assets"
  | "fusion";

export const useDock = create<{ panel: DockPanel | null }>(() => ({ panel: null }));

/** Shows the Profiler as the dock's tab, in either layout. */
export function showProfiler(): void {
  useDock.setState({ panel: "profiler" });
}

/** Shows the game's problems where a game keeps them: the dock's own Problems panel (F11), in either layout, and nowhere else. */
export function showProblems(): void {
  useDock.setState({ panel: "problems" });
}

/** Shows the game's saves in the dock. */
export function showSaves(): void {
  useDock.setState({ panel: "saves" });
}

/** Shows what the game's scripts keep between steps in the dock. */
export function showState(): void {
  useDock.setState({ panel: "state" });
}

/** Opens a panel of the dock, or shuts it when it is the one open. */
export function toggleDock(panel: DockPanel): void {
  useDock.setState((s) => ({ panel: s.panel === panel ? null : panel }));
}

/**
 * A Profiler window left showing from before (a session that kept it, a plain folder's) gives
 * way to the dock's Profiler tab when a game's layout is put in place, and a held script's
 * Stopped panel is shown again in the layout arrived at. Returns the stop.
 */
export function installDock(): () => void {
  return useStudioLayout.subscribe((s, prev) => {
    if (s.layout === prev.layout || s.layout === null) return;
    // A script still held: its stop is shown in the layout arrived at, though the tab was shut
    // in the one left. Never left to which views the change happens to draw again. The Debug
    // layout keeps the stop under its ruler instead (Thread.tsx).
    const debug = s.layout === "studio" && useArrangement.getState().arrangement === "debug";
    if (usePause.getState().pause !== null && !debug) useDock.setState({ panel: "stopped" });
    // After the layout's own windows are put in place.
    queueMicrotask(() => {
      const windows = toolWindowService();
      if (!windows.isVisible(PROFILER_WINDOW)) return;
      windows.hide(PROFILER_WINDOW);
      useDock.setState({ panel: "profiler" });
    });
  });
}
