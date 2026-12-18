/**
 * The breakpoints set in the game's scripts reach the running game: all of them when it
 * starts, and a file's again whenever they change. The engine keeps them when a script is
 * loaded again and when the game starts over. They are set in the editor's own gutter,
 * whose list this reads through the Studio's door to it.
 */
import { useBreakpoints } from "./breakpointsDoor";
import { call, commands } from "@/platform/ipc";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";

type Files = ReturnType<typeof useBreakpoints.getState>["byFile"];

/** The lines (from 1) of each script of the game in `folder` that stop it. */
export function stopLines(byFile: Files, muted: boolean, folder: string): Map<string, number[]> {
  const lines = new Map<string, number[]>();
  for (const [path, list] of Object.entries(byFile)) {
    if (!path.endsWith(".luau") || relativeTo(folder, path) === null) continue;
    const on = muted ? [] : list.filter((b) => b.enabled && b.logMessage === null).map((b) => b.line + 1);
    lines.set(path, on);
  }
  return lines;
}

/** Whether a breakpoint can stop the game in `byFile` (none while they are muted). */
function anyStop(byFile: Files, muted: boolean, project: string | null): boolean {
  if (!project) return false;
  for (const lines of stopLines(byFile, muted, projectFolder(project)).values()) if (lines.length > 0) return true;
  return false;
}

/** A breakpoint is set: the game plays live to stop there, never along a kept run (no Loop). */
export function breakingNow(): boolean {
  const { byFile, muted } = useBreakpoints.getState();
  return anyStop(byFile, muted, useStudio.getState().project);
}

/** `breakingNow()` as a hook: the Loop button is disabled while it is true. */
export function useBreaking(): boolean {
  const project = useStudio((s) => s.project);
  return useBreakpoints((s) => anyStop(s.byFile, s.muted, project));
}

export function installBreakpoints(): () => void {
  /** What each file was last sent, so that only a file that changed is sent again. */
  let sent = new Map<string, string>();
  const send = (all: boolean) => {
    const { project, phase } = useStudio.getState();
    if (!project || phase !== "ready") return;
    if (all) sent = new Map();
    const { byFile, muted } = useBreakpoints.getState();
    const now = stopLines(byFile, muted, projectFolder(project));
    // A file whose last breakpoint was removed is no longer in the list.
    for (const path of sent.keys()) if (!now.has(path)) now.set(path, []);
    for (const [path, lines] of now) {
      const key = lines.join(",");
      if ((sent.get(path) ?? "") === key) continue;
      sent.set(path, key);
      // An engine with no debugger refuses; the game runs as it did.
      void call(commands.engineDebugBreakpoints(path, lines)).catch(() => {});
    }
  };
  const stops = [
    useBreakpoints.subscribe(() => send(false)),
    useStudio.subscribe((s, was) => {
      if (s.info !== was.info && s.phase === "ready") send(true);
    }),
  ];
  send(true);
  return () => {
    for (const stop of stops) stop();
  };
}
