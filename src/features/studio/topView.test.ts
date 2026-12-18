import { describe, expect, it } from "vitest";
import { poolsOf, topShows } from "./TopView";

describe("the Top view", () => {
  it("shows x across and z down, the far side (−z) at the top", () => {
    expect(topShows({ at: [2, 100, -1], ortho: 10 }, 1.5)).toEqual({ left: -5.5, right: 9.5, top: -6, bottom: 4 });
  });

  it("draws a pool for each light that reaches, where the world has it", () => {
    const said = {
      entities: [
        { id: "a", name: "lamp", components: { Light: { kind: "point", range: 4 }, Transform: { x: 1, z: 2 } } },
        { id: "b", name: null, components: { Light: { kind: "spot", range: 7 }, Transform: {} } },
        { id: "c", name: "sun", components: { Light: { kind: "directional", range: 9 } } },
        { id: "d", name: "dim", components: { Light: { kind: "point", range: 0 } } },
      ],
    };
    expect(poolsOf(said, new Map([["b", [-13.7, 2.6, 3]]]))).toEqual([
      { id: "a", name: "lamp", x: 1, z: 2, range: 4 },
      { id: "b", name: "b", x: -13.7, z: 3, range: 7 },
    ]);
  });
});
