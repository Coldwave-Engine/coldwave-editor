/**
 * Sizing the picked thing of a 3D game by hand: a pull at one of its three handles scales it
 * along that axis of its own (the `Transform`'s scale there), a pull at the middle scales all
 * three by the same share, and the arrow keys step the scale along the handle in hand. As a
 * pull at an arrow is (`move3d`), it is one gesture: each scale the hand asks for is written to
 * the running game as a Scale typed in the Inspector is, and it ends kept (one step to undo,
 * the numbers that changed together) or dropped (the scale it had). A thing under another is
 * sized by its own numbers all the same. What its collider then is, is the engine's to say.
 */
import type { Axis } from "./axis3d";
import { movable, ownFrame, useAxes, writeThree, noteThree } from "./move3d";
import type { Vec3 } from "./project3d";
import { useStudio } from "./store";

/** A step of the arrow keys along a handle, in the scale's own units; ten of them with Shift. */
export const STEP = 0.1;
/** No scale goes below this: a thing is not sized to nothing, nor inside out. */
export const SMALLEST = 0.01;

const FIELDS = ["sx", "sy", "sz"] as const;
const AT: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

interface Sizing {
  entity: string;
  axis: Axis | "all";
  start: Vec3;
  wanted: Vec3 | null;
  /** The last scale the engine took, whole. */
  taken: Vec3;
  written: boolean;
  writing: Promise<unknown>;
}

let sizing: Sizing | null = null;

const kept = (n: number) => Math.max(SMALLEST, +n.toFixed(4));

/** The scale when the axis pulled at (or all three) is `factor` times what it was at `start`. */
function sized(start: Vec3, axis: Axis | "all", factor: number): Vec3 {
  return [0, 1, 2].map((i) =>
    axis === "all" || AT[axis] === i ? kept(start[i]! * factor) : start[i]!,
  ) as unknown as Vec3;
}

async function pump(s: Sizing) {
  while (s.wanted !== null) {
    const to = s.wanted;
    s.wanted = null;
    if (useStudio.getState().selection !== s.entity) return;
    s.written = true;
    // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
    s.taken = await writeThree(s.entity, FIELDS, s.taken, to);
  }
}

/** Begins a pull at a handle of the picked thing, or at its middle. False when it cannot be sized so now. */
export function beginSize(axis: Axis | "all"): boolean {
  if (sizing || useAxes.getState().pulling || !movable()) return false;
  const start = ownFrame()?.scale;
  const entity = useStudio.getState().selection;
  if (!start || !entity) return false;
  sizing = { entity, axis, start, wanted: null, taken: start, written: false, writing: Promise.resolve() };
  useAxes.setState({ pulling: axis });
  return true;
}

/** The pull has come to `factor` times the scale it began from. */
export function sizeTo(factor: number): void {
  const s = sizing;
  if (!s || !Number.isFinite(factor)) return;
  const idle = s.wanted === null;
  s.wanted = sized(s.start, s.axis, factor);
  if (idle) s.writing = s.writing.then(() => pump(s));
}

/** Ends the pull: kept, the new scale is one step to undo; dropped, the thing has the scale it had. */
export async function endSize(keep: boolean): Promise<void> {
  const s = sizing;
  if (!s) return;
  sizing = null;
  await s.writing;
  await pump(s);
  const here = useStudio.getState().selection === s.entity;
  if (!keep && s.written && here) await writeThree(s.entity, FIELDS, s.taken, s.start);
  useAxes.setState({ pulling: null });
  if (keep && here) noteThree(FIELDS, s.start, s.taken, "size");
}

/**
 * Steps the picked thing's scale along the handle in hand (the one under the pointer, else the
 * one picked by its letter) by `steps` of `STEP`; kept like a Scale typed in the Inspector.
 * Nothing with no handle in hand.
 */
export async function nudgeSize(steps: number): Promise<void> {
  const { hover, picked } = useAxes.getState();
  const axis = hover ?? picked;
  const entity = useStudio.getState().selection;
  if (!axis || sizing || !entity || !movable()) return;
  const start = ownFrame()?.scale;
  if (!start) return;
  const to = [0, 1, 2].map((i) => (AT[axis] === i ? kept(start[i]! + steps * STEP) : start[i]!)) as unknown as Vec3;
  const took = await writeThree(entity, FIELDS, start, to);
  noteThree(FIELDS, start, took, "size");
}
