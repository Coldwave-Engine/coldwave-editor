import { describe, expect, it } from "vitest";
import { countsWords, hunkCounts, hunksOf, numberChange } from "./trialDiff";
import { diffLines } from "./trialFiles";

/** The places `after` differs from `before`, each a list of lines. */
const lineHunks = (before: string[], after: string[]) =>
  hunksOf(diffLines(before.map((l) => `${l}\n`).join(""), after.map((l) => `${l}\n`).join("")));
const linesOf = (text: string) => text.split("\n").slice(0, -1);

const BEFORE = ["a", "b", "if x > 320 then vx = -vx end", "c", "d"].join("\n") + "\n";
const AFTER = ["a", "b", "if x > 316 then", "  vx = -vx * bounce", "c", "d"].join("\n") + "\n";

describe("the lines of a change on trial", () => {
  it("finds the one place two lines took the place of one", () => {
    const hunks = lineHunks(linesOf(BEFORE), linesOf(AFTER));
    expect(hunks).toEqual([{ at: 3, added: 2, was: 3, removed: ["if x > 320 then vx = -vx end"] }]);
    expect(hunkCounts(hunks)).toEqual({ added: 2, removed: 1 });
  });

  it("keeps places apart, each with the line it stands at in the text now and in the kept text", () => {
    const hunks = lineHunks(["one", "two", "three", "four", "five"], ["one", "three", "four", "4.5", "five", "six"]);
    expect(hunks).toEqual([
      { at: 2, added: 0, was: 2, removed: ["two"] },
      { at: 4, added: 1, was: 5, removed: [] },
      { at: 6, added: 1, was: 6, removed: [] },
    ]);
  });

  it("counts the fewest lines put in and taken out", () => {
    // A moved line is one taken out and one put in, never more.
    expect(hunkCounts(lineHunks(["a", "b", "c", "d"], ["b", "c", "d", "a"]))).toEqual({ added: 1, removed: 1 });
    expect(hunkCounts(lineHunks(["x", "a", "b"], ["a", "y", "b", "z"]))).toEqual({ added: 2, removed: 1 });
  });

  it("is every line put in for a file that was not there, and nothing for the same text", () => {
    expect(lineHunks([], ["a", "b"])).toEqual([{ at: 1, added: 2, was: 1, removed: [] }]);
    expect(lineHunks(["a", "b"], [])).toEqual([{ at: 1, added: 0, was: 1, removed: ["a", "b"] }]);
    expect(lineHunks(["a"], ["a"])).toEqual([]);
  });

  it("says nothing rather than something wrong for two texts too far apart to compare", () => {
    const long = (word: string) => Array.from({ length: 3000 }, (_, i) => `${word} ${i}`);
    expect(lineHunks(long("old"), long("new"))).toEqual([]);
  });

  it("writes the counts as the frame does: a side with no lines is left out, and no counts is no words", () => {
    expect(countsWords({ added: 2, removed: 1 })).toBe("+2 −1");
    expect(countsWords({ added: 2, removed: 0 })).toBe("+2");
    expect(countsWords({ added: 0, removed: 4 })).toBe("−4");
    expect(countsWords({ added: null, removed: null })).toBeNull();
  });
});

describe("the one number a line was changed in", () => {
  it("says the number before and after when the two lines differ in that alone", () => {
    expect(numberChange("    run_speed = 240, -- sideways", "    run_speed = 300, -- sideways")).toEqual({
      before: "240",
      after: "300",
    });
    expect(numberChange("local G = -9.8", "local G = -12.5")).toEqual({ before: "-9.8", after: "-12.5" });
    expect(numberChange("clamp(x, 0, 320)", "clamp(x, 8, 320)")).toEqual({ before: "0", after: "8" });
  });
  it("says nothing of any other change", () => {
    expect(numberChange("x = 1", "y = 2")).toBeNull();
    expect(numberChange("clamp(x, 0, 320)", "clamp(x, 8, 312)")).toBeNull();
    expect(numberChange("x = 1", "x = 1 + 2")).toBeNull();
    expect(numberChange("x = speed", "x = pace")).toBeNull();
    expect(numberChange("x = 1", "x = 1")).toBeNull();
    // A digit inside a name is not a number of the line.
    expect(numberChange("local vec2 = a", "local vec3 = a")).toBeNull();
  });
});
