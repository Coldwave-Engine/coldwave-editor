import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compose, frameOf, multiply, pulledLocal, spunLocal, turnAbout, type Frame } from "./frames3d";
import type { Quat, Vec3 } from "./project3d";

/** What engine r289 answered for the game of things under things (`real_arm.rs`). */
const ARM = JSON.parse(readFileSync("e2e/fixtures/studio/arm-3d-r556.json", "utf8")) as {
  step20: {
    values: Record<string, { component: string; fields: { name: string; value: { value: number } }[] }[]>;
    entities: { name: string | null; placed?: { at: number[]; turn: number[]; scale: number[] } | null }[];
  };
  moved: { to: number[]; entities: { name: string | null; placed?: { at: number[] } | null }[] };
};

const own = (name: string): Frame => frameOf(ARM.step20.values[name] as never)!;
const placed = (name: string) => ARM.step20.entities.find((e) => e.name === name)!.placed!;
const near = (got: readonly number[], want: readonly number[], places = 5) =>
  got.forEach((n, i) => expect(n, `${i} of ${String(got)} against ${String(want)}`).toBeCloseTo(want[i]!, places));
/** Two turns are one when their four numbers are the same, or all of them opposite. */
const sameTurn = (a: Quat, b: readonly number[]) =>
  expect(Math.abs(a[0] * b[0]! + a[1] * b[1]! + a[2] * b[2]! + a[3] * b[3]!)).toBeCloseTo(1, 5);

describe("a thing under another, in the world", () => {
  it("reads a thing's own frame from its Transform, and none from a thing without one", () => {
    expect(own("arm")).toEqual({
      at: [1, 1.5, -1],
      turn: [0.07402671, 0.3339129, 0.20338671, 0.9174182],
      scale: [2, 2, 2],
    });
    expect(frameOf([])).toBeNull();
  });

  it("is where the engine says: under a turned parent of one scale", () => {
    const hand = compose(own("arm"), own("hand"));
    near(hand.at, placed("hand").at);
    near(hand.scale, placed("hand").scale);
    sameTurn(hand.turn, placed("hand").turn);
  });

  it("is where the engine says two deep: a child of a child", () => {
    const tip = compose(compose(own("arm"), own("hand")), own("tip"));
    near(tip.at, placed("tip").at);
    near(tip.scale, placed("tip").scale);
    sameTurn(tip.turn, placed("tip").turn);
  });

  it("is where the engine says under a parent scaled unevenly and turned: each scale times the other, with no shear", () => {
    const knob = compose(own("plank"), own("knob"));
    near(knob.at, placed("knob").at);
    // 3 × 0.2, 0.5 × 1, 1 × 0.5: the engine multiplies the scales one by one.
    near(knob.scale, [0.6, 0.5, 0.5]);
    near(knob.scale, placed("knob").scale);
    sameTurn(knob.turn, placed("knob").turn);
  });

  it("is where the engine says after its own place is set", () => {
    const [x, y, z] = ARM.moved.to as [number, number, number];
    const hand = compose(own("arm"), { ...own("hand"), at: [x, y, z] });
    near(hand.at, ARM.moved.entities.find((e) => e.name === "hand")!.placed!.at);
  });

  it("turns a pull along a world axis into the child's own numbers: the child then stands that far along the axis", () => {
    for (const [parent, child] of [
      ["arm", "hand"],
      ["plank", "knob"],
    ] as const) {
      const before = compose(own(parent), own(child));
      for (const by of [
        [0.5, 0, 0],
        [0, -1.25, 0],
        [0, 0, 2],
      ] as Vec3[]) {
        const at = pulledLocal(own(parent), own(child).at, by);
        const after = compose(own(parent), { ...own(child), at });
        near(after.at, [before.at[0] + by[0], before.at[1] + by[1], before.at[2] + by[2]], 6);
      }
    }
    // Under no parent the numbers are the world's own.
    near(pulledLocal(null, [1, 2, 3], [0.5, 0, 0]), [1.5, 2, 3], 9);
  });

  it("turns a thing about a world axis: its own turn under the parent is the one that gives that turn in the world", () => {
    const about = turnAbout([0, 1, 0], 90);
    near(about, [0, Math.SQRT1_2, 0, Math.SQRT1_2], 9);
    const before = compose(own("arm"), own("hand")).turn;
    const turn = spunLocal(own("arm"), own("hand").turn, [0, 1, 0], 90);
    const after = compose(own("arm"), { ...own("hand"), turn }).turn;
    sameTurn(after, multiply(about, before));
    // And the place it stands at is not moved by turning it.
    near(compose(own("arm"), { ...own("hand"), turn }).at, placed("hand").at);
    // Under no parent it is the turn itself, before the thing's own.
    sameTurn(spunLocal(null, [0, 0, 0, 1], [0, 1, 0], 90), about);
  });
});
