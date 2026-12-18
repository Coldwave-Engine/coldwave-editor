/**
 * Loop: the run kept is played again from its start each time it ends. Loop is the editor's own
 * setting, on unless the person turns it off, as every frame draws it. The engine is told only
 * when it can be true: once a run is kept past the moment on screen (gone back to), and again
 * whenever that becomes so; turned off, it is told at once. The door wraps it (`engine_set_loop`).
 * What ends the engine's loop (a key pressed in a lap: the run is new from that step, "with your
 * keys"; a change by hand; a breakpoint set) ends the run kept, not the setting.
 */
import { create } from "zustand";
import { call, commands, type EngineFrame } from "@/platform/ipc";
import { breakingNow } from "./breakpoints";
import { useKept } from "./kept";

interface LoopState {
  /** The setting: Loop on or off, as its button shows it. */
  on: boolean;
  /** The engine was told and loops along the run kept now. */
  engaged: boolean;
  /** The step a key pressed in a lap made a new run from; shown in the dock until the next going back. */
  keysFrom: number | null;
}

export const useLoop = create<LoopState>(() => ({ on: true, engaged: false, keysFrom: null }));

/** A run is kept past the moment on screen: Loop can play it again from its start. */
function keptPast(): boolean {
  const { step, to } = useKept.getState();
  return step !== null && to !== null && to > step;
}

/** Tells the engine Loop is on, when the setting is on and it can be true; not while a breakpoint is set. */
export async function engageLoop(breaking = breakingNow()): Promise<void> {
  const { on, engaged } = useLoop.getState();
  if (!on || engaged || breaking || !keptPast()) return;
  useLoop.setState({ engaged: true });
  await call(commands.engineSetLoop(true)).catch(() => useLoop.setState({ engaged: false }));
}

/** Loop on or off. Not on while a breakpoint is set (`breaking`): the game then plays live, to stop there. */
export async function toggleLoop(breaking: boolean): Promise<void> {
  const on = !useLoop.getState().on;
  if (on && breaking) return;
  useLoop.setState({ on, keysFrom: null });
  if (on) return engageLoop(breaking);
  // Off is told at once.
  useLoop.setState({ engaged: false });
  await call(commands.engineSetLoop(false));
}

/** A key went to the game at `step`. Played along a run kept past it (in a lap of Loop or not),
 *  the run ends there and is new from that step, "with your keys"; the engine's loop is over. */
export function keysSent(step: number): void {
  const { to } = useKept.getState();
  const along = to !== null && to > step;
  if (!useLoop.getState().engaged && !along) return;
  useLoop.setState({ engaged: false, keysFrom: step });
}

/** The inputs about to go to the game at `step`, given back as they are: any at all is a key. */
export function keysAt<T>(inputs: T[], step: number): T[] {
  if (inputs.length > 0) keysSent(step);
  return inputs;
}

/** A picture of the game: with no run kept past it while the engine loops, the run was ended (a
 *  change by hand, a breakpoint set) and the engine's loop with it. With one kept past it and the
 *  setting on, the engine is told. */
export function loopSaw(frame: Pick<EngineFrame, "step" | "keptTo">): void {
  const { engaged, on } = useLoop.getState();
  if (engaged && frame.keptTo == null && frame.step > 0) useLoop.setState({ engaged: false });
  else if (on && !engaged && frame.keptTo != null && frame.keptTo > frame.step) void engageLoop();
}

/** A going back to before the key's step (`step`; none: another game): the run on screen is
 *  the run kept again, and the "with your keys" lines have had their moment. */
export function forgetKeysLine(step?: number): void {
  const { keysFrom } = useLoop.getState();
  if (keysFrom !== null && (step === undefined || step < keysFrom)) useLoop.setState({ keysFrom: null });
}

/** Test helper: the setting as a game opens with it. */
export function resetLoop() {
  useLoop.setState({ on: true, engaged: false, keysFrom: null });
}
