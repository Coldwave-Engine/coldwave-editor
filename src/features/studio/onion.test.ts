import { describe, expect, it } from "vitest";
import { frameBefore, stepShowing, stepsAFrame } from "./onion";

describe("the onion skin's frame before", () => {
  it("is the frame before, the last of a loop before its first, none before a once clip's first", () => {
    expect(frameBefore(2, 6, true)).toBe(1);
    expect(frameBefore(0, 6, true)).toBe(5);
    expect(frameBefore(0, 3, false)).toBeNull();
    expect(frameBefore(0, 1, true)).toBeNull();
    expect(frameBefore(7, 6, true)).toBeNull();
  });

  it("was last up at the latest step before now that showed it", () => {
    const values = [70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80].map((step) => ({
      step,
      value: Math.floor((step - 29) / 6) % 6,
    }));
    expect(stepShowing(values, 1, 80)).toBe(76);
    expect(stepShowing(values, 4, 80)).toBeNull();
  });

  it("lasts as many steps as a frame at its speed takes, 1 at least", () => {
    expect(stepsAFrame(10)).toBe(6);
    expect(stepsAFrame(12)).toBe(5);
    expect(stepsAFrame(240)).toBe(1);
  });
});
