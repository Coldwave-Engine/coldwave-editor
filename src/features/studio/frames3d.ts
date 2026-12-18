/**
 * Where a thing under another is in a 3D world. A child's `Transform` is counted from its
 * parent's: the engine puts it at the parent's place plus the parent's turn of the child's own
 * place scaled by the parent's scale, turns it by the parent's turn and then its own, and
 * scales it by the parent's scale times its own, each of the three by itself. So a parent
 * scaled unevenly and turned does not shear what is under it, as the engine does not (r185:
 * `world.entities` says where each child is, and these are its numbers). A pull along one of
 * the world's axes, and a turn about one, are turned back through the parent into the child's
 * own numbers, which are what the engine keeps. Pure.
 */
import type { EngineComponentValues } from "@/platform/ipc";
import { add, pointOf, rotate, turnOf, unrotate, type Quat, type Vec3 } from "./project3d";

/** A place, a turn and a scale: a thing's own, or what they come to in the world. */
export interface Frame {
  at: Vec3;
  turn: Quat;
  scale: Vec3;
}

/** A thing's own frame, from its `Transform` as the engine lists it; null for a thing with none of a 3D game's. */
export function frameOf(values: readonly EngineComponentValues[]): Frame | null {
  const fields = values.find((c) => c.component === "Transform")?.fields;
  const n = (name: string) => {
    const value = fields?.find((f) => f.name === name)?.value;
    return value?.kind === "number" || value?.kind === "int" ? value.value : null;
  };
  const at = pointOf(n("x"), n("y"), n("z"));
  const turn = turnOf(n("qx"), n("qy"), n("qz"), n("qw"));
  const scale = pointOf(n("sx"), n("sy"), n("sz"));
  return at && turn && scale ? { at, turn, scale } : null;
}

/** Two turns as one: `b` first, then `a`. */
export function multiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

const opposite = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];

const unit = (q: Quat): Quat => {
  const long = Math.hypot(...q) || 1;
  return [q[0] / long, q[1] / long, q[2] / long, q[3] / long];
};

/** A child's frame in the world, under a parent whose frame in the world is `parent`. */
export function compose(parent: Frame, child: Frame): Frame {
  const scaled: Vec3 = [child.at[0] * parent.scale[0], child.at[1] * parent.scale[1], child.at[2] * parent.scale[2]];
  return {
    at: add(parent.at, rotate(unit(parent.turn), scaled)),
    turn: multiply(unit(parent.turn), child.turn),
    scale: [child.scale[0] * parent.scale[0], child.scale[1] * parent.scale[1], child.scale[2] * parent.scale[2]],
  };
}

/**
 * A thing's own place after it is moved `by` in the world (`at`: its own place before). Under
 * no parent that is the place plus the move; under one, the move turned back by the parent's
 * turn and counted in the parent's scale. A parent with no size along an axis cannot be moved
 * along: that number stays.
 */
export function pulledLocal(parent: Frame | null, at: Vec3, by: Vec3): Vec3 {
  if (!parent) return add(at, by);
  const back = unrotate(unit(parent.turn), by);
  const along = (i: 0 | 1 | 2) => (parent.scale[i] !== 0 ? at[i] + back[i] / parent.scale[i] : at[i]);
  return [along(0), along(1), along(2)];
}

/** The turn about an axis of length 1 by `degrees`, the way a right hand's fingers curl round its thumb. */
export function turnAbout(axis: Vec3, degrees: number): Quat {
  const half = (degrees * Math.PI) / 360;
  const s = Math.sin(half);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}

/**
 * A thing's own turn after it is turned about an axis of the world by `degrees` (`turn`: its
 * own before). Under a parent, the turn in the world is the parent's and then its own: the new
 * own turn is the one that makes that the old one turned about the axis.
 */
export function spunLocal(parent: Frame | null, turn: Quat, axis: Vec3, degrees: number): Quat {
  const about = turnAbout(axis, degrees);
  if (!parent) return unit(multiply(about, turn));
  const up = unit(parent.turn);
  return unit(multiply(opposite(up), multiply(about, multiply(up, turn))));
}

/** A thing's own three axes in the world, each of length 1, by its turn there: what it is sized along. */
export function axesOf(turn: Quat): Record<"x" | "y" | "z", Vec3> {
  const q = unit(turn);
  return { x: rotate(q, [1, 0, 0]), y: rotate(q, [0, 1, 0]), z: rotate(q, [0, 0, 1]) };
}
