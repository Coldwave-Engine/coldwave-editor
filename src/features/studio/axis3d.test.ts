import { describe, expect, it } from "vitest";
import { alongAxis, arrowsOf, inverse, onPlane, rayAt, REACH, ringsOf, UNIT } from "./axis3d";
import { add, project, type Vec3 } from "./project3d";

/** The camera's matrix of the car game's picture at step 20, as engine r185 gave it. */
const M = [
  0.7677419781684875, -0.32952243089675903, 0.0, -0.5855288505554199, -9.305678894122593e-9, 1.6472781896591187, 0.0,
  -0.30901700258255005, -0.5998257994651794, -0.42176949977874756, 0.0, -0.7494427561759949, 0.14411595463752747,
  -0.26945528388023376, 0.10000000149011612, 7.934980392456055,
];
const [W, H] = [960, 540];

describe("a pull at an arrow of a 3D thing", () => {
  it("turns the camera's matrix back", () => {
    const back = inverse(M)!;
    // M × back is the matrix that changes nothing.
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 4; col++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += M[k * 4 + row]! * back[col * 4 + k]!;
        expect(sum).toBeCloseTo(row === col ? 1 : 0, 6);
      }
    expect(inverse(new Array(16).fill(0))).toBeNull();
  });

  it("finds the ray of a pixel: every point the camera shows there lies on it", () => {
    for (const point of [
      [1.155, 0.825, 1.708],
      [-2.293, 0.714, 1.641],
      [3.662, 2.0, -1.95],
    ] as Vec3[]) {
      const [px, py] = project(M, point, W, H)!;
      const ray = rayAt(M, px, py, W, H)!;
      expect(Math.hypot(...ray.dir)).toBeCloseTo(1, 9);
      // The point's distance from the ray's line.
      const to = [point[0] - ray.from[0], point[1] - ray.from[1], point[2] - ray.from[2]] as Vec3;
      const along = to[0] * ray.dir[0] + to[1] * ray.dir[1] + to[2] * ray.dir[2];
      const off = Math.hypot(...to.map((n, i) => n - along * ray.dir[i]!));
      expect(off).toBeLessThan(1e-4);
    }
  });

  it("moves the thing to where the pointer is on the axis: a pixel of a point 0.8 along it gives 0.8", () => {
    const origin: Vec3 = [0.017, 0.666, -0.006];
    for (const axis of ["x", "y", "z"] as const)
      for (const far of [0.8, -1.5, 0]) {
        const [px, py] = project(M, add(origin, UNIT[axis], far), W, H)!;
        expect(alongAxis(rayAt(M, px, py, W, H)!, origin, UNIT[axis])).toBeCloseTo(far, 4);
      }
  });

  it("draws three arrows from the thing's place, as long in the world, the longest 72 pixels", () => {
    const origin: Vec3 = [0.017, 0.666, -0.006];
    const { arrows, length } = arrowsOf(M, origin, W, H)!;
    expect(arrows.map((a) => a.axis)).toEqual(["x", "y", "z"]);
    const long = arrows.map((a) => Math.hypot(a.to[0] - a.from[0], a.to[1] - a.from[1]));
    expect(Math.max(...long)).toBeGreaterThan(REACH * 0.9);
    expect(Math.max(...long)).toBeLessThan(REACH * 1.15);
    for (const arrow of arrows) {
      expect(arrow.from).toEqual(project(M, origin, W, H));
      expect(arrow.to).toEqual(project(M, add(origin, UNIT[arrow.axis], length), W, H));
      expect(arrow.pulls).toBe(true);
    }
    // Behind the camera there is nothing to draw.
    const eye = rayAt(M, W / 2, H / 2, W, H)!;
    expect(arrowsOf(M, add(eye.from, eye.dir, -5), W, H)).toBeNull();
  });

  it("does not pull at an axis that points nearly at the camera: no answer, and its arrow says so", () => {
    // A thing straight ahead of the camera, and an axis along the camera's own line of sight.
    const ray = rayAt(M, W / 2, H / 2, W, H)!;
    const origin = add(ray.from, ray.dir, 6);
    expect(alongAxis(ray, origin, ray.dir)).toBeNull();
    // A few pixels off, the ray is still within a few degrees of the axis: still no answer,
    // where the bare formula would say hundreds of units.
    for (const [dx, dy] of [
      [3, 0],
      [0, -5],
      [20, 20],
    ]) {
      const near = rayAt(M, W / 2 + dx!, H / 2 + dy!, W, H)!;
      expect(alongAxis(near, origin, ray.dir)).toBeNull();
    }
    // Well across it, the answer is there again, and small.
    const side = rayAt(M, W / 2 + 300, H / 2, W, H)!;
    const across: Vec3 = [ray.dir[2], 0, -ray.dir[0]];
    const flat = Math.hypot(...across);
    const t = alongAxis(side, origin, [across[0] / flat, 0, across[2] / flat])!;
    expect(Math.abs(t)).toBeGreaterThan(0.5);
    expect(Math.abs(t)).toBeLessThan(10);
    // The world's x seen end on (a camera looking along it): that arrow is too short to pull.
    const along = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0.1, 5];
    const seen = arrowsOf(along, [0, 0, 0], W, H)!;
    expect(seen.arrows.find((a) => a.axis === "x")?.pulls).toBe(false);
    expect(seen.arrows.find((a) => a.axis === "y")?.pulls).toBe(true);
  });
});

describe("the rings a 3D thing is turned by", () => {
  const origin: Vec3 = [0, 1, -4];

  it("draws a circle of the world about each axis, round the thing's place, half of it behind the place", () => {
    const rings = ringsOf(M, origin, 0.5, W, H)!;
    expect(rings.map((r) => r.axis)).toEqual(["x", "y", "z"]);
    for (const ring of rings) {
      const at = { x: 0, y: 1, z: 2 }[ring.axis];
      for (const p of ring.points) {
        // In the plane across its axis, and 0.5 from the place.
        expect(p[at]).toBeCloseTo(origin[at]!, 9);
        expect(Math.hypot(p[0] - origin[0], p[1] - origin[1], p[2] - origin[2])).toBeCloseTo(0.5, 9);
      }
      expect(ring.points.at(-1)).toEqual(ring.points[0]);
      expect(ring.middle).toEqual(project(M, origin, W, H));
      const behind = ring.back.filter(Boolean).length;
      expect(behind).toBeGreaterThan(20);
      expect(behind).toBeLessThan(45);
    }
  });

  it("knows which way a turn about each axis goes round on the picture: a point turned a little moves that way", () => {
    for (const ring of ringsOf(M, origin, 0.5, W, H)!) {
      // The first point and the one a quarter of the ring on, as angles round the middle on the picture.
      const angle = (p: Vec3) => {
        const [x, y] = project(M, p, W, H)!;
        return Math.atan2(y - ring.middle[1], x - ring.middle[0]);
      };
      let swept = angle(ring.points[4]!) - angle(ring.points[0]!);
      if (swept > Math.PI) swept -= 2 * Math.PI;
      if (swept < -Math.PI) swept += 2 * Math.PI;
      expect(Math.sign(swept), ring.axis).toBe(ring.way);
    }
    // This camera looks down on the ground from the +x, +z side: a turn about y, which points
    // up at it, goes anticlockwise as seen, which on a picture whose y runs down is the other way.
    expect(ringsOf(M, origin, 0.5, W, H)!.find((r) => r.axis === "y")!.way).toBe(-1);
  });

  it("does not pull round a ring seen edge on: its axis lies across the view", () => {
    // A camera 5 up the world's z looking back down it: the x and y rings are lines, the z ring a circle.
    const along = [1, 0, 0, 0, 0, 1.78, 0, 0, 0, 0, 0, -1, 0, 0, 0.1, 5];
    const rings = ringsOf(along, [0, 0, 0], 1, W, H)!;
    expect(rings.map((r) => r.pulls)).toEqual([false, false, true]);
    // The car game's camera sees all three open enough.
    expect(ringsOf(M, origin, 0.5, W, H)!.map((r) => r.pulls)).toEqual([true, true, true]);
    // Behind the camera there are none.
    const eye = rayAt(M, W / 2, H / 2, W, H)!;
    expect(ringsOf(M, add(eye.from, eye.dir, -5), 0.5, W, H)).toBeNull();
  });

  it("draws arrows along other axes than the world's: a thing's own, as it is turned", () => {
    // Turned a quarter about y, the thing's own x points down the world's -z.
    const own = { x: [0, 0, -1], y: [0, 1, 0], z: [1, 0, 0] } as const;
    const world = arrowsOf(M, [0, 1, -4], W, H)!;
    const drawn = arrowsOf(M, [0, 1, -4], W, H, own)!;
    expect(drawn.length).toBeCloseTo(world.length, 9);
    const end = (axis: "x" | "y" | "z") => drawn.arrows.find((a) => a.axis === axis)!.to;
    expect(end("x")).toEqual(project(M, [0, 1, -4 - drawn.length], W, H));
    expect(end("z")).toEqual(world.arrows.find((a) => a.axis === "x")!.to);
  });

  it("finds where the pointer's ray meets a plane of the world, for a move across it", () => {
    const [px, py] = project(M, [1.5, 0, -3.25], W, H)!;
    const hit = onPlane(rayAt(M, px, py, W, H)!, [0, 0, -4], [0, 1, 0])!;
    expect(hit[0]).toBeCloseTo(1.5, 4);
    expect(hit[1]).toBeCloseTo(0, 6);
    expect(hit[2]).toBeCloseTo(-3.25, 4);
    // A ray that runs along the plane meets it nowhere worth the name.
    expect(onPlane({ from: [0, 1, 0], dir: [1, 0, 0] }, [0, 0, 0], [0, 1, 0])).toBeNull();
    // Nor one that looks away from it.
    expect(onPlane({ from: [0, 1, 0], dir: [0, 1, 0] }, [0, 0, 0], [0, 1, 0])).toBeNull();
  });

  it("draws rings about other axes than the world's: a thing's own", () => {
    const own = { x: [0, 0, -1], y: [0, 1, 0], z: [1, 0, 0] } as const;
    const rings = ringsOf(M, [0, 1, -4], 0.5, W, H, own)!;
    // About its own x, which is the world's -z: every point keeps the place's z.
    for (const p of rings[0]!.points) expect(p[2]).toBeCloseTo(-4, 9);
  });
});
