import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { workByLine, workWords } from "./lineWork";

/** What `profile.flame` answers of the first 2D game's steps 61 to 120 (the profiler's build, r342), as recorded. */
const { flame } = JSON.parse(readFileSync("e2e/fixtures/studio/code-intel-r336.json", "utf8")) as {
  flame: { said: { work: { name: string; own: number; lines?: { at: string; own: number }[] }[] } };
};

describe("each line's script work", () => {
  it("is the work the engine's samples put on the line, a step, summed over every stack it is in", () => {
    const lines = workByLine(flame.said.work, "demo.luau");
    expect(Object.fromEntries(lines)).toEqual({ 18: 51, 20: 17, 49: 17 });
    // Another script's lines are not this one's.
    expect(workByLine(flame.said.work, "other.luau").size).toBe(0);
  });

  it("is a node's own work at its name's line where the engine gives no lines", () => {
    const lines = workByLine(
      [
        { name: "kit.luau:4", own: 12 },
        { name: "kit.luau:4", own: 3, lines: [] },
      ],
      "kit.luau",
    );
    expect(lines.get(4)).toBe(15);
  });

  it("is said on the line's number with its share of the script's", () => {
    expect(workWords(18, 51, 85, "demo.luau", 61, 120)).toBe(
      "Line 18: 51 units of script work a step over steps 61 to 120, 60% of demo.luau's",
    );
  });
});
