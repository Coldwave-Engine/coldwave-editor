import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ said: [] as Record<string, unknown>[] | null }));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: { engineBoxes: async () => world.said },
}));

import { drawnIn, outlinedByCollider } from "./boxes";

const frame = { width: 960, height: 540 };
/** The engine's own answers for the car game at step 20 (r185): the ground passes the camera. */
const ground = { entity: "e4.0", x: -177395.641, y: 144.694, w: 326505.766, h: 17675.285, fills: false };
const car = { entity: "e1.0", x: 377.663, y: 197.856, w: 186.565, h: 106.245, fills: false };

beforeEach(() => {
  world.said = [];
});

describe("where things are drawn", () => {
  it("cuts a 3D thing's box at the picture's edges, and counts one that passes them as filling it", async () => {
    world.said = [
      { ...ground, kind: "Collider", layer: 0 },
      { ...car, kind: "Collider", layer: 0 },
    ];
    const [first, second] = await drawnIn(frame);
    // From the picture's left edge to its right, and from where the ground begins to its foot.
    expect(first).toMatchObject({ id: "e4.0", x: 480, w: 960, fills: true, projected: true });
    expect(first!.y + first!.h / 2).toBeCloseTo(540 - 144.694, 3);
    expect(first!.y - first!.h / 2).toBeCloseTo(0, 6);
    // One inside the picture keeps the box the engine gave it.
    expect(second).toMatchObject({ id: "e1.0", fills: false, projected: true });
    expect([second!.w, second!.h].map((n) => +n.toFixed(3))).toEqual([186.565, 106.245]);
    expect(second!.x).toBeCloseTo(377.663 + 186.565 / 2, 6);
  });

  it("leaves out a 3D thing whose box is wholly past the picture, and cuts no 2D box", async () => {
    world.said = [
      { entity: "e9.0", x: 1200, y: 20, w: 50, h: 50, fills: false, kind: "Mesh", layer: 0 },
      { entity: "e2.0", x: -200, y: 20, w: 2000, h: 50, fills: false, kind: "Sprite", layer: 1 },
    ];
    const all = await drawnIn(frame);
    expect(all.map((b) => b.id)).toEqual(["e2.0"]);
    expect(all[0]).toMatchObject({ w: 2000, fills: false });
    expect(all[0]!.projected).toBeUndefined();
  });

  it("says which boxes the collider's own outline stands for", () => {
    const box = { id: "a", x: 0, y: 0, w: 1, h: 1, fills: false };
    expect(outlinedByCollider({ ...box, kind: "Collider", projected: true })).toBe(true);
    expect(outlinedByCollider({ ...box, kind: "Mesh", projected: true })).toBe(false);
    expect(outlinedByCollider({ ...box, kind: "Sprite" })).toBe(false);
    expect(outlinedByCollider(box)).toBe(false);
  });
});
