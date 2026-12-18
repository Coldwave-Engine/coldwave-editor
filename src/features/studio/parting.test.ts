import { describe, expect, it } from "vitest";
import { firstApart, ghostsOf, placesOf } from "./parting";

const query = (things: [string, string | null, number, number][]) => ({
  entities: things.map(([id, name, x, y]) => ({ id, name, components: { Transform: { x, y } } })),
});

describe("where the two runs part", () => {
  it("reads the places world.query answers, a thing with no place left out", () => {
    const placed = placesOf({ entities: [...query([["e1", "ball", 1, 2]]).entities, { id: "e2", components: {} }] });
    expect([...placed.entries()]).toEqual([["e1", { name: "ball", x: 1, y: 2 }]]);
  });

  it("names the things that stand elsewhere in the kept game, the furthest apart first", () => {
    const now = placesOf(
      query([
        ["e1", "ball", 10, 0],
        ["e2", "hero", 5, 5],
        ["e3", null, 1, 1],
        ["e4", "new", 0, 0],
      ]),
    );
    const kept = placesOf(
      query([
        ["e1", "ball", 4, 0],
        ["e2", "hero", 5, 5.005],
        ["e3", null, 1, 3],
      ]),
    );
    expect(ghostsOf(now, kept)).toEqual([
      { id: "e1", name: "ball", dx: -6, dy: 0 },
      { id: "e3", name: "e3", dx: 0, dy: 2 },
    ]);
  });

  it("finds the first step two runs of a value differ, with both values", () => {
    const run = (f: (s: number) => number) => [358, 359, 360, 361, 362].map((step) => ({ step, value: f(step) }));
    expect(
      firstApart(
        run((s) => (s > 360 ? s : 0)),
        run(() => 0),
      ),
    ).toEqual({ step: 361, now: 361, was: 0 });
    expect(
      firstApart(
        run(() => 1),
        run(() => 1),
      ),
    ).toBeNull();
  });
});
