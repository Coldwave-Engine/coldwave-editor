/**
 * The stops a script has come to in this game while it was open here, kept so a stop can say
 * where it stood before at the same line (code frame 2: "Stopped at this line before · step 86,
 * for slime_1 · 0:01.4"). The engine keeps no record of earlier stops; the editor saw each one.
 * A stop of the same line at the same step, seen again on going back, is one stop.
 */
import { create } from "zustand";
import { usePause, type Pause } from "./pause";
import { useStudio } from "./store";

export interface StopSeen {
  /** The file as an absolute path, and the line from 1. */
  file: string;
  line: number;
  step: number;
  /** The thing the script was running for, as the engine named it. */
  entity: string | null;
}

/** At most this many earlier stops are kept. */
const KEPT = 64;

export const useStopsSeen = create<{ project: string | null; seen: StopSeen[] }>(() => ({ project: null, seen: [] }));

/** The earlier stops at the line `pause` stands at, latest first; the stop itself left out. */
export function stopsBefore(pause: Pause, seen: readonly StopSeen[]): StopSeen[] {
  const top = pause.frames[0];
  if (!top) return [];
  return seen.filter((s) => s.file === top.file && s.line === top.line && s.step !== pause.step).reverse();
}

/** Each new stop is kept, for the game open now; another game starts the list again. */
export function installStopsSeen(): () => void {
  return usePause.subscribe((s, was) => {
    const top = s.pause?.frames[0];
    const project = useStudio.getState().project;
    if (useStopsSeen.getState().project !== project) useStopsSeen.setState({ project, seen: [] });
    if (!s.pause || !top) return;
    const before = was.pause?.frames[0];
    if (was.pause && before?.file === top.file && before.line === top.line && was.pause.step === s.pause.step) return;
    const stop: StopSeen = { file: top.file, line: top.line, step: s.pause.step, entity: s.pause.entity };
    const seen = useStopsSeen
      .getState()
      .seen.filter((k) => !(k.file === stop.file && k.line === stop.line && k.step === stop.step));
    useStopsSeen.setState({ seen: [...seen, stop].slice(-KEPT) });
  });
}
