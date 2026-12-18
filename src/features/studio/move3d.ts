/**
 * Moving the picked thing of a 3D game by hand, along one of the world's axes: a pull at one of
 * its three arrows over the picture, or a step with the arrow keys along the arrow in hand. A
 * pull is one gesture: it begins from the place the engine has, each place the hand asks for is
 * written to the running game as a Position typed in the Inspector is, and it ends kept (written
 * where the thing is written, one step to undo) or dropped (back where it was). Where the thing
 * then is, is what the engine answers, never what the hand asked: a body the engine moves stays
 * where it is put only as long as the engine leaves it there.
 *
 * A thing under another has its own numbers counted from its parent's: its arrows stand at its
 * place in the world, worked out through its parents (`frames3d`), and a pull along the world's
 * axis is written as the own numbers that put it there, up to all three of them, undone together.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { UNIT, type Axis } from "./axis3d";
import { axesOf, compose, frameOf, pulledLocal, type Frame } from "./frames3d";
import { errorText } from "./model";
import type { Vec3 } from "./project3d";
import { is3D } from "./space";
import { setFields, useStudio } from "./store";
import { noteTweak } from "./tweaks";

/** A plane a thing is moved across: the two axes that span it. */
export type Plane = "xy" | "xz" | "yz";
/**
 * What of a thing's handles is pulled at: an arrow, a ring or a size handle by its axis, a
 * plane's square, "view" for the middle ring (across the screen), "all" for the middle a thing
 * is sized by.
 */
export type Handle = Axis | Plane | "view" | "all";

interface AxesState {
  /** The arrow, or the ring, under the pointer. */
  hover: Axis | null;
  /** The one picked by its letter (X, Y, Z): the arrow keys step along it, or about it. */
  picked: Axis | null;
  /** The one being pulled at; "all" for the middle a thing is sized by, all three together. */
  pulling: Handle | null;
  /**
   * The picked thing's parent in the world, when it is under one: `of` is the thing it was read
   * for. Null `frame` for a thing under none, and for one whose parents' places are not known.
   */
  parent: { of: string; frame: Frame | null; under: boolean } | null;
  /** The arrows and the rings run along the picked thing's own axes, not the world's. */
  own: boolean;
  /** Where in the world the thing stood as the pull at its arrows began; null with none under way. */
  from: Vec3 | null;
}

export const useAxes = create<AxesState>(() => ({
  hover: null,
  picked: null,
  pulling: null,
  parent: null,
  own: false,
  from: null,
}));

/** A step of the arrow keys along an axis, in the world's units; ten of them with Shift. */
export const STEP = 0.1;
/** Parents are followed no deeper than this: a ring of them would never end. */
const DEEPEST = 32;

const FIELDS: readonly Axis[] = ["x", "y", "z"];

/** The picked thing's own frame, as the engine has its `Transform`. */
export const ownFrame = (): Frame | null => frameOf(useStudio.getState().values);

/**
 * Reads where the picked thing's parent is in the world: each thing above it by its own
 * `Transform`, from the top down. Kept in `useAxes` for the thing it was read for.
 */
export async function readParent(): Promise<void> {
  const { selection, entities, components } = useStudio.getState();
  if (!selection || !is3D(components)) {
    if (useAxes.getState().parent) useAxes.setState({ parent: null });
    return;
  }
  const named = (name: string | null | undefined) => (name ? entities.find((e) => e.name === name) : undefined);
  const chain: string[] = [];
  let above = entities.find((e) => e.id === selection)?.parent ?? null;
  const under = above !== null && above !== "";
  let known = true;
  while (above) {
    const thing = named(above);
    if (!thing || chain.includes(thing.id) || chain.length >= DEEPEST) {
      known = false;
      break;
    }
    chain.push(thing.id);
    above = thing.parent ?? null;
  }
  let frame: Frame | null = null;
  if (known) {
    const frames = await Promise.all(
      chain.map((id) =>
        call(commands.engineEntity(id)).then(
          (values) => frameOf(values),
          () => null,
        ),
      ),
    );
    // From the one under no other down to the picked thing's own parent.
    for (const own of frames.reverse()) {
      if (!own) {
        frame = null;
        known = false;
        break;
      }
      frame = frame ? compose(frame, own) : own;
    }
  }
  if (useStudio.getState().selection !== selection) return;
  useAxes.setState({ parent: { of: selection, frame: known ? frame : null, under } });
}

/** The picked thing's parent in the world; null under none. `undefined` while it is not known. */
export function parentNow(): Frame | null | undefined {
  const { selection, entities } = useStudio.getState();
  const said = useAxes.getState().parent;
  const above = entities.find((e) => e.id === selection)?.parent;
  if (!above) return null;
  if (!said || said.of !== selection || !said.frame) return undefined;
  return said.frame;
}

/** The picked thing's frame in the world; null for a thing with none, or under parents not known. */
export function worldFrame(): Frame | null {
  const own = ownFrame();
  const parent = parentNow();
  if (!own || parent === undefined) return null;
  return parent ? compose(parent, own) : own;
}

/** The picked thing's place in the world as the engine has it; null for a thing with none. */
export function placeNow(): Vec3 | null {
  return worldFrame()?.at ?? null;
}

/**
 * Why the picked thing has no arrows though the game is 3D: it is under another thing whose
 * place in the world is not known (a parent that is gone, or with no place of its own), so
 * where its own numbers put it cannot be said. Null when it has them, and with nothing to say.
 */
export function whyNoArrows(): "parent" | null {
  const { selection, components } = useStudio.getState();
  if (!selection || !is3D(components) || !ownFrame()) return null;
  return parentNow() === undefined ? "parent" : null;
}

/** Whether the picked thing can be moved or turned by hand in the picture now. */
export function movable(): boolean {
  const { selection, also, components, playing, phase } = useStudio.getState();
  if (!selection || also.length || playing || phase !== "ready" || !is3D(components)) return false;
  return worldFrame() !== null;
}

interface Pull {
  entity: string;
  /** The way of the world it is pulled along; null for a pull across a plane or the screen. */
  dir: Vec3 | null;
  /** The thing's own place, and its parent in the world, as the pull began. */
  start: Vec3;
  parent: Frame | null;
  /** The last place asked for, written when the write before it is done. */
  wanted: Vec3 | null;
  /** The last place the engine took, whole. */
  taken: Vec3;
  written: boolean;
  writing: Promise<unknown>;
}

let pull: Pull | null = null;
let gestures = 0;

const rounded = (n: number) => +n.toFixed(4);

const writePlace = (entity: string, from: Vec3, to: Vec3) => writeThree(entity, FIELDS, from, to);

/**
 * Writes three numbers of the picked thing's `Transform` (its place, or its scale): the ones
 * that differ from `from` only, one after the other, and reads the game again. What the engine
 * refuses stays said beside that number; what the three then are is `from` with what it took.
 */
export async function writeThree(entity: string, fields: readonly string[], from: Vec3, to: Vec3): Promise<Vec3> {
  const took: [number, number, number] = [...from];
  let refused: { field: string; message: string } | null = null;
  for (const [i, field] of fields.entries()) {
    if (to[i] === from[i]) continue;
    try {
      // oxlint-disable-next-line no-await-in-loop -- the engine takes these writes one at a time, in order, and the first refusal stops the rest
      await call(commands.engineSet(entity, "Transform", field, { kind: "number", value: to[i]! }));
      took[i] = to[i]!;
    } catch (e) {
      refused = { field: `Transform.${field}`, message: errorText(e) };
      break;
    }
  }
  if (useStudio.getState().selection !== entity) return took;
  await setFields([]);
  const was = useStudio.getState().refused;
  if (refused) useStudio.setState({ refused });
  else if (was && fields.some((f) => was.field === `Transform.${f}`)) useStudio.setState({ refused: null });
  return took;
}

async function pump(p: Pull) {
  while (p.wanted !== null) {
    const to = p.wanted;
    p.wanted = null;
    if (useStudio.getState().selection !== p.entity) return;
    p.written = true;
    // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
    p.taken = await writePlace(p.entity, p.taken, to);
  }
}

/**
 * The three ways the picked thing's arrows and rings run in the world: the world's own axes,
 * or, with the handles its own, the thing's as it is turned there.
 */
export function handleAxes(): Record<Axis, Vec3> {
  const frame = useAxes.getState().own ? worldFrame() : null;
  return frame ? axesOf(frame.turn) : UNIT;
}

/** The thing's own place when it has gone `by` in the world from `start`. */
function pulled(parent: Frame | null, start: Vec3, by: Vec3): Vec3 {
  // Under no parent a number it is not moved along is the very number it was.
  if (!parent) return [0, 1, 2].map((i) => (by[i] ? rounded(start[i]! + by[i]!) : start[i]!)) as unknown as Vec3;
  const [x, y, z] = pulledLocal(parent, start, by);
  return [rounded(x), rounded(y), rounded(z)];
}

const scaled = (dir: Vec3, by: number): Vec3 => [dir[0] * by, dir[1] * by, dir[2] * by];

const notePlace = (from: Vec3, to: Vec3) => noteThree(FIELDS, from, to, "move");

/** One step to undo for three numbers a thing was given by hand: each that changed, together. */
export function noteThree(fields: readonly string[], from: Vec3, to: Vec3, what: string) {
  const changed = fields.map((field, i) => ({ field, from: from[i]!, to: to[i]! })).filter((c) => c.from !== c.to);
  const gesture = changed.length > 1 ? `${what} ${++gestures}` : undefined;
  for (const c of changed)
    noteTweak(
      "Transform",
      c.field,
      { kind: "number", value: c.to },
      { kind: "number", value: c.from },
      undefined,
      gesture,
    );
}

/**
 * Begins a pull at an arrow of the picked thing, at a plane's square or at its middle ring.
 * False when it cannot be moved that way now.
 */
export function beginPull(axis: Axis | Plane | "view"): boolean {
  if (pull || !movable()) return false;
  const start = ownFrame()?.at;
  const parent = parentNow();
  const entity = useStudio.getState().selection;
  if (!start || parent === undefined || !entity) return false;
  const dir = axis === "x" || axis === "y" || axis === "z" ? handleAxes()[axis] : null;
  pull = { entity, dir, start, parent, wanted: null, taken: start, written: false, writing: Promise.resolve() };
  useAxes.setState({ pulling: axis, from: placeNow() });
  return true;
}

/**
 * The pull has gone `by` from where it began: units of the world along its arrow, or, across a
 * plane or the screen, the three numbers of how far in the world.
 */
export function pullTo(by: number | Vec3): void {
  const p = pull;
  if (!p) return;
  // A number is a way along an arrow, three are a place across a plane: each for its own pull.
  if (typeof by === "number" ? !p.dir || !Number.isFinite(by) : p.dir !== null || !by.every(Number.isFinite)) return;
  const idle = p.wanted === null;
  p.wanted = pulled(p.parent, p.start, typeof by === "number" ? scaled(p.dir!, by) : by);
  if (idle) p.writing = p.writing.then(() => pump(p));
}

/** Ends the pull: kept, the new place is one step to undo; dropped, the thing is put back. */
export async function endPull(keep: boolean): Promise<void> {
  const p = pull;
  if (!p) return;
  pull = null;
  await p.writing;
  await pump(p);
  const here = useStudio.getState().selection === p.entity;
  if (!keep && p.written && here) await writePlace(p.entity, p.taken, p.start);
  useAxes.setState({ pulling: null, from: null });
  if (keep && here) notePlace(p.start, p.taken);
}

/**
 * Steps the picked thing along the arrow in hand (the one under the pointer, else the one picked
 * by its letter) by `steps` of `STEP`; kept like a Position typed in the Inspector. Nothing with
 * no arrow in hand.
 */
export async function nudgeAlong(steps: number): Promise<void> {
  const { hover, picked } = useAxes.getState();
  const axis = hover ?? picked;
  const entity = useStudio.getState().selection;
  if (!axis || pull || !entity || !movable()) return;
  const start = ownFrame()?.at;
  const parent = parentNow();
  if (!start || parent === undefined) return;
  const took = await writePlace(entity, start, pulled(parent, start, scaled(handleAxes()[axis], steps * STEP)));
  notePlace(start, took);
}

/** Picks an arrow or a ring by its letter, for the arrow keys; the same letter again lets go. */
export function pickAxis(axis: Axis | null): void {
  if (axis !== null && !movable()) return;
  useAxes.setState((s) => ({ picked: axis !== null && s.picked === axis ? null : axis }));
}

/**
 * With another thing picked, or the game no longer standing ready, nothing is in hand; and the
 * picked thing's parent is read again whenever the game may have moved it.
 */
export function installMove3d(): () => void {
  return useStudio.subscribe((s, was) => {
    const other = s.selection !== was.selection || s.phase !== was.phase || s.project !== was.project;
    if (other) {
      const { hover, picked } = useAxes.getState();
      if (hover || picked) useAxes.setState({ hover: null, picked: null });
    }
    if (other || s.step !== was.step || s.entities !== was.entities || s.components !== was.components)
      void readParent();
  });
}

/** Test helper. */
export function resetMove3d() {
  pull = null;
  useAxes.setState({ hover: null, picked: null, pulling: null, parent: null, own: false, from: null });
}
