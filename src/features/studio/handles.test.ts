import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  writes: [] as { entity: string; component: string; field: string; value: { kind: string; value: number } }[][],
  notes: [] as unknown[][],
  things: {} as Record<string, { component: string; fields: { name: string; value: unknown }[] }[]>,
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: { engineEntity: async (id: string) => world.things[id] ?? [] },
}));
vi.mock("./lens", () => ({ measured: () => null, useLens: { getState: () => ({ zoom: 1 }) } }));
vi.mock("./tweaks", () => ({ noteTweak: (...args: unknown[]) => world.notes.push(args) }));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  const useStudio = create(() => ({
    selection: "a" as string | null,
    also: ["b"],
    view: { x: 0, y: 0, zoom: 2 } as { x: number; y: number; zoom: number } | null,
    unit: 32,
    playing: false,
    // The parts the engine lists: a 3D game's place has depth.
    components: [] as { name: string; fields: { name: string }[] }[],
  }));
  return {
    useStudio,
    picked: () => ["a", "b"],
    setFields: async (writes: (typeof world.writes)[number]) => (world.writes.push([...writes]), true),
  };
});

import { beginChange, changed, changeTo, endChange, grownBy, resetHandles, TURN_SNAP, useTool } from "./handles";
import { useEye } from "./switches";

const num = (value: number) => ({ kind: "number" as const, value });
const thing = (
  x: number,
  y: number,
  more: { component: string; fields: { name: string; value: unknown }[] }[] = [],
) => [
  {
    component: "Transform",
    fields: [
      { name: "x", value: num(x) },
      { name: "y", value: num(y) },
    ],
  },
  ...more,
];

beforeEach(() => {
  world.writes = [];
  world.notes = [];
  world.things = { a: thing(100, 50), b: thing(10, 20) };
  resetHandles();
});

describe("a value as a change goes", () => {
  it("moves by the frame's units through the camera, and lands on the unit when snapping", () => {
    expect(changed(num(100), "x", { kind: "move", dx: 30, dy: 8 }, 2, null)).toEqual(num(115));
    expect(changed(num(50), "y", { kind: "move", dx: 30, dy: 8 }, 2, null)).toEqual(num(54));
    expect(changed(num(100), "x", { kind: "move", dx: 30, dy: 8 }, 2, 32)).toEqual(num(128));
    // A whole-number field stays whole.
    expect(changed({ kind: "int", value: 7 }, "x", { kind: "move", dx: 1.4, dy: 0 }, 1, null)).toEqual({
      kind: "int",
      value: 8,
    });
  });

  it("sizes by a factor a side, never to nothing, and turns on fifteen degrees when snapping", () => {
    expect(changed(num(40), "w", { kind: "scale", fx: 1.5, fy: 3 }, 1, null)).toEqual(num(60));
    expect(changed(num(40), "h", { kind: "scale", fx: 1.5, fy: 3 }, 1, null)).toEqual(num(120));
    expect(changed(num(40), "w", { kind: "scale", fx: 0, fy: 1 }, 1, null)).toEqual(num(1));
    expect(changed(num(40), "w", { kind: "scale", fx: 1.5, fy: 1 }, 1, 32)).toEqual(num(64));
    expect(changed(num(10), "angle", { kind: "rotate", degrees: 27 }, 1, 32)).toEqual(num(2 * TURN_SNAP));
    expect(changed(num(10), "angle", { kind: "rotate", degrees: 27 }, 1, null)).toEqual(num(37));
  });
});

describe("a change by hand", () => {
  it("moves every picked thing from where it is, writes only what moved, and keeps each as a step", async () => {
    beginChange("move");
    expect(useTool.getState().busy).toBe(true);
    changeTo({ kind: "move", dx: 20, dy: 0 });
    await endChange(true);
    expect(world.writes).toEqual([
      [
        { entity: "a", component: "Transform", field: "x", value: num(110) },
        { entity: "b", component: "Transform", field: "x", value: num(20) },
      ],
    ]);
    expect(world.notes).toEqual([
      ["Transform", "x", num(110), num(100), "a"],
      ["Transform", "x", num(20), num(10), "b"],
    ]);
    expect(useTool.getState()).toMatchObject({ busy: false, ended: 1 });
  });

  it("begins nothing in a 3D game, where a drag across the picture is no move along x and y", async () => {
    const { useStudio } = await import("./store");
    const solid = [{ name: "Transform", fields: [{ name: "x" }, { name: "y" }, { name: "z" }] }];
    useStudio.setState({ components: solid as never });
    try {
      beginChange("move");
      expect(useTool.getState().busy).toBe(false);
      changeTo({ kind: "move", dx: 20, dy: 0 });
      await endChange(true);
      expect(world.writes).toEqual([]);
      expect(world.notes).toEqual([]);
    } finally {
      useStudio.setState({ components: [] });
    }
  });

  it("puts everything back when dropped, and notes nothing", async () => {
    beginChange("move");
    changeTo({ kind: "move", dx: 20, dy: -6 });
    await endChange(false);
    expect(world.writes.at(-1)).toEqual([
      { entity: "a", component: "Transform", field: "x", value: num(100) },
      { entity: "a", component: "Transform", field: "y", value: num(50) },
      { entity: "b", component: "Transform", field: "x", value: num(10) },
      { entity: "b", component: "Transform", field: "y", value: num(20) },
    ]);
    expect(world.notes).toEqual([]);
  });

  it("turns only what has a Rotation and sizes only what has a size of its own", async () => {
    world.things.a = thing(0, 0, [
      { component: "Rotation", fields: [{ name: "angle", value: num(0) }] },
      {
        component: "Sprite",
        fields: [
          { name: "w", value: num(0) },
          { name: "h", value: num(0) },
        ],
      },
    ]);
    // With the eye's Snap to the tiles on, in a game with tiles, a turn goes by 15 degrees.
    useEye.setState({ snap: true, maps: [{ w: 16, h: 16, x: 0, y: 0, layer: 0 }] });
    beginChange("rotate");
    changeTo({ kind: "rotate", degrees: 40 });
    await endChange(true);
    expect(world.writes).toEqual([[{ entity: "a", component: "Rotation", field: "angle", value: num(45) }]]);
    // Shift held turns it by 1.
    world.writes = [];
    beginChange("rotate");
    changeTo({ kind: "rotate", degrees: 40 }, true);
    await endChange(true);
    expect(world.writes).toEqual([[{ entity: "a", component: "Rotation", field: "angle", value: num(40) }]]);
    useEye.setState({ snap: true, maps: null });
    // A sprite drawn at its picture's own size has nothing to scale, and b has no size at all.
    world.writes = [];
    beginChange("scale");
    changeTo({ kind: "scale", fx: 2, fy: 2 });
    await endChange(true);
    expect(world.writes).toEqual([]);
  });
});

describe("a corner of the box a thing is drawn in, pulled", () => {
  const near = ({ fx, fy }: { fx: number; fy: number }) => [+fx.toFixed(3), +fy.toFixed(3)];

  it("grows an upright thing by how far its corner goes from the middle, each way by itself", () => {
    // The lower right corner of a box 36 by 36 on the screen, pulled 9 to the right: half as wide again.
    expect(near(grownBy([18, 18], [9, 0], 0))).toEqual([1.5, 1]);
    // The upper left one pulled in, down and to the right.
    expect(near(grownBy([-18, -18], [9, 4.5], 0))).toEqual([0.5, 0.75]);
    // Pulled past the middle it does not turn inside out.
    expect(near(grownBy([18, 18], [-40, 0], 0))).toEqual([0.02, 1]);
  });

  it("grows a turned thing along its own sides: its box stands upright, the thing does not", () => {
    // A board 200 by 10 turned a quarter: drawn in a box 10 wide and 200 tall. Its lower
    // corner pulled 50 down the screen makes the board half as long again and no thicker.
    expect(near(grownBy([5, 100], [0, 50], 90))).toEqual([1.5, 1]);
    // Pulled sideways it gets thicker, and no longer.
    expect(near(grownBy([5, 100], [5, 0], 90))).toEqual([1, 2]);
    // A square of 100 on its point: a corner of its box lies straight out from the middle of
    // one of its sides, so that way grows and the other does not.
    const half = 100 * Math.SQRT1_2;
    expect(near(grownBy([half, half], [half / 2, half / 2], 45))).toEqual([1, 1.5]);
  });
});
