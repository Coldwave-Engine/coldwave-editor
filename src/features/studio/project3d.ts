/**
 * A point of a 3D world on the game's picture, by the camera's own matrix: the 16 numbers a
 * picture of a 3D game carries (`view_projection`: column-major, world to clip), as the
 * engine drew its meshes with them. After the divide x and y from -1 to 1 span the whole
 * picture, y up. What is behind the camera is on no picture: a point there is none, and a
 * line that crosses the camera's plane is cut where it does.
 */

export type Vec3 = readonly [number, number, number];
/** A turn as the engine writes it: x, y, z, w. */
export type Quat = readonly [number, number, number, number];
export type Px = [number, number];

/** How far in front of the camera a point is before it is drawn: at the eye itself nothing divides. */
const NEAR = 1e-6;

/** The camera's matrix when it is one: 16 numbers; null for anything else. */
export function matrixOf(said: readonly (number | null)[] | null | undefined): readonly number[] | null {
  return Array.isArray(said) && said.length === 16 && whole(said) ? (said as readonly number[]) : null;
}

const whole = (said: readonly (number | null)[]) => said.every((n) => typeof n === "number" && Number.isFinite(n));

/** Three numbers of the engine's as a point; null when it left one out. */
export function pointOf(x: number | null, y: number | null, z: number | null): Vec3 | null {
  return whole([x, y, z]) ? [x!, y!, z!] : null;
}

/** Four numbers of the engine's as a turn; null when it left one out. */
export function turnOf(x: number | null, y: number | null, z: number | null, w: number | null): Quat | null {
  return whole([x, y, z, w]) ? [x!, y!, z!, w!] : null;
}

/** A world point in clip space: x, y and w (how far in front of the camera; under 0 is behind). */
function clip(m: readonly number[], [x, y, z]: Vec3): [number, number, number] {
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[3]! * x + m[7]! * y + m[11]! * z + m[15]!,
  ];
}

const px = ([x, y, w]: [number, number, number], width: number, height: number): Px => [
  ((x / w + 1) / 2) * width,
  ((1 - y / w) / 2) * height,
];

/**
 * Where a world point is on a picture `width` by `height`, in its pixels from the top-left
 * corner; null for a point at or behind the camera. A point in front of it and past the
 * picture's edge has pixels outside the picture.
 */
export function project(m: readonly number[], point: Vec3, width: number, height: number): Px | null {
  const at = clip(m, point);
  return at[2] > NEAR ? px(at, width, height) : null;
}

/**
 * A line between two world points on the picture: its two ends, the one behind the camera
 * moved along the line to the camera's plane. Null when both are behind.
 */
export function projectLine(m: readonly number[], a: Vec3, b: Vec3, width: number, height: number): [Px, Px] | null {
  let [ca, cb] = [clip(m, a), clip(m, b)];
  if (ca[2] <= NEAR && cb[2] <= NEAR) return null;
  // Clip space is linear in the world: the point of the line at the plane is found there.
  const cut = (inside: [number, number, number], out: [number, number, number]): [number, number, number] => {
    const t = (inside[2] - NEAR) / (inside[2] - out[2]);
    return [inside[0] + (out[0] - inside[0]) * t, inside[1] + (out[1] - inside[1]) * t, NEAR];
  };
  if (ca[2] <= NEAR) ca = cut(cb, ca);
  else if (cb[2] <= NEAR) cb = cut(ca, cb);
  return [px(ca, width, height), px(cb, width, height)];
}

/** A vector turned by a quaternion. */
export function rotate([qx, qy, qz, qw]: Quat, [x, y, z]: Vec3): Vec3 {
  // v + 2 q × (q × v + w v), with q the quaternion's vector part.
  const [cx, cy, cz] = [qy * z - qz * y + qw * x, qz * x - qx * z + qw * y, qx * y - qy * x + qw * z];
  return [x + 2 * (qy * cz - qz * cy), y + 2 * (qz * cx - qx * cz), z + 2 * (qx * cy - qy * cx)];
}

/** A vector turned back: by the quaternion's opposite. */
export const unrotate = ([qx, qy, qz, qw]: Quat, v: Vec3): Vec3 => rotate([-qx, -qy, -qz, qw], v);

export const add = (a: Vec3, b: Vec3, by = 1): Vec3 => [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by];

/**
 * A wheel's rim in the world: `sides` points of a circle of `radius` about `middle`, in the
 * plane across its axle, which is the wheel's own x. The first is on the wheel's own y: the
 * end of its spoke.
 */
export function rim(middle: Vec3, turn: Quat, radius: number, sides = 32): Vec3[] {
  const [up, front] = [rotate(turn, [0, 1, 0]), rotate(turn, [0, 0, 1])];
  return Array.from({ length: sides }, (_, i) => {
    const at = (i / sides) * 2 * Math.PI;
    return add(add(middle, up, radius * Math.cos(at)), front, radius * Math.sin(at));
  });
}

const f = (n: number) => +n.toFixed(2);

/**
 * World points joined in order as an SVG path on the picture (`closed` joins the last to the
 * first): each stretch cut at the camera's plane, and left out when it is wholly behind.
 */
export function pathOf(
  m: readonly number[],
  points: readonly Vec3[],
  closed: boolean,
  width: number,
  height: number,
): string {
  let d = "";
  let last: Px | null = null;
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const line = projectLine(m, points[i]!, points[(i + 1) % points.length]!, width, height);
    if (!line) {
      last = null;
      continue;
    }
    const [[x1, y1], [x2, y2]] = line;
    // A stretch that starts where the one before it ended goes on from there.
    if (!last || f(last[0]) !== f(x1) || f(last[1]) !== f(y1)) d += `M${f(x1)} ${f(y1)}`;
    d += `L${f(x2)} ${f(y2)}`;
    last = line[1];
  }
  return d;
}

/**
 * A thing's outline as the eye sees it, the line round all of it (depth frame 1's picked crate):
 * the hull of its points on the picture, closed. Points behind the camera are left out; with
 * fewer than three in front, nothing.
 */
export function silhouetteOf(m: readonly number[], points: readonly Vec3[], width: number, height: number): string {
  const seen = points
    .map((p) => project(m, p, width, height))
    .filter((p): p is Px => p !== null)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (seen.length < 3) return "";
  const cross = (o: Px, a: Px, b: Px) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (from: Px[]) => {
    const kept: Px[] = [];
    for (const p of from) {
      while (kept.length >= 2 && cross(kept.at(-2)!, kept.at(-1)!, p) <= 0) kept.pop();
      kept.push(p);
    }
    kept.pop();
    return kept;
  };
  const hull = [...half(seen), ...half([...seen].reverse())];
  if (hull.length < 3) return "";
  return hull.map(([x, y], i) => `${i ? "L" : "M"}${f(x)} ${f(y)}`).join("") + "Z";
}
