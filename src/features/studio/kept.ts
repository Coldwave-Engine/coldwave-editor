/**
 * The run kept past the moment on screen, as each picture of the door says it (gone back to,
 * or played along again): how far it goes. And a script saved while the game stands back in
 * it: from that step the run is a new one (the same keys, the scripts as they are now), as
 * the published frame says it ("From step 1,800: a new run, with your change"); how far the
 * new run has come, and whether the game was tested since.
 */
import { create } from "zustand";
import type { EngineFrame } from "@/platform/ipc";

/** The end of the run kept past `step`, as the picture of `step` said it; none when nothing is kept. */
export const useKept = create<{ step: number | null; to: number | null; keyframes: number[] | null }>(() => ({
  step: null,
  to: null,
  keyframes: null,
}));

/**
 * A picture that says how the kept run stands (one gone back to, or played along it: it
 * carries the kept moments) notes its end, or that none is kept. Any other picture (a plain
 * capture) says nothing of it and changes nothing.
 */
export function noteKept(frame: Pick<EngineFrame, "step" | "keptTo"> & { keyframes?: number[] | null }) {
  const kept = frame.keyframes;
  if (!kept) return;
  // Every picture of a playing game says the moments kept, nearly always the same ones: the
  // list the timeline draws is the one it had, so only a change of them draws it again.
  const was = useKept.getState();
  const same = was.keyframes?.length === kept.length && was.keyframes.every((k, i) => k === kept[i]);
  const keyframes = same ? was.keyframes : kept;
  const to = frame.keptTo ?? null;
  // The step matters only beside a kept run's end (every reader asks `to` first): with none,
  // a playing game's every picture changes nothing here.
  const step = to === null ? null : frame.step;
  if (was.step === step && was.to === to && same) return;
  useKept.setState({ step, to, keyframes });
}

export interface NewRun {
  /** The step the script was saved at, and the script. */
  from: number;
  script: string;
  /** The furthest step the new run has been played to. */
  furthest: number;
  /** The game was tested since the save. */
  tested: boolean;
  /** The test passed, as it last said before the save. */
  passedBefore: boolean;
}

export const useNewRun = create<{ run: NewRun | null }>(() => ({ run: null }));

/** A script saved at `step`: a new run from there when the game stood back in a kept run. */
export function savedAt(step: number, script: string, keptTo: number | null, passedBefore = false) {
  if (keptTo !== null && keptTo > step) {
    useNewRun.setState({ run: { from: step, script, furthest: step, tested: false, passedBefore } });
  }
}

/** The game reached `step`: the new run reaches it too when it is past where it had come. */
export function reached(step: number) {
  const { run } = useNewRun.getState();
  if (run && step > run.furthest) useNewRun.setState({ run: { ...run, furthest: step } });
}

export function tested() {
  const { run } = useNewRun.getState();
  if (run && !run.tested) useNewRun.setState({ run: { ...run, tested: true } });
}

/** The game started again, or new input was played: the run is the game's own again. */
export function forgetNewRun() {
  if (useNewRun.getState().run) useNewRun.setState({ run: null });
}

/** What the dock says of the moment on screen in a new run: from where it is new, or before it. */
export function newRunSaid(run: NewRun, at: number): { kind: "new"; from: number } | { kind: "before"; at: number } {
  return at >= run.from ? { kind: "new", from: run.from } : { kind: "before", at };
}
