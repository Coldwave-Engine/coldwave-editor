import { describe, expect, it } from "vitest";
import { baseline, keptText, stateRows, type StateSaid } from "./scriptState";

/** `script.state` as the pinned engine answers: keys by name, a table with keys 1 to n as a list. */
const at = (step: number, score: number, dir: number): StateSaid => ({
  step,
  states: {
    "demo.luau": {
      best: { at: 0, name: "none" },
      score,
      seen: [3, 5],
      slimes: { slime_1: { dir: 1, home: 45 }, slime_2: { dir, home: 300 } },
    },
    "idle.luau": {},
  },
});

const lines = (said: StateSaid, before: StateSaid | null, open: Record<string, boolean> = {}) =>
  stateRows("demo.luau", said.states["demo.luau"]!, before ? before.states["demo.luau"] : undefined, open).map(
    (row) => `${"  ".repeat(row.depth)}${row.key} ${row.value}${row.changed ? " *" : ""}`,
  );

describe("what a script keeps, a line a key", () => {
  it("writes a value as a script would", () => {
    expect(keptText("up")).toBe('"up"');
    expect(keptText(-12.5)).toBe("−12.5");
    expect(keptText(0.5000000260770321)).toBe("0.5");
    expect(keptText(true)).toBe("true");
    expect(keptText([3, 5])).toBe("{ 3, 5 }");
    expect(keptText({ dir: -1, home: 300 })).toBe("{ dir = −1, home = 300 }");
    expect(keptText({})).toBe("{}");
  });

  it("says how many keys a table holds, and opens it in place", () => {
    expect(lines(at(0, 0, 1), null)).toEqual(["best { 2 }", "score 0", "seen { 2 }", "slimes { 2 }"]);
    const open = { "demo.luau\u0000slimes": true, "demo.luau\u0000seen": true };
    expect(lines(at(0, 0, 1), null, open)).toEqual([
      "best { 2 }",
      "score 0",
      "seen { 2 }",
      "  1 3",
      "  2 5",
      "slimes { 2 }",
      "  slime_1 { dir = 1, home = 45 }",
      "  slime_2 { dir = 1, home = 300 }",
    ]);
  });

  it("marks what differs from the answer before, a table by what is inside it", () => {
    const open = { "demo.luau\u0000slimes": true };
    expect(lines(at(4, 1, -1), at(3, 0, 1), open)).toEqual([
      "best { 2 }",
      "score 1 *",
      "seen { 2 }",
      "slimes { 2 } *",
      "  slime_1 { dir = 1, home = 45 }",
      "  slime_2 { dir = −1, home = 300 } *",
    ]);
    // With no answer before, nothing is marked.
    expect(lines(at(4, 1, -1), null).some((line) => line.endsWith("*"))).toBe(false);
  });

  it("marks every key of a script the answer before did not have", () => {
    const rows = stateRows("new.luau", { n: 1 }, null, {});
    expect(rows.map((row) => row.changed)).toEqual([true]);
  });
});

describe("what a new answer is told against", () => {
  const a = at(3, 0, 1);
  const b = at(4, 1, 1);
  it("is the answer before it, when that was of an earlier step", () => {
    expect(baseline(a, null, b)).toBe(a);
    expect(baseline(null, null, b)).toBeNull();
  });
  it("stays what it was when the same step is read again", () => {
    expect(baseline(b, a, at(4, 1, 1))).toBe(a);
  });
  it("is nothing after going back: only what came before that step would be one", () => {
    expect(baseline(b, a, at(2, 0, 1))).toBeNull();
  });
});
