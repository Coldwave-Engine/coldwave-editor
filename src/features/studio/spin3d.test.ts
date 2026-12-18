import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  at: {} as Record<string, number>,
  sets: [] as string[],
  refuse: null as string | null,
  noted: [] as string[],
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineSet: async (_entity: string, component: string, field: string, value: { value: number }) => {
      world.sets.push(`${component}.${field}=${value.value}`);
      if (world.refuse !== null && field === "qw") throw { kind: "invalidInput", message: world.refuse };
      world.at[field] = value.value;
    },
    engineEntity: async () => [],
  },
}));

vi.mock("./tweaks", () => ({
  noteTweak: (
    component: string,
    field: string,
    value: { value: number },
    before: { value: number },
    _of?: string,
    gesture?: string,
  ) => world.noted.push(`${component}.${field} ${before.value} -> ${value.value} (${gesture ?? "alone"})`),
}));

vi.mock("./store", async (original) => {
  const real = await original<typeof import("./store")>();
  const values = () => [
    {
      component: "Transform",
      fields: Object.entries(world.at).map(([name, value]) => ({ name, value: { kind: "number", value } })),
    },
  ];
  return {
    ...real,
    values,
    setFields: async () => {
      real.useStudio.setState({ values: values() as never });
      return true;
    },
  };
});

import { resetMove3d, useAxes } from "./move3d";
import { beginSpin, endSpin, nudgeSpin, spinTo } from "./spin3d";
import * as store from "./store";
import { anglesOf } from "./turn3d";
import { turnNow } from "./turnEdit";

const useStudio = store.useStudio;
const depth = [{ name: "Transform", fields: [{ name: "x" }, { name: "y" }, { name: "z" }] }];
const angles = () => {
  const { x, y, z } = anglesOf(turnNow()!);
  return [x, y, z].map((n) => Math.round(n * 100) / 100 + 0);
};

beforeEach(() => {
  Object.assign(world, {
    at: { x: 0, y: 1, z: -4, qx: 0, qy: 0.25881904, qz: 0, qw: 0.9659258, sx: 1, sy: 1, sz: 1 },
    sets: [],
    refuse: null,
    noted: [],
  });
  resetMove3d();
  useStudio.setState({
    phase: "ready",
    playing: false,
    selection: "e1.0",
    entities: [{ id: "e1.0", name: "gate", parent: null }],
    also: [],
    components: depth,
    refused: null,
    values: (store as unknown as { values: () => never }).values(),
  } as never);
});

describe("turning a 3D thing about one of the world's axes", () => {
  it("follows the pull through the engine as its four numbers, and is one step to undo when let go", async () => {
    // The gate is turned 30 about y: 45 more about the world's y is 75.
    expect(angles()).toEqual([0, 30, 0]);
    expect(beginSpin("y")).toBe(true);
    expect(useAxes.getState().pulling).toBe("y");
    spinTo(20);
    spinTo(45);
    await endSpin(true);
    expect(angles()).toEqual([0, 75, 0]);
    // Of the four, the two that change are written, each to seven places, and noted as one gesture.
    expect(world.at).toMatchObject({ qx: 0, qy: 0.6087614, qz: 0, qw: 0.7933533 });
    expect(world.noted).toHaveLength(2);
    expect(world.noted[0]).toMatch(/^Transform\.qy 0\.25881904 -> 0\.6087614 \(turn \d+\)$/);
    expect(new Set(world.noted.map((n) => n.slice(n.indexOf("(")))).size).toBe(1);
    expect(useAxes.getState().pulling).toBeNull();
  });

  it("turns about the world's axis, not the thing's own: a quarter about x of a thing already turned about y", async () => {
    beginSpin("x");
    spinTo(90);
    await endSpin(true);
    // The world's x turned the thing's own axes with it: what was its yaw of 30 is now a roll.
    const q = turnNow()!;
    const want = [
      Math.SQRT1_2 * 0.9659258,
      Math.SQRT1_2 * 0.25881904,
      Math.SQRT1_2 * 0.25881904,
      Math.SQRT1_2 * 0.9659258,
    ];
    q.forEach((n, i) => expect(n).toBeCloseTo(want[i]!, 6));
  });

  it("puts the turn back when the pull is dropped, with nothing to undo", async () => {
    beginSpin("z");
    spinTo(60);
    await endSpin(false);
    expect(world.at).toMatchObject({ qx: 0, qy: 0.25881904, qz: 0, qw: 0.9659258 });
    expect(world.noted).toEqual([]);
  });

  it("is not half a turn when the engine refuses one of the four: all go back, its words stay", async () => {
    world.refuse = "E0416: no";
    beginSpin("y");
    spinTo(45);
    await endSpin(true);
    expect(world.at).toMatchObject({ qy: 0.25881904, qw: 0.9659258 });
    expect(useStudio.getState().refused).toEqual({ field: "Transform.turn", message: "E0416: no" });
    expect(world.noted).toEqual([]);
  });

  it("steps about the ring in hand with the arrow keys: a degree, or fifteen with Shift, each one step to undo", async () => {
    useAxes.setState({ picked: "y" });
    await nudgeSpin(1);
    expect(angles()).toEqual([0, 31, 0]);
    await nudgeSpin(-10);
    expect(angles()).toEqual([0, 16, 0]);
    expect(new Set(world.noted.map((n) => n.slice(n.indexOf("(")))).size).toBe(2);
    useAxes.setState({ picked: null });
    world.sets = [];
    await nudgeSpin(1);
    expect(world.sets).toEqual([]);
  });

  it("turns about the thing's own axis when the handles are its own: its turn, and then the turn about that axis", async () => {
    useAxes.setState({ own: true });
    beginSpin("x");
    spinTo(90);
    await endSpin(true);
    // 30 about y and then a quarter about its own x: the two as one, the own one first.
    const q = turnNow()!;
    const want = [
      0.9659258 * Math.SQRT1_2,
      0.25881904 * Math.SQRT1_2,
      -0.25881904 * Math.SQRT1_2,
      0.9659258 * Math.SQRT1_2,
    ];
    q.forEach((n, i) => expect(n).toBeCloseTo(want[i]!, 6));
  });
});
