/**
 * The three arrows a picked thing of a 3D game is moved by, and what a pull at one comes to.
 * An arrow runs from the thing's place along one of the world's axes, and is drawn where the
 * camera's matrix puts it. The pointer is a ray from the camera through its pixel (the matrix
 * turned back); a pull moves the thing to the point of the axis nearest that ray, so the thing
 * stays under the pointer. An axis that points nearly at the camera has no such point worth the
 * name (a pixel of the pointer would be a long way along it): it is not pulled at.
 *
 * And the three rings it is turned by: each a circle of the world about one of its axes, round
 * the thing's place, the half behind the place drawn fainter. A pull round a ring turns the
 * thing about that axis by the angle the pointer sweeps round the ring's middle on the picture,
 * the way the ring itself goes round there. A ring seen edge on (its axis across the view) is a
 * line: no angle can be swept round it, and it is not pulled at. Pure.
 */
import { add, project, type Px, type Vec3 } from "./project3d";

export type Axis = "x" | "y" | "z";
export const AXES: readonly Axis[] = ["x", "y", "z"];

/** The world's own axes: a place is counted along them. */
export const UNIT: Record<Axis, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** A line of the world through `from` along `dir`, of length 1. */
export interface Ray {
  from: Vec3;
  dir: Vec3;
}

/** How long the longest of the three arrows is drawn, in the picture's pixels. */
export const REACH = 78;
/** An arrow drawn shorter than this points too nearly at the camera to be pulled at. */
export const SHORTEST = 12;
/**
 * How far from parallel the pointer's ray and the axis must be, as 1 − cos² of the angle
 * between them (about 12°): nearer than that the nearest point runs away along the axis.
 */
const APART = 0.045;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

/** A matrix of 16 numbers (column-major) turned back; null for one that cannot be. */
export function inverse(m: readonly number[]): number[] | null {
  // Gauss-Jordan on the rows of [m | 1], the largest pivot first.
  const a = Array.from({ length: 4 }, (_, row) =>
    Array.from({ length: 8 }, (_, col) => (col < 4 ? m[col * 4 + row]! : col - 4 === row ? 1 : 0)),
  );
  for (let col = 0; col < 4; col++) {
    let best = col;
    for (let row = col + 1; row < 4; row++) if (Math.abs(a[row]![col]!) > Math.abs(a[best]![col]!)) best = row;
    const pivot = a[best]![col]!;
    if (Math.abs(pivot) < 1e-12) return null;
    [a[col], a[best]] = [a[best]!, a[col]!];
    for (let k = 0; k < 8; k++) a[col]![k]! /= pivot;
    for (let row = 0; row < 4; row++) {
      if (row === col) continue;
      const by = a[row]![col]!;
      if (by !== 0) for (let k = 0; k < 8; k++) a[row]![k]! -= by * a[col]![k]!;
    }
  }
  const out = new Array<number>(16);
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) out[col * 4 + row] = a[row]![4 + col]!;
  return out;
}

/**
 * The ray of the world that a pixel of the picture shows (pixels from its top-left corner),
 * by the camera's matrix. Null when the matrix cannot be turned back.
 */
export function rayAt(m: readonly number[], px: number, py: number, width: number, height: number): Ray | null {
  const back = inverse(m);
  if (!back) return null;
  const [nx, ny] = [(px / width) * 2 - 1, 1 - (py / height) * 2];
  // Two depths of the same pixel are two points of its ray; one of them may be infinitely far,
  // which is then the ray's direction itself.
  const at = (nz: number): [number, number, number, number] => [
    back[0]! * nx + back[4]! * ny + back[8]! * nz + back[12]!,
    back[1]! * nx + back[5]! * ny + back[9]! * nz + back[13]!,
    back[2]! * nx + back[6]! * ny + back[10]! * nz + back[14]!,
    back[3]! * nx + back[7]! * ny + back[11]! * nz + back[15]!,
  ];
  const [a, b] = [at(1), at(0.5)];
  const point = (p: [number, number, number, number]): Vec3 => [p[0] / p[3], p[1] / p[3], p[2] / p[3]];
  const far = (p: [number, number, number, number]) => Math.abs(p[3]) < 1e-9;
  if (far(a) && far(b)) return null;
  const from = far(a) ? point(b) : point(a);
  const along: Vec3 = far(a) ? [a[0], a[1], a[2]] : far(b) ? [b[0], b[1], b[2]] : sub(point(b), from);
  const long = size(along);
  if (!(long > 0) || !Number.isFinite(long)) return null;
  return { from, dir: [along[0] / long, along[1] / long, along[2] / long] };
}

/**
 * How far along `axis` (of length 1) from `origin` the point of that line nearest `ray` is.
 * Null when the two run too nearly the same way for the answer to mean anything.
 */
export function alongAxis(ray: Ray, origin: Vec3, axis: Vec3): number | null {
  const w = sub(origin, ray.from);
  const b = dot(axis, ray.dir);
  const apart = 1 - b * b;
  if (!(apart > APART)) return null;
  const t = (b * dot(ray.dir, w) - dot(axis, w)) / apart;
  return Number.isFinite(t) ? t : null;
}

/**
 * Where `ray` meets the plane through `origin` across `normal` (of length 1). Null when the ray
 * runs along the plane, or meets it behind where it starts.
 */
export function onPlane(ray: Ray, origin: Vec3, normal: Vec3): Vec3 | null {
  const across = dot(ray.dir, normal);
  if (Math.abs(across) < 0.02) return null;
  const t = dot(sub(origin, ray.from), normal) / across;
  return t > 0 && Number.isFinite(t) ? add(ray.from, ray.dir, t) : null;
}

export interface Arrow {
  axis: Axis;
  /** Its two ends on the picture, the thing's place first. */
  from: Px;
  to: Px;
  /** It is long enough on the picture to be pulled at. */
  pulls: boolean;
}

/**
 * The three arrows of a thing at `origin` on a picture `width` by `height`: all as long in the
 * world, the longest of them `REACH` pixels on the picture. They run along the world's axes, or
 * along the three directions given (each of length 1): a thing's own, for the handles it is sized by. None when the place is behind the
 * camera or nothing of it can be drawn.
 */
export function arrowsOf(
  m: readonly number[],
  origin: Vec3,
  width: number,
  height: number,
  along: Readonly<Record<Axis, Vec3>> = UNIT,
): { arrows: Arrow[]; length: number } | null {
  const from = project(m, origin, width, height);
  if (!from) return null;
  // A short step along each axis says how many pixels a unit of the world is there.
  const STEP = 1e-3;
  const per = AXES.map((axis) => {
    const to = project(m, add(origin, along[axis], STEP), width, height);
    return to ? Math.hypot(to[0] - from[0], to[1] - from[1]) / STEP : 0;
  });
  const most = Math.max(...per);
  if (!(most > 0) || !Number.isFinite(most)) return null;
  const length = REACH / most;
  const arrows = AXES.flatMap((axis): Arrow[] => {
    const to = project(m, add(origin, along[axis], length), width, height);
    if (!to) return [];
    return [{ axis, from, to, pulls: Math.hypot(to[0] - from[0], to[1] - from[1]) >= SHORTEST }];
  });
  return { arrows, length };
}

/** A ring whose axis is nearer than this to lying across the view (as the cosine to the line of sight) is seen edge on. */
export const EDGE_ON = 0.1;

export interface Ring {
  axis: Axis;
  /** Points of the circle in the world, in the order a turn about the axis goes, the first again last. */
  points: Vec3[];
  /** For each point: it is behind the thing's place, as the camera sees it. */
  back: boolean[];
  /** Its middle on the picture. */
  middle: Px;
  /**
   * Which way a turn about the axis goes round the middle on the picture, as the picture's
   * angles run (y down): 1 the same way, -1 the other.
   */
  way: 1 | -1;
  /** It is open enough on the picture to be pulled round. */
  pulls: boolean;
}

/** The two axes a turn about `axis` goes from and to, a right hand's way. */
const ACROSS: Record<Axis, [Vec3, Vec3]> = {
  x: [UNIT.y, UNIT.z],
  y: [UNIT.z, UNIT.x],
  z: [UNIT.x, UNIT.y],
};

/**
 * The three rings of a thing at `origin`, each of `radius` in the world, on a picture `width`
 * by `height`. None when the place is behind the camera or its ray cannot be found.
 */
export function ringsOf(
  m: readonly number[],
  origin: Vec3,
  radius: number,
  width: number,
  height: number,
  along: Readonly<Record<Axis, Vec3>> = UNIT,
  sides = 64,
): Ring[] | null {
  const middle = project(m, origin, width, height);
  const sight = middle && rayAt(m, middle[0], middle[1], width, height);
  if (!middle || !sight) return null;
  return AXES.map((axis): Ring => {
    const [u, v] = ACROSS[axis].map((unit) => along[AXES.find((a) => UNIT[a] === unit)!]) as [Vec3, Vec3];
    const points = Array.from({ length: sides + 1 }, (_, i) => {
      const a = ((i % sides) / sides) * 2 * Math.PI;
      return add(add(origin, u, radius * Math.cos(a)), v, radius * Math.sin(a));
    });
    const back = points.map((p) => dot(sub(p, origin), sight.dir) > 0);
    // The area the ring goes round on the picture, signed: which way a turn runs there.
    let area = 0;
    for (let i = 0; i < sides; i++) {
      const [a, b] = [project(m, points[i]!, width, height), project(m, points[i + 1]!, width, height)];
      if (a && b) area += (a[0] - middle[0]) * (b[1] - middle[1]) - (a[1] - middle[1]) * (b[0] - middle[0]);
    }
    const open = Math.abs(dot(along[axis], sight.dir));
    return { axis, points, back, middle, way: area >= 0 ? 1 : -1, pulls: open >= EDGE_ON && area !== 0 };
  });
}
