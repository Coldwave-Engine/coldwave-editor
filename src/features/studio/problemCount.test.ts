import { describe, expect, it } from "vitest";
import { countProblems } from "./problemCount";

describe("the game's problem count", () => {
  it("counts a failing test as a problem, so no place says No problems while it fails", () => {
    expect(countProblems([], false)).toEqual({ errors: 0, warnings: 0 });
    expect(countProblems([], true)).toEqual({ errors: 1, warnings: 0 });
    expect(countProblems([{ error: true }, { error: false }, { error: false }], true)).toEqual({
      errors: 2,
      warnings: 2,
    });
  });
});
