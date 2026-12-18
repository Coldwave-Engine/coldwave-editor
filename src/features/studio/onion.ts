/**
 * The onion skin of the Animation layout (make frame 4): the frame before the one a thing's clip
 * shows, drawn faintly behind the thing in the game's picture where the thing stood when that
 * frame was up. Which frame is before is the clip's (its count and whether it loops, from the
 * project file); when it was up and where the thing stood then are the engine's (`world.series`
 * of the thing's `Clip.frame` and `Transform` over the steps just played). On by default at 40
 * in a hundred, as the frame's inspector row says; the person turns it off or changes how faint.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { STEPS_PER_SECOND } from "./time";

/** The frame before `frame` (from 0) in a clip of `count` frames; null: there is none (the first frame of a clip that does not loop). */
export function frameBefore(frame: number, count: number, loop: boolean): number | null {
  if (count < 2 || frame < 0 || frame >= count) return null;
  if (frame > 0) return frame - 1;
  return loop ? count - 1 : null;
}

/**
 * The last step before `now` at which the clip showed `before`, as `Clip.frame` stood step by
 * step; null when it did not show it in those steps (the clip changed, or the game had just begun).
 */
export function stepShowing(
  values: readonly { step: number; value: unknown }[],
  before: number,
  now: number,
): number | null {
  let found: number | null = null;
  for (const { step, value } of values) if (step < now && Number(value) === before) found = step;
  return found;
}

/** How many steps of the game one frame of a clip at `fps` lasts, at least 1. */
export const stepsAFrame = (fps: number) => Math.max(1, Math.ceil(STEPS_PER_SECOND / Math.max(0.001, fps)));

interface OnionState {
  on: boolean;
  /** How strongly the frame before is drawn, in a hundred. */
  share: number;
  /** Where the thing stood when the frame before was up, as world units from where it stands now; null: not known. */
  back: { entity: string; step: number; dx: number; dy: number; at: number } | null;
}

export const useOnion = create<OnionState>(() => ({ on: true, share: 40, back: null }));

export function setOnion(on: boolean): void {
  useOnion.setState({ on });
}

/** How faint, from 5 to 100 in a hundred. */
export function setOnionShare(share: number): void {
  if (Number.isFinite(share)) useOnion.setState({ share: Math.max(5, Math.min(100, Math.round(share))) });
}

let asked = 0;

type Series = { values?: { step: number; value: unknown }[] | null };
const series = async (entity: string, component: string, field: string, from: number, to: number) =>
  (
    JSON.parse(
      await call(commands.engineRead("world.series", JSON.stringify({ entity, component, field, from, to }))),
    ) as Series
  ).values ?? [];

/**
 * Asks the engine when `entity`'s clip last showed the frame `before` in the steps just played,
 * and where the thing stood then. Kept as `back`; null when the engine cannot say.
 */
export async function readBack(entity: string, before: number, fps: number, now: number): Promise<void> {
  const mine = ++asked;
  const from = Math.max(0, now - 2 * stepsAFrame(fps) - 1);
  try {
    const frames = await series(entity, "Clip", "frame", from, now);
    const at = stepShowing(frames, before, now);
    if (at === null) {
      if (mine === asked) useOnion.setState({ back: null });
      return;
    }
    const [xs, ys] = await Promise.all([
      series(entity, "Transform", "x", at, now),
      series(entity, "Transform", "y", at, now),
    ]);
    const value = (of: { step: number; value: unknown }[], step: number) =>
      Number(of.find((v) => v.step === step)?.value);
    const dx = value(xs, at) - value(xs, now);
    const dy = value(ys, at) - value(ys, now);
    if (mine !== asked) return;
    useOnion.setState({
      back: Number.isFinite(dx) && Number.isFinite(dy) ? { entity, step: now, dx, dy, at } : null,
    });
  } catch {
    if (mine === asked) useOnion.setState({ back: null });
  }
}

export function forgetBack(): void {
  asked++;
  useOnion.setState({ back: null });
}
