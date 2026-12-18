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
      if (world.refuse !== null) throw { kind: "invalidInput", message: world.refuse };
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
import { beginSize, endSize, nudgeSize, sizeTo, SMALLEST } from "./size3d";
import * as store from "./store";

const useStudio = store.useStudio;
const depth = [{ name: "Transform", fields: [{ name: "x" }, { name: "y" }, { name: "z" }] }];
const gestures = () => new Set(world.noted.map((n) => n.slice(n.indexOf("("))));

beforeEach(() => {
  Object.assign(world, {
    at: { x: 0, y: 1, z: -4, qx: 0, qy: 0.25881904, qz: 0, qw: 0.9659258, sx: 1, sy: 2, sz: 0.5 },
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

describe("sizing a 3D thing along its own axes", () => {
  it("scales the one axis pulled at, written live, one step to undo when let go", async () => {
    expect(beginSize("y")).toBe(true);
    expect(useAxes.getState().pulling).toBe("y");
    sizeTo(1.2);
    sizeTo(1.5);
    await endSize(true);
    // Its scale along y was 2: half as much again is 3. The other two are as they were.
    expect(world.at).toMatchObject({ sx: 1, sy: 3, sz: 0.5 });
    expect(world.sets.every((s) => s.startsWith("Transform.sy="))).toBe(true);
    expect(world.noted).toEqual(["Transform.sy 2 -> 3 (alone)"]);
    expect(useAxes.getState().pulling).toBeNull();
  });

  it("scales all three together from the middle, each by the same share, undone as one", async () => {
    expect(beginSize("all")).toBe(true);
    expect(useAxes.getState().pulling).toBe("all");
    sizeTo(2);
    await endSize(true);
    expect(world.at).toMatchObject({ sx: 2, sy: 4, sz: 1 });
    expect(world.noted).toHaveLength(3);
    expect(gestures().size).toBe(1);
    expect([...gestures()][0]).toMatch(/^\(size \d+\)$/);
  });

  it("puts the scale back when the pull is dropped, with nothing to undo", async () => {
    beginSize("all");
    sizeTo(3);
    await endSize(false);
    expect(world.at).toMatchObject({ sx: 1, sy: 2, sz: 0.5 });
    expect(world.noted).toEqual([]);
  });

  it("does not turn a thing inside out or to nothing: a scale stops at the smallest", async () => {
    beginSize("x");
    sizeTo(-4);
    await endSize(true);
    expect(world.at.sx).toBe(SMALLEST);
  });

  it("says what the engine refuses beside that number, and keeps what it took", async () => {
    world.refuse = "E0416: no";
    beginSize("x");
    sizeTo(2);
    await endSize(true);
    expect(world.at.sx).toBe(1);
    expect(useStudio.getState().refused).toEqual({ field: "Transform.sx", message: "E0416: no" });
    expect(world.noted).toEqual([]);
  });

  it("steps the scale along the handle in hand with the arrow keys: a tenth, or one with Shift", async () => {
    useAxes.setState({ picked: "z" });
    await nudgeSize(1);
    expect(world.at.sz).toBe(0.6);
    await nudgeSize(10);
    expect(world.at.sz).toBe(1.6);
    await nudgeSize(-30);
    expect(world.at.sz).toBe(SMALLEST);
    useAxes.setState({ picked: null });
    world.sets = [];
    await nudgeSize(1);
    expect(world.sets).toEqual([]);
  });

  it("sizes nothing while the game plays, with several picked or in a 2D game", () => {
    useStudio.setState({ playing: true } as never);
    expect(beginSize("x")).toBe(false);
    useStudio.setState({ playing: false, also: ["e2.0"] } as never);
    expect(beginSize("x")).toBe(false);
    useStudio.setState({ also: [], components: [] } as never);
    expect(beginSize("all")).toBe(false);
  });
});
