import { beforeEach, describe, expect, it, vi } from "vitest";

/** The parts each `world.entities {with}` was asked for, and the things that have them. */
const engine = vi.hoisted(() => ({ asked: [] as string[], has: {} as Record<string, string[]> }));
vi.mock("@/platform/ipc", async (real) => ({
  ...(await real<typeof import("@/platform/ipc")>()),
  call: async (value: unknown) => value,
  commands: {
    engineRead: (method: string, params: string) => {
      expect(method).toBe("world.entities");
      const part = (JSON.parse(params) as { with: string[] }).with[0]!;
      engine.asked.push(part);
      const ids = Object.keys(engine.has).filter((id) => engine.has[id]!.includes(part));
      return JSON.stringify({ entities: ids.map((id) => ({ id })) });
    },
  },
}));

import { drawerOf, drawersOf } from "./drawers";

beforeEach(() => {
  engine.asked = [];
  engine.has = {};
});

describe("drawersOf", () => {
  it("reads a thing's drawing parts from the list when the engine names each thing's parts, asking nothing", async () => {
    const things = [
      { id: "1", parts: ["Transform", "Sprite", "Hero"] },
      { id: "2", parts: ["Transform", "Tilemap", "Collider"] },
      { id: "3", parts: ["Transform", "Camera"] },
      { id: "4", parts: ["Transform", "Mesh", "Collider"] },
    ];
    expect(await drawersOf(things)).toEqual({
      "1": ["Sprite"],
      "2": ["Tilemap", "Collider"],
      "4": ["Mesh", "Collider"],
    });
    expect(engine.asked).toEqual([]);
  });

  it("asks by the part when the list does not name the parts", async () => {
    engine.has = { a: ["Text"], b: ["Rect", "Collider"] };
    const drawers = await drawersOf([{ id: "a" }, { id: "b", parts: null }]);
    expect(drawers).toEqual({ a: ["Text"], b: ["Rect", "Collider"] });
    expect(engine.asked).toContain("Sprite");
  });

  it("asks nothing for a game with no things", async () => {
    expect(await drawersOf([])).toEqual({});
    expect(engine.asked).toEqual([]);
  });
});

describe("drawerOf", () => {
  it("names a flat part first, and a collider only in a 3D world", () => {
    expect(drawerOf(["Collider", "Sprite"], false)).toBe("Sprite");
    expect(drawerOf(["Collider"], false)).toBeUndefined();
    expect(drawerOf(["Collider"], true)).toBe("Collider");
  });
});
