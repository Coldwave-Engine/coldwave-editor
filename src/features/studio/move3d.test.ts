import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  /** The picked thing's place as the engine has it. */
  at: { x: 0.5, y: 1, z: -2, qx: 0, qy: 0, qz: 0, qw: 1, sx: 1, sy: 1, sz: 1 } as Record<string, number>,
  sets: [] as string[],
  /** The engine's words for the next set, when it refuses it. */
  refuse: null as string | null,
  noted: [] as string[],
  parent: "",
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    // The engine is told one field at a time, and refuses in its own words.
    engineSet: async (_entity: string, component: string, field: string, value: { value: number }) => {
      world.sets.push(`${component}.${field}=${value.value}`);
      if (world.refuse !== null) throw { kind: "invalidInput", message: world.refuse };
      world.at[field] = value.value;
    },
    // A thing's parts: the picked one's are the store's; an arm turned a quarter about y and twice as large.
    engineEntity: async (id: string) =>
      id === "arm"
        ? [
            {
              component: "Transform",
              fields: Object.entries({
                x: 10,
                y: 0,
                z: 0,
                qx: 0,
                qy: Math.SQRT1_2,
                qz: 0,
                qw: Math.SQRT1_2,
                sx: 2,
                sy: 2,
                sz: 2,
              }).map(([name, value]) => ({ name, value: { kind: "number", value } })),
            },
          ]
        : [],
  },
}));

vi.mock("./tweaks", () => ({
  noteTweak: (component: string, field: string, value: { value: number }, before: { value: number }) =>
    world.noted.push(`${component}.${field} ${before.value} -> ${value.value}`),
}));

vi.mock("./store", async (original) => {
  const real = await original<typeof import("./store")>();
  const values = () => [
    {
      component: "Transform",
      fields: Object.entries(world.at).map(([name, value]) => ({ name, value: { kind: "number", value } })),
    },
    ...(world.parent
      ? [{ component: "Parent", fields: [{ name: "of", value: { kind: "text", value: world.parent } }] }]
      : []),
  ];
  return {
    ...real,
    values,
    // As the store's own with nothing to write: the values are read again.
    setFields: async () => {
      real.useStudio.setState({ values: values() as never });
      return true;
    },
  };
});

import {
  beginPull,
  endPull,
  nudgeAlong,
  placeNow,
  pullTo,
  readParent,
  resetMove3d,
  STEP,
  useAxes,
  whyNoArrows,
} from "./move3d";
import * as store from "./store";

const useStudio = store.useStudio;
const depth = [{ name: "Transform", fields: [{ name: "x" }, { name: "y" }, { name: "z" }] }];

beforeEach(() => {
  Object.assign(world, {
    at: { x: 0.5, y: 1, z: -2, qx: 0, qy: 0, qz: 0, qw: 1, sx: 1, sy: 1, sz: 1 },
    sets: [],
    refuse: null,
    noted: [],
    parent: "",
  });
  resetMove3d();
  useStudio.setState({
    phase: "ready",
    playing: false,
    selection: "e1.0",
    entities: [
      { id: "e1.0", name: "hand", parent: null },
      { id: "arm", name: "arm", parent: null },
    ],
    also: [],
    components: depth,
    refused: null,
    values: (store as unknown as { values: () => never }).values(),
  } as never);
});

describe("moving a 3D thing along one of the world's axes", () => {
  it("follows the pull through the engine, and is one step to undo when let go", async () => {
    expect(beginPull("x")).toBe(true);
    expect(useAxes.getState().pulling).toBe("x");
    pullTo(0.25);
    pullTo(0.8);
    await endPull(true);
    // The last place asked for is the one that stands; the y and the z were never written.
    expect(world.sets.at(-1)).toBe("Transform.x=1.3");
    expect(world.sets.every((set) => set.startsWith("Transform.x="))).toBe(true);
    expect(world.noted).toEqual(["Transform.x 0.5 -> 1.3"]);
    expect(useAxes.getState().pulling).toBeNull();
  });

  it("puts the thing back when the pull is dropped, with nothing to undo", async () => {
    beginPull("z");
    pullTo(-3);
    await endPull(false);
    expect(world.sets).toEqual(["Transform.z=-5", "Transform.z=-2"]);
    expect(world.at.z).toBe(-2);
    expect(world.noted).toEqual([]);
  });

  it("writes nothing for a pull that went nowhere", async () => {
    beginPull("y");
    await endPull(true);
    expect(world.sets).toEqual([]);
    expect(world.noted).toEqual([]);
  });

  it("keeps the engine's words when it refuses, and notes no step for what it did not take", async () => {
    world.refuse = 'E0416: field "Transform.x" holds a number';
    beginPull("x");
    pullTo(2);
    await endPull(true);
    expect(useStudio.getState().refused).toEqual({ field: "Transform.x", message: world.refuse });
    expect(world.at.x).toBe(0.5);
    expect(world.noted).toEqual([]);
  });

  it("steps along the axis in hand with the arrow keys: a tenth, or one with Shift, each a step to undo", async () => {
    useAxes.setState({ picked: "y" });
    await nudgeAlong(1);
    await nudgeAlong(-10);
    expect(STEP).toBe(0.1);
    expect(world.sets).toEqual(["Transform.y=1.1", "Transform.y=0.1"]);
    expect(world.noted).toEqual(["Transform.y 1 -> 1.1", "Transform.y 1.1 -> 0.1"]);
    // The arrow under the pointer comes before the one picked by its letter; with none, nothing moves.
    useAxes.setState({ hover: "x" });
    await nudgeAlong(1);
    expect(world.sets.at(-1)).toBe("Transform.x=0.6");
    useAxes.setState({ hover: null, picked: null });
    world.sets = [];
    await nudgeAlong(1);
    expect(world.sets).toEqual([]);
  });

  it("moves a thing under another along the world's axis: its own three numbers, one step to undo together", async () => {
    world.parent = "arm";
    useStudio.setState({
      entities: [
        { id: "e1.0", name: "hand", parent: "arm" },
        { id: "arm", name: "arm", parent: null },
      ],
      values: (store as unknown as { values: () => never }).values(),
    } as never);
    await readParent();
    expect(whyNoArrows()).toBeNull();
    // The arm is at x 10, turned a quarter about y, twice as large: the hand's own z points along the world's x.
    const [x, y, z] = placeNow()!;
    expect([x, y, z].map((n) => +n.toFixed(6))).toEqual([6, 2, -1]);
    expect(beginPull("x")).toBe(true);
    pullTo(1);
    await endPull(true);
    // A unit along the world's x is half a unit along the hand's own z, the other way round the turn.
    expect(world.at).toMatchObject({ x: 0.5, y: 1, z: -1.5 });
    expect(world.sets).toEqual(["Transform.z=-1.5"]);
    expect(placeNow()!.map((n) => +n.toFixed(6))).toEqual([7, 2, -1]);
    expect(world.noted).toEqual(["Transform.z -2 -> -1.5"]);
  });

  it("has no arrows for a thing under one whose place is not known, in a 2D game, with several picked or while playing", async () => {
    expect(whyNoArrows()).toBeNull();
    world.parent = "gone";
    useStudio.setState({
      entities: [{ id: "e1.0", name: "hand", parent: "gone" }],
      values: (store as unknown as { values: () => never }).values(),
    } as never);
    await readParent();
    expect(whyNoArrows()).toBe("parent");
    expect(beginPull("x")).toBe(false);
    world.parent = "";
    useStudio.setState({
      entities: [{ id: "e1.0", name: "hand", parent: null }],
      values: (store as unknown as { values: () => never }).values(),
      playing: true,
    } as never);
    await readParent();
    expect(beginPull("x")).toBe(false);
    useStudio.setState({ playing: false, components: [] } as never);
    expect(beginPull("x")).toBe(false);
    useStudio.setState({ components: depth, also: ["e2.0"] } as never);
    expect(beginPull("x")).toBe(false);
  });

  it("moves along the thing's own axis when the handles are its own: turned a quarter about y, its x is the world's -z", async () => {
    Object.assign(world.at, { qy: Math.SQRT1_2, qw: Math.SQRT1_2 });
    useStudio.setState({ values: (store as unknown as { values: () => never }).values() } as never);
    useAxes.setState({ own: true });
    expect(beginPull("x")).toBe(true);
    pullTo(1);
    await endPull(true);
    expect(world.at).toMatchObject({ x: 0.5, y: 1, z: -3 });
    expect(world.noted).toEqual(["Transform.z -2 -> -3"]);
  });

  it("moves across a plane, or across the screen: the place asked for in the world, its numbers one step to undo", async () => {
    expect(beginPull("xz")).toBe(true);
    expect(useAxes.getState().pulling).toBe("xz");
    pullTo([0.5, 0, -0.25]);
    await endPull(true);
    expect(world.at).toMatchObject({ x: 1, y: 1, z: -2.25 });
    expect(world.noted).toEqual(["Transform.x 0.5 -> 1", "Transform.z -2 -> -2.25"]);
    world.noted = [];
    expect(beginPull("view")).toBe(true);
    pullTo([0.1, 0.2, 0.3]);
    await endPull(false);
    expect(world.at).toMatchObject({ x: 1, y: 1, z: -2.25 });
    expect(world.noted).toEqual([]);
    // A number along an axis is no place across a plane, and the other way round.
    beginPull("xy");
    pullTo(3);
    await endPull(true);
    expect(world.at).toMatchObject({ x: 1, y: 1, z: -2.25 });
  });
});
