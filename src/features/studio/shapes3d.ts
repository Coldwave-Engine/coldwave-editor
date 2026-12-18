/**
 * The shapes a 3D game collides, as lines of its world: what the engine answers of each
 * collider (`physics.read`: where it is, how it is turned and its size along its own three
 * axes, in world units, as the last step left it) drawn as the edges a person knows the shape
 * by. A box is its twelve edges; a sphere three rings, one about each of its axes; a cylinder
 * (upright: along its own y) its two rims and four lines down its side; a capsule (upright
 * too) the two rims where its round ends begin, and its outline seen from the front and from
 * the side. The picture's camera puts them on the picture (`project3d`).
 */
import type { EngineComponentValues } from "@/bindings";
import { add, rotate, type Quat, type Vec3 } from "./project3d";

/** One collider of a 3D game, as the engine answers it. */
export interface Solid {
  entity: string;
  /** "box", "sphere", "capsule" or "cylinder"; any other word is the engine's own, and is not drawn. */
  shape: string;
  /** "dynamic", "kinematic" or "static". */
  body: string;
  /** A zone the engine watches: it collides with nothing. */
  sensor: boolean;
  at: Vec3;
  turn: Quat;
  /** Its whole extent along its own x, y and z: a sphere's is its diameter three times. */
  size: Vec3;
}

const numbers = (said: unknown, count: number): number[] | null =>
  Array.isArray(said) && said.length === count && said.every((n) => typeof n === "number" && Number.isFinite(n))
    ? (said as number[])
    : null;

/**
 * The colliders of a 3D game in `physics.read`'s answer. A 2D game's shape has no depth (two
 * numbers for where it is, an angle for its turn): it is none of these, and is left to the 2D
 * drawing.
 */
export function solidsOf(read: unknown): Solid[] {
  const shapes = (read as { shapes?: unknown } | null)?.shapes;
  if (!Array.isArray(shapes)) return [];
  return shapes.flatMap((said: Record<string, unknown>) => {
    const [at, turn, size] = [numbers(said?.at, 3), numbers(said?.turn, 4), numbers(said?.size, 3)];
    if (!at || !turn || !size || typeof said.entity !== "string") return [];
    return [
      {
        entity: said.entity,
        shape: String(said.shape ?? ""),
        body: String(said.body ?? ""),
        sensor: said.sensor === true,
        at: at as unknown as Vec3,
        turn: turn as unknown as Quat,
        size: size as unknown as Vec3,
      },
    ];
  });
}

/** Points of the world joined in order; `closed` joins the last to the first. */
export interface Line {
  points: Vec3[];
  closed: boolean;
}

/** How many sides a ring is drawn with. */
export const SIDES = 32;

/** A point of the shape's own frame (from its middle, along its own axes) in the world. */
const placed = (solid: Solid, own: Vec3): Vec3 => add(solid.at, rotate(solid.turn, own));

/** Which of a shape's own axes a ring goes about, and the two it lies in. */
type Axis = 0 | 1 | 2;

/** A ring of `radius` about the shape's own `axis`, `along` from its middle on that axis. */
function ring(solid: Solid, axis: Axis, radius: number, along = 0): Line {
  const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
  const points = Array.from({ length: SIDES }, (_, i) => {
    const at = (i / SIDES) * 2 * Math.PI;
    const own: [number, number, number] = [0, 0, 0];
    own[axis] = along;
    own[u] = radius * Math.cos(at);
    own[v] = radius * Math.sin(at);
    return placed(solid, own);
  });
  return { points, closed: true };
}

/** The four lines down an upright shape's side, each `half` up and down from its middle. */
function sides(solid: Solid, radius: number, half: number): Line[] {
  return [
    [radius, 0],
    [-radius, 0],
    [0, radius],
    [0, -radius],
  ].map(([x, z]) => ({
    points: [placed(solid, [x!, -half, z!]), placed(solid, [x!, half, z!])],
    closed: false,
  }));
}

/**
 * An upright capsule's outline seen along one of its level axes: up one side, over the round
 * top, down the other and under the round bottom. `level` is the axis the outline spreads on.
 */
function stadium(solid: Solid, level: 0 | 2, radius: number, straight: number): Line {
  const half = SIDES / 2;
  const points: Vec3[] = [];
  const at = (across: number, up: number): Vec3 => placed(solid, level === 0 ? [across, up, 0] : [0, up, across]);
  for (let i = 0; i <= half; i++) {
    const a = (i / half) * Math.PI;
    points.push(at(radius * Math.cos(a), straight + radius * Math.sin(a)));
  }
  for (let i = 0; i <= half; i++) {
    const a = Math.PI + (i / half) * Math.PI;
    points.push(at(radius * Math.cos(a), -straight + radius * Math.sin(a)));
  }
  return { points, closed: true };
}

/** A collider as lines of the world; none for a shape the editor does not know. */
export function outlineOf(solid: Solid): Line[] {
  const [w, h, d] = solid.size;
  if (solid.shape === "box") {
    const corner = (x: number, y: number, z: number) => placed(solid, [(x * w) / 2, (y * h) / 2, (z * d) / 2]);
    const loop = (y: number): Vec3[] => [corner(-1, y, -1), corner(1, y, -1), corner(1, y, 1), corner(-1, y, 1)];
    const [low, high] = [loop(-1), loop(1)];
    return [
      { points: low, closed: true },
      { points: high, closed: true },
      ...low.map((from, i) => ({ points: [from, high[i]!], closed: false })),
    ];
  }
  if (solid.shape === "sphere") return [ring(solid, 0, w / 2), ring(solid, 1, w / 2), ring(solid, 2, w / 2)];
  if (solid.shape === "cylinder") {
    return [ring(solid, 1, w / 2, h / 2), ring(solid, 1, w / 2, -h / 2), ...sides(solid, w / 2, h / 2)];
  }
  if (solid.shape === "capsule") {
    // Its height is the whole of it, round ends and all: the straight part is what is left.
    const straight = Math.max(0, h / 2 - w / 2);
    return [
      ring(solid, 1, w / 2, straight),
      ring(solid, 1, w / 2, -straight),
      stadium(solid, 0, w / 2, straight),
      stadium(solid, 2, w / 2, straight),
    ];
  }
  return [];
}

/** Nearer than this, in the world's units and as a turn's cosine from one, two places are one. */
const SAME = 1e-4;

/**
 * How large the physics makes a thing's collider (r191 on): its `Collider`'s w, h and d times
 * the thing's scale in the world, as `physics.read` says it. A sphere's w is its width every
 * way, a capsule's and a cylinder's w across and h up. Null with no collider, or a shape the
 * editor does not know.
 */
export function sizeDeclared(values: readonly EngineComponentValues[], scale: Vec3): Vec3 | null {
  const fields = values.find((c) => c.component === "Collider")?.fields;
  if (!fields) return null;
  const said = (name: string) => fields.find((f) => f.name === name)?.value;
  const n = (name: string) => {
    const value = said(name);
    return value?.kind === "number" || value?.kind === "int" ? value.value : null;
  };
  const shape = said("shape");
  const [w, h, d] = [n("w"), n("h"), n("d")];
  if (shape?.kind !== "text" || w === null || h === null || d === null) return null;
  const own: Record<string, [number, number, number]> = {
    box: [w, h, d],
    sphere: [w, w, w],
    capsule: [w, h, w],
    cylinder: [w, h, w],
  };
  const size = own[shape.value];
  return size ? [size[0] * scale[0], size[1] * scale[1], size[2] * scale[2]] : null;
}

/**
 * Whether the physics holds a collider somewhere other than the thing's own `Transform` now
 * says: a thing moved, turned or sized by hand while the game stands still is where it was put
 * at once, and its collider stays where it was, as large as it was, until the game steps. `own`
 * is where the thing is in the world: the physics holds the collider of a thing under another
 * where that thing is in the world (r188 on; r185 held it at the thing's own numbers); and
 * `size`, when known, how large the physics will make the collider (`sizeDeclared`).
 */
export function heldApart(solid: Solid, own: { at: Vec3; turn: Quat; size?: Vec3 | null }): boolean {
  const far = Math.max(...solid.at.map((n, i) => Math.abs(n - own.at[i]!)));
  const [a, b] = [solid.turn, own.turn];
  const long = Math.hypot(...a) * Math.hypot(...b) || 1;
  const one = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) / long;
  const sized = own.size ? Math.max(...solid.size.map((n, i) => Math.abs(n - own.size![i]!) / Math.max(1, n))) : 0;
  return far > SAME || one < 1 - SAME * SAME || sized > SAME;
}
