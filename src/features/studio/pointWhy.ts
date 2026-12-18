/**
 * Why? from a point of the watched value's lane (time frame 2). The lane is the recorded run
 * (`world.series`), and the card speaks of that run only, at the point's step: the engine says
 * who wrote a value only where the game stands (`blame.value`), so a point pressed puts the
 * game at that step of the recorded run (not of what was played here, which may differ), and
 * the value there and one step before are the series' own, as the lane draws them. The answer
 * hangs on the lane beside the point (LaneWhy.tsx), not in the Inspector, and goes when the
 * game moves on, the watch stops or another game opens.
 */
import { create } from "zustand";
import { call, commands, type EngineBlameValue } from "@/platform/ipc";
import { errorText } from "./model";
import { seekRecorded } from "./scrub";
import { useStudio } from "./store";
import { writeTweaks } from "./tweaks";
import { useWatch } from "./watch";
import { standing } from "./whyModel";

/** Where on the lane the point is, in the lane's own pixels, and its step. */
export interface LanePoint {
  step: number;
  x: number;
  y: number;
}

interface LaneWhyState {
  at: LanePoint | null;
  busy: boolean;
  value: EngineBlameValue | null;
  /** The value at the point's step, as the recorded run has it (the lane's point); undefined until read. */
  here: unknown;
  /** The value one step before, as the recorded run has it; undefined until read or at step 0. */
  before: unknown;
  problem: string | null;
}

const idle: LaneWhyState = { at: null, busy: false, value: null, here: undefined, before: undefined, problem: null };

export const useLaneWhy = create<LaneWhyState>(() => idle);
const set = useLaneWhy.setState;

let asked = 0;
const HISTORY = 8;

/** The values after `from` to `to` in the recorded run, as the lane reads them, by step. */
async function recorded(entity: string, component: string, field: string, from: number, to: number) {
  const params = JSON.stringify({ entity, component, field, from, to });
  const said = JSON.parse(await call(commands.engineRead("world.series", params))) as {
    values?: { step: number; value: unknown }[] | null;
  };
  return (step: number) => said.values?.find((v) => v.step === step)?.value ?? null;
}

/** Puts the game at a point of the lane and asks there why the watched value is what it is. */
export async function whyAtPoint(point: LanePoint): Promise<void> {
  const watched = useWatch.getState().watched;
  if (!watched) return;
  const mine = ++asked;
  set({ ...idle, at: point, busy: true });
  try {
    // A value set by hand a moment ago goes to its file first: a replay reads it there.
    await writeTweaks();
    await call(commands.engineBlame(true));
    // The recorded run, played again from its start to the point with who writes what kept.
    await seekRecorded(point.step);
    if (mine !== asked) return;
    const { component, field } = watched;
    const entity =
      useStudio.getState().entities.find((e) => e.name === watched.entity || e.id === watched.entity)?.id ??
      watched.entity;
    const read = () => call(commands.engineBlameValue(entity, component, field, HISTORY));
    const value = await read();
    const run = await recorded(watched.entity, component, field, Math.max(0, point.step - 1), point.step);
    if (mine !== asked) return;
    set({
      busy: false,
      value: standing(value),
      here: run(point.step),
      before: point.step > 0 ? run(point.step - 1) : undefined,
    });
  } catch (e) {
    if (mine === asked) set({ busy: false, problem: errorText(e) });
  }
}

export function closeLaneWhy(): void {
  asked++;
  if (useLaneWhy.getState().at) set(idle);
}

/** The answer is of its step and its value: it goes when the game moves on, or the watch stops or changes. */
export function installLaneWhy(): () => void {
  const offGame = useStudio.subscribe((s, was) => {
    const { at, busy } = useLaneWhy.getState();
    if (!at || busy) return;
    if (s.project !== was.project || s.phase !== "ready" || s.playing || s.step !== at.step) closeLaneWhy();
  });
  const offWatch = useWatch.subscribe((s, was) => {
    if (s.watched !== was.watched) closeLaneWhy();
  });
  return () => {
    offGame();
    offWatch();
    closeLaneWhy();
  };
}
