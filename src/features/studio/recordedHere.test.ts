import { describe, expect, it } from "vitest";
import { recordedAt } from "./recordedHere";
import type { Stretch } from "./watch";

const differs = {
  thing: "ball",
  component: "Transform",
  field: "x",
  now: "316.7",
  was: "317.4",
  step: 362,
  more: 0,
  until: null as number | null | undefined,
};
/** A stretch of one step, as the run as accepted gives it. */
const one = (step: number, value: number) =>
  ({ from: step, to: step, min: value, max: value, last: value }) as unknown as Stretch;
const at = (step: number, field = "x", thing: string | null = "ball") => ({
  thing,
  component: "Transform",
  field,
  step,
});

describe("what the recording has under a failing test's value", () => {
  it("is the run as accepted at the step on the rail, as a field shows a number", () => {
    expect(recordedAt(differs, [one(384, 331)], at(384))).toBe("331.0");
    expect(recordedAt(differs, [one(380, 330.25)], at(380))).toBe("330.25");
  });

  it("at the first step that differs, is the engine's own word when the run says none there", () => {
    expect(recordedAt(differs, [], at(362))).toBe("317.4");
  });

  it("is said only for the thing and field the engine named, over the steps the run differs at", () => {
    expect(recordedAt(differs, [one(384, 331)], at(384, "y"))).toBeNull();
    expect(recordedAt(differs, [one(384, 331)], at(384, "x", "hero"))).toBeNull();
    expect(recordedAt(differs, [one(300, 300)], at(300))).toBeNull();
    expect(recordedAt({ ...differs, until: 370 }, [one(384, 331)], at(384))).toBeNull();
    expect(recordedAt(null, [one(384, 331)], at(384))).toBeNull();
  });
});
