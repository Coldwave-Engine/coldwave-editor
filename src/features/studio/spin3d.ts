/**
 * Turning the picked thing of a 3D game by hand, about one of the world's axes: a pull round one
 * of its three rings over the picture, or a step with the arrow keys about the ring in hand. As
 * a pull at an arrow is (`move3d`), a turn is one gesture: it begins from the turn the engine
 * has, each turn the hand asks for is written to the running game as an angle typed in the
 * Inspector is (the engine's four numbers, together), and it ends kept (one step to undo, the
 * numbers that changed together) or dropped (the turn it had). A thing under another is turned
 * about the world's axis all the same: its own turn is the one that comes to that under its parent.
 */
import type { Axis } from "./axis3d";
import { spunLocal, type Frame } from "./frames3d";
import { handleAxes, movable, parentNow, useAxes } from "./move3d";
import type { Quat, Vec3 } from "./project3d";
import { useStudio } from "./store";
import { kept } from "./turn3d";
import { noteTurn, turnNow, writeTurn } from "./turnEdit";

/** A step of the arrow keys about an axis, in degrees; with Shift, `FAR` of them. */
export const DEGREE = 1;
export const FAR = 15;

interface Spin {
  entity: string;
  /** The way of the world it is turned about. */
  about: Vec3;
  /** The thing's own turn, and its parent in the world, as the pull began. */
  start: Quat;
  parent: Frame | null;
  wanted: Quat | null;
  /** The last turn the engine took, whole. */
  taken: Quat;
  written: boolean;
  writing: Promise<unknown>;
}

let spin: Spin | null = null;

/** The thing's own turn after `degrees` about a world axis from `start`, as the engine keeps numbers. */
function spun(parent: Frame | null, start: Quat, about: Vec3, degrees: number): Quat {
  if (degrees === 0) return start;
  const [x, y, z, w] = spunLocal(parent, start, about, degrees);
  return [kept(x), kept(y), kept(z), kept(w)];
}

async function pump(s: Spin) {
  while (s.wanted !== null) {
    const to = s.wanted;
    s.wanted = null;
    if (useStudio.getState().selection !== s.entity) return;
    s.written = true;
    // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
    if (await writeTurn(s.entity, s.taken, to)) s.taken = to;
  }
}

/** Begins a pull round a ring of the picked thing. False when it cannot be turned that way now. */
export function beginSpin(axis: Axis): boolean {
  if (spin || !movable()) return false;
  const start = turnNow();
  const parent = parentNow();
  const entity = useStudio.getState().selection;
  if (!start || parent === undefined || !entity) return false;
  spin = {
    entity,
    about: handleAxes()[axis],
    start,
    parent,
    wanted: null,
    taken: start,
    written: false,
    writing: Promise.resolve(),
  };
  useAxes.setState({ pulling: axis });
  return true;
}

/** The pull has gone `degrees` about its axis from where it began. */
export function spinTo(degrees: number): void {
  const s = spin;
  if (!s || !Number.isFinite(degrees)) return;
  const idle = s.wanted === null;
  s.wanted = spun(s.parent, s.start, s.about, degrees);
  if (idle) s.writing = s.writing.then(() => pump(s));
}

/** Ends the pull: kept, the new turn is one step to undo; dropped, the thing is turned back. */
export async function endSpin(keep: boolean): Promise<void> {
  const s = spin;
  if (!s) return;
  spin = null;
  await s.writing;
  await pump(s);
  const here = useStudio.getState().selection === s.entity;
  if (!keep && s.written && here) await writeTurn(s.entity, s.taken, s.start);
  useAxes.setState({ pulling: null });
  if (keep && here && s.taken !== s.start) noteTurn(s.start, s.taken);
}

/**
 * Turns the picked thing about the ring in hand (the one under the pointer, else the one picked
 * by its letter) by `steps` degrees, ten steps being fifteen degrees as Shift asks; kept like an
 * angle typed in the Inspector. Nothing with no ring in hand.
 */
export async function nudgeSpin(steps: number): Promise<void> {
  const { hover, picked } = useAxes.getState();
  const axis = hover ?? picked;
  const entity = useStudio.getState().selection;
  if (!axis || spin || !entity || !movable()) return;
  const start = turnNow();
  const parent = parentNow();
  if (!start || parent === undefined) return;
  const degrees = Math.abs(steps) >= 10 ? Math.sign(steps) * FAR : steps * DEGREE;
  const next = spun(parent, start, handleAxes()[axis], degrees);
  if (await writeTurn(entity, start, next)) noteTurn(start, next);
}
