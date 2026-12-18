/**
 * The lanes past a moment gone back to. The engine keeps no events or step costs past a
 * moment it is put back at, but while the run kept past it is the same run (no script saved
 * since, no key pressed), what the engine answered for those steps is still that run's, bit for
 * bit: the Events and Step cost lanes keep drawing it to the run's end. The moment the run
 * changes (a key makes a new one, a script saved makes a new one, the run kept is gone with a
 * new seed or another game) it is let go, before the next picture is drawn.
 */
import { create } from "zustand";
import { useGameEvents, type GameEvent } from "./gameEvents";
import { useKept, useNewRun } from "./kept";
import { useLoop } from "./loop";
import { useStepCost, type StepCost } from "./stepCost";

export interface Ahead {
  /** The run kept's end. */
  to: number;
  events: GameEvent[];
  costs: StepCost[];
}

export const useAhead = create<{ ahead: Ahead | null }>(() => ({ ahead: null }));

/** Those of `now` past `step`, with those kept of an earlier going back that `now` no longer holds. */
function past<T extends { step: number }>(now: readonly T[], kept: readonly T[], step: number, to: number): T[] {
  const held = now.filter((item) => item.step > step && item.step <= to);
  const last = held.reduce((most, item) => Math.max(most, item.step), step);
  return [...held, ...kept.filter((item) => item.step > last && item.step <= to)];
}

/** Gone back to `step`, with the run kept to `to` (none: no run kept) and `changed` when a
 *  script was loaded again since it was played: what the lanes hold past the step is kept. */
export function keepAhead(step: number, to: number | null, changed: boolean): void {
  if (to === null || to <= step || changed) return dropAhead();
  const was = useAhead.getState().ahead;
  useAhead.setState({
    ahead: {
      to,
      events: past(useGameEvents.getState().events, was?.events ?? [], step, to),
      costs: past(useStepCost.getState().steps, was?.costs ?? [], step, to),
    },
  });
}

export function dropAhead(): void {
  if (useAhead.getState().ahead) useAhead.setState({ ahead: null });
}

/** Lets what is kept go the moment the run changes: a key's new run, a save's new run, or no
 *  run kept any more (the pictures say so). */
export function installAhead(): () => void {
  const offs = [
    useLoop.subscribe((s, was) => s.keysFrom !== null && s.keysFrom !== was.keysFrom && dropAhead()),
    useNewRun.subscribe((s, was) => s.run !== null && s.run !== was.run && dropAhead()),
    useKept.subscribe((s) => s.to === null && dropAhead()),
  ];
  return () => {
    for (const off of offs) off();
    dropAhead();
  };
}
