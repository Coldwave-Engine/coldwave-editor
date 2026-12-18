import { describe, expect, it } from "vitest";
import { heldApart, outlineOf, SIDES, sizeDeclared, solidsOf, type Solid } from "./shapes3d";

// r183's own answers (`physics.read`) for the car game's colliders at step 20, one of each
// shape and sort, as it wrote them; and a 2D game's shape beside them.
const READ = {
  step: 20,
  shapes: [
    {
      at: [0.01691563054919243, 0.6658797264099121, -0.00615678820759058],
      body: "dynamic",
      entity: "e1.0",
      sensor: false,
      shape: "box",
      size: [1.7999999523162842, 0.6000000238418579, 4.0],
      turn: [0.014885927550494671, 0.173008993268013, 0.0844222828745842, 0.9811825752258301],
    },
    {
      at: [2.5, 0.30000001192092896, -1.0],
      body: "dynamic",
      entity: "e11.0",
      sensor: false,
      shape: "sphere",
      size: [0.6000000238418579, 0.6000000238418579, 0.6000000238418579],
      turn: [0.0, 0.0, 0.0, 1.0],
    },
    {
      at: [-2.5, 0.6822495460510254, 1.5],
      body: "dynamic",
      entity: "e12.0",
      sensor: false,
      shape: "capsule",
      size: [0.5, 1.399999976158142, 0.5],
      turn: [0.0, 0.0, 0.0, 1.0],
    },
    {
      at: [1.5, 0.3, -3.0],
      body: "dynamic",
      entity: "e13.0",
      sensor: false,
      shape: "cylinder",
      size: [0.800000011920929, 0.6000000238418579, 0.800000011920929],
      turn: [0.0, 0.0, 0.0, 1.0],
    },
    {
      at: [0.0, 1.0, -4.0],
      body: "static",
      entity: "e14.0",
      sensor: true,
      shape: "box",
      size: [3.0, 2.0, 0.5],
      turn: [0.0, 0.2588190734386444, 0.0, 0.9659258723258972],
    },
    // A 2D game's: where it is has no depth.
    { at: [300, 200], body: "static", entity: "e3.0", sensor: false, shape: "box", points: [[0, 0]], radius: 0 },
  ],
};

const solids = solidsOf(READ);
const named = (entity: string) => solids.find((s) => s.entity === entity)!;
const far = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe("the colliders of a 3D game as lines", () => {
  it("reads each collider with depth, and leaves a 2D game's shape to the 2D drawing", () => {
    expect(solids.map((s) => [s.entity, s.shape, s.body, s.sensor])).toEqual([
      ["e1.0", "box", "dynamic", false],
      ["e11.0", "sphere", "dynamic", false],
      ["e12.0", "capsule", "dynamic", false],
      ["e13.0", "cylinder", "dynamic", false],
      ["e14.0", "box", "static", true],
    ]);
    expect(solidsOf(null)).toEqual([]);
    expect(solidsOf({ shapes: "none" })).toEqual([]);
  });

  it("draws a box as twelve edges between its eight corners", () => {
    const gate = named("e14.0");
    const lines = outlineOf(gate);
    // Two loops of four and four uprights: 4 + 4 + 4 edges.
    expect(lines.map((l) => [l.points.length, l.closed])).toEqual([
      [4, true],
      [4, true],
      [2, false],
      [2, false],
      [2, false],
      [2, false],
    ]);
    // Turned 30 degrees about y, as the scene writes it: its corners worked out by hand.
    const [c, s] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    const corner = (x: number, y: number, z: number) => [x * c + z * s, 1 + y, -4 - x * s + z * c];
    const want = [-1, 1].flatMap((y) =>
      [
        [-1.5, -0.25],
        [1.5, -0.25],
        [1.5, 0.25],
        [-1.5, 0.25],
      ].map(([x, z]) => corner(x!, y, z!)),
    );
    const got = [...lines[0]!.points, ...lines[1]!.points];
    got.forEach((p, i) => expect(far(p, want[i]!)).toBeLessThan(1e-6));
    // Every edge is as long as one of its three sizes.
    const edges = lines.flatMap((l) =>
      l.closed
        ? l.points.map((p, i) => far(p, l.points[(i + 1) % l.points.length]!))
        : [far(l.points[0]!, l.points[1]!)],
    );
    expect(edges.map((e) => +e.toFixed(6)).sort()).toEqual([0.5, 0.5, 0.5, 0.5, 2, 2, 2, 2, 3, 3, 3, 3]);
  });

  it("keeps a turned box's edges as long as the engine says its sides are", () => {
    const car = named("e1.0");
    const lines = outlineOf(car);
    const low = lines[0]!.points;
    expect(far(low[0]!, low[1]!)).toBeCloseTo(1.8, 5);
    expect(far(low[1]!, low[2]!)).toBeCloseTo(4, 5);
    expect(far(lines[2]!.points[0]!, lines[2]!.points[1]!)).toBeCloseTo(0.6, 5);
    // Its middle is the middle of its corners.
    const all = [...lines[0]!.points, ...lines[1]!.points];
    const mid = [0, 1, 2].map((k) => all.reduce((sum, p) => sum + p[k]!, 0) / 8);
    expect(far(mid, car.at)).toBeLessThan(1e-6);
  });

  it("draws a sphere as three rings of its radius, one about each axis", () => {
    const ball = named("e11.0");
    const lines = outlineOf(ball);
    expect(lines.map((l) => [l.points.length, l.closed])).toEqual(Array(3).fill([SIDES, true]));
    // Its width is its diameter: every point is 0.3 from its middle.
    for (const line of lines) for (const p of line.points) expect(far(p, ball.at)).toBeCloseTo(0.3, 6);
    // Each ring lies flat across one axis.
    lines.forEach((line, axis) => line.points.forEach((p) => expect(p[axis]! - ball.at[axis]!).toBeCloseTo(0, 9)));
    // It rests on the ground the engine put it on: its lowest point is at height 0.
    expect(Math.min(...lines.flatMap((l) => l.points.map((p) => p[1])))).toBeCloseTo(0, 6);
  });

  it("draws an upright cylinder as its two rims and four lines down its side", () => {
    const can = named("e13.0");
    const lines = outlineOf(can);
    expect(lines.map((l) => [l.points.length, l.closed])).toEqual([
      [SIDES, true],
      [SIDES, true],
      [2, false],
      [2, false],
      [2, false],
      [2, false],
    ]);
    // Rims 0.4 from its axis, at its top and its bottom: heights 0.6 and 0.
    for (const [i, y] of [
      [0, 0.6],
      [1, 0],
    ] as const)
      for (const p of lines[i]!.points) {
        expect(p[1]).toBeCloseTo(y, 6);
        expect(Math.hypot(p[0] - 1.5, p[2] + 3)).toBeCloseTo(0.4, 6);
      }
    for (const side of lines.slice(2)) {
      expect(far(side.points[0]!, side.points[1]!)).toBeCloseTo(0.6, 6);
      expect(Math.hypot(side.points[0]![0] - 1.5, side.points[0]![2] + 3)).toBeCloseTo(0.4, 6);
    }
  });

  it("draws an upright capsule as high as the engine says, round ends and all", () => {
    const pill = named("e12.0");
    const lines = outlineOf(pill);
    expect(lines.map((l) => l.closed)).toEqual([true, true, true, true]);
    const points = lines.flatMap((l) => l.points);
    const [low, high] = [Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[1]))];
    // 1.4 high in all, its width 0.5 across.
    expect(high - low).toBeCloseTo(1.4, 5);
    expect(Math.max(...points.map((p) => p[0])) - Math.min(...points.map((p) => p[0]))).toBeCloseTo(0.5, 5);
    expect(Math.max(...points.map((p) => p[2])) - Math.min(...points.map((p) => p[2]))).toBeCloseTo(0.5, 5);
    // The rims are where the round ends begin: 0.45 above and below its middle.
    for (const [i, y] of [
      [0, 0.45],
      [1, -0.45],
    ] as const)
      for (const p of lines[i]!.points) expect(p[1] - pill.at[1]).toBeCloseTo(y, 6);
    // No point of it is further from its axis's straight part than its radius.
    for (const p of points) {
      const up = Math.max(-0.45, Math.min(0.45, p[1] - pill.at[1]));
      expect(far(p, [pill.at[0], pill.at[1] + up, pill.at[2]])).toBeLessThanOrEqual(0.25 + 1e-6);
    }
  });

  it("draws nothing of a shape it does not know", () => {
    const odd: Solid = { ...named("e11.0"), shape: "cone" };
    expect(outlineOf(odd)).toEqual([]);
  });
});

describe("a collider the physics holds where the thing no longer is", () => {
  const gate = named("e14.0");

  it("is not apart while the thing's own numbers are where the physics has it", () => {
    expect(heldApart(gate, { at: gate.at, turn: gate.turn })).toBe(false);
    // The engine keeps numbers to fewer places than it says them: so little apart is not apart.
    expect(heldApart(gate, { at: [gate.at[0] + 1e-6, gate.at[1], gate.at[2]], turn: gate.turn })).toBe(false);
    // A turn and its four numbers all opposite are one turn.
    const [x, y, z, w] = gate.turn;
    expect(heldApart(gate, { at: gate.at, turn: [-x, -y, -z, -w] })).toBe(false);
  });

  it("is apart once the thing is moved, or turned, and the game has not stepped", () => {
    expect(heldApart(gate, { at: [gate.at[0] + 0.1, gate.at[1], gate.at[2]], turn: gate.turn })).toBe(true);
    expect(heldApart(gate, { at: gate.at, turn: [0, 0, 0, 1] })).toBe(true);
  });

  it("is apart once the thing is sized and the game has not stepped: r191 sizes a collider with its thing's scale", () => {
    // The gate's box is 3 by 2 by 0.5 at a scale of one. Pulled half as tall again, the physics
    // has it 2 tall until the game steps, then 3.
    const own = { at: gate.at, turn: gate.turn };
    expect(heldApart(gate, { ...own, size: [3, 2, 0.5] })).toBe(false);
    expect(heldApart(gate, { ...own, size: [3, 3, 0.5] })).toBe(true);
    expect(heldApart({ ...gate, size: [3, 3, 0.5] }, { ...own, size: [3, 3, 0.5] })).toBe(false);
    // The engine keeps a size to a float's places.
    expect(heldApart({ ...gate, size: [3.0000001, 2, 0.5] }, { ...own, size: [3, 2, 0.5] })).toBe(false);
  });

  it("is not apart for a collider on a thing under another: r188 holds it where the thing is in the world", () => {
    // Recorded on r289 (`arm-3d-r556.json`): the knob's own place is 0.25, 1, 0 under its plank, the
    // engine says it is at -1.538, 1.726, -0.267 in the world, and `physics.read` has its collider there (r185
    // held it at the knob's own numbers). So it is held against where its thing is in the world.
    const at: [number, number, number] = [-1.5377508401870728, 1.7263613939285278, -0.26687970757484436];
    const turn: [number, number, number, number] = [
      -0.022665634751319885, 0.5995129942893982, 0.1721625775098801, 0.7813005447387695,
    ];
    const knob: Solid = { ...gate, at, turn, size: [0.3, 0.3, 0.3] };
    expect(
      heldApart(knob, {
        at: [-1.5377508401870728, 1.7263613939285278, -0.26687970757484436],
        turn: [-0.022665634751319885, 0.5995129942893982, 0.1721625775098801, 0.7813005447387695],
      }),
    ).toBe(false);
    // Against its own numbers under its parent it would read as apart for ever: not what is asked.
    expect(heldApart(knob, { at: [0.25, 1, 0], turn: [0, 0.3826834559440613, 0, 0.9238795638084412] })).toBe(true);
  });
});

describe("sizeDeclared", () => {
  const collider = (shape: string, w: number, h: number, d: number) => [
    {
      component: "Collider",
      fields: [
        { name: "shape", value: { kind: "text" as const, value: shape } },
        { name: "w", value: { kind: "number" as const, value: w } },
        { name: "h", value: { kind: "number" as const, value: h } },
        { name: "d", value: { kind: "number" as const, value: d } },
      ],
    },
  ];

  it("is what r191's physics.read says of a collider: its w, h and d times its thing's scale in the world", () => {
    // r191's own answers for the car game: a box 1 a side on a thing scaled 1.8, 0.6, 4 is that
    // large; a sphere's w is its width every way, a capsule's and a cylinder's w across and h up.
    expect(sizeDeclared(collider("box", 1, 1, 1) as never, [1.8, 0.6, 4])).toEqual([1.8, 0.6, 4]);
    expect(sizeDeclared(collider("box", 3, 2, 0.5) as never, [1, 1.5, 1])).toEqual([3, 3, 0.5]);
    expect(sizeDeclared(collider("sphere", 0.4, 1, 1) as never, [1, 1, 1])).toEqual([0.4, 0.4, 0.4]);
    expect(sizeDeclared(collider("capsule", 0.5, 1.4, 1) as never, [1, 1, 1])).toEqual([0.5, 1.4, 0.5]);
    expect(sizeDeclared(collider("cylinder", 0.8, 0.6, 1) as never, [2, 2, 2])).toEqual([1.6, 1.2, 1.6]);
  });

  it("is not known for a thing with no collider, or a shape the editor does not know", () => {
    expect(sizeDeclared([], [1, 1, 1])).toBeNull();
    expect(sizeDeclared(collider("cone", 1, 1, 1) as never, [1, 1, 1])).toBeNull();
  });
});
