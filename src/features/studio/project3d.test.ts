import { describe, expect, it } from "vitest";
import {
  add,
  matrixOf,
  pathOf,
  project,
  projectLine,
  rim,
  rotate,
  silhouetteOf,
  unrotate,
  type Vec3,
} from "./project3d";

/**
 * A camera at the origin looking along -z, 90° from the picture's bottom to its top, on a
 * square picture, near plane 0.1 and no far end, depth reversed: x and y as they are, the
 * distance in front as w. Column-major, as the engine sends it.
 */
const AHEAD = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0.1, 0];

/**
 * The camera of `car-3d` as r183 answers it in `frame.capture` (960 by 540): at (4.5, 2.6, 6),
 * turned 38° about y and 18° down, 60° from bottom to top.
 */
const REAL = [
  0.7677419781684875, -0.32952243089675903, 0.0, -0.5855288505554199, -9.305678894122593e-9, 1.6472781896591187, 0.0,
  -0.30901700258255005, -0.5998257994651794, -0.42176949977874756, 0.0, -0.7494427561759949, 0.14411595463752747,
  -0.26945528388023376, 0.10000000149011612, 7.934980392456055,
];
const EYE: Vec3 = [4.5, 2.6, 6];

describe("a world point on the picture", () => {
  it("is in the picture's pixels from its top-left corner, y down", () => {
    // Straight ahead is the picture's middle.
    expect(project(AHEAD, [0, 0, -5], 200, 100)).toEqual([100, 50]);
    // As far right as it is ahead is the right edge; as far up, the top edge.
    expect(project(AHEAD, [5, 0, -5], 200, 100)).toEqual([200, 50]);
    expect(project(AHEAD, [0, 5, -5], 200, 100)).toEqual([100, 0]);
    expect(project(AHEAD, [-2.5, -2.5, -5], 200, 100)).toEqual([50, 75]);
    // In front and past the edge: pixels outside the picture, not nothing.
    expect(project(AHEAD, [10, 0, -5], 200, 100)).toEqual([300, 50]);
  });

  it("is none behind the camera, or at it", () => {
    expect(project(AHEAD, [0, 0, 5], 200, 100)).toBeNull();
    expect(project(AHEAD, [3, 1, 0], 200, 100)).toBeNull();
  });

  it("is where the engine's own matrix puts it", () => {
    // What the camera looks straight at is the picture's middle: its forward is -z turned 38°
    // about y and 18° down.
    const [yaw, pitch] = [(38 * Math.PI) / 180, (-18 * Math.PI) / 180];
    const forward: Vec3 = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    const [x, y] = project(REAL, add(EYE, forward, 7), 960, 540)!;
    expect(x).toBeCloseTo(480, 3);
    expect(y).toBeCloseTo(270, 3);
    // A point above that one is higher on the picture, and one further right in the camera's eyes is to its right.
    const up = project(REAL, add(add(EYE, forward, 7), [0, 1, 0]), 960, 540)!;
    expect(up[1]).toBeLessThan(y);
    expect(up[0]).toBeCloseTo(480, 3);
    const right = project(REAL, add(add(EYE, forward, 7), [Math.cos(yaw), 0, -Math.sin(yaw)]), 960, 540)!;
    expect(right[0]).toBeGreaterThan(x);
    expect(right[1]).toBeCloseTo(270, 3);
    // The car's front right wheel at step 20, as the engine answers it, worked out by hand:
    // clip x -0.903537, y -0.348756, w 6.935261, so 417.46 across and 283.58 down.
    const wheel = project(REAL, [-0.2532821297645569, 0.265386700630188, 1.4224094152450562], 960, 540)!;
    expect(wheel[0]).toBeCloseTo(417.46, 2);
    expect(wheel[1]).toBeCloseTo(283.58, 2);
    // And what is behind that camera is on no picture.
    expect(project(REAL, add(EYE, forward, -3), 960, 540)).toBeNull();
  });
});

describe("a line on the picture", () => {
  it("has both its ends when both are in front", () => {
    expect(projectLine(AHEAD, [0, 0, -5], [5, 0, -5], 200, 100)).toEqual([
      [100, 50],
      [200, 50],
    ]);
  });

  it("is cut at the camera's plane when one end is behind, and is none when both are", () => {
    // From 4 ahead to 4 behind, one to the right all the way: it leaves the picture to the right.
    const cut = projectLine(AHEAD, [1, 0, -4], [1, 0, 4], 200, 100)!;
    expect(cut[0]).toEqual([125, 50]);
    expect(cut[1]![0]).toBeGreaterThan(200);
    expect(cut[1]![1]).toBeCloseTo(50, 6);
    // The same line the other way round is the same stretch.
    const back = projectLine(AHEAD, [1, 0, 4], [1, 0, -4], 200, 100)!;
    expect(back[1]).toEqual([125, 50]);
    expect(back[0]![0]).toBeCloseTo(cut[1]![0], 3);
    expect(projectLine(AHEAD, [1, 0, 1], [1, 0, 4], 200, 100)).toBeNull();
  });

  it("joins points as one path and leaves out what is behind", () => {
    const square: Vec3[] = [
      [-1, -1, -2],
      [1, -1, -2],
      [1, 1, -2],
      [-1, 1, -2],
    ];
    expect(pathOf(AHEAD, square, true, 100, 100)).toBe("M25 75L75 75L75 25L25 25L25 75");
    expect(pathOf(AHEAD, square, false, 100, 100)).toBe("M25 75L75 75L75 25L25 25");
    // Wholly behind: nothing is drawn.
    expect(
      pathOf(
        AHEAD,
        square.map(([x, y]) => [x, y, 2] as Vec3),
        true,
        100,
        100,
      ),
    ).toBe("");
  });
});

describe("a turn", () => {
  it("turns a vector as the engine's quaternion says, and back", () => {
    // 90° about y: z goes to x.
    const quarter = [0, Math.SQRT1_2, 0, Math.SQRT1_2] as const;
    const turned = rotate(quarter, [0, 0, 1]);
    expect(turned[0]).toBeCloseTo(1, 12);
    expect(turned[2]).toBeCloseTo(0, 12);
    const back = unrotate(quarter, turned);
    expect(back[0]).toBeCloseTo(0, 12);
    expect(back[2]).toBeCloseTo(1, 12);
  });

  it("puts a wheel's rim across its axle, the first point on its own y", () => {
    const points = rim([1, 2, 3], [0, 0, 0, 1], 0.5, 4);
    // Unturned, the axle is x: the rim is in the plane of y and z about the middle.
    expect(points.map((p) => p.map((n) => +n.toFixed(6)))).toEqual([
      [1, 2.5, 3],
      [1, 2, 3.5],
      [1, 1.5, 3],
      [1, 2, 2.5],
    ]);
  });
});

describe("the camera's matrix", () => {
  it("is 16 numbers, and anything else is none", () => {
    expect(matrixOf(REAL)).toBe(REAL);
    expect(matrixOf(null)).toBeNull();
    expect(matrixOf(undefined)).toBeNull();
    expect(matrixOf([1, 0, 0, 1])).toBeNull();
    expect(matrixOf([...REAL.slice(0, 15), Number.NaN])).toBeNull();
  });
});

describe("a thing's line round it", () => {
  it("is the hull of its points on the picture: a box seen face on is its near face, closed", () => {
    const corners: Vec3[] = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-4, -6].map((z): Vec3 => [x, y, z])));
    const d = silhouetteOf(AHEAD, corners, 200, 200);
    expect(d.endsWith("Z")).toBe(true);
    const drawn = [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const near = corners.filter((c) => c[2] === -4).map((c) => project(AHEAD, c, 200, 200)!);
    expect(drawn).toHaveLength(4);
    expect(new Set(drawn.map(String))).toEqual(new Set(near.map(([x, y]) => `${+x.toFixed(2)},${+y.toFixed(2)}`)));
  });

  it("is nothing with fewer than three points in front of the camera", () => {
    expect(
      silhouetteOf(
        AHEAD,
        [
          [0, 0, 5],
          [1, 0, 5],
          [0, 0, -5],
        ],
        200,
        200,
      ),
    ).toBe("");
  });
});
