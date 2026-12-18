import { describe, expect, it } from "vitest";
import type { Pause } from "./pause";
import { functionStart, namesOf, stopValueLines } from "./stopValues";
import { stopsBefore } from "./stopsSeen";

const value = (name: string, v: string) => ({ name, value: v, full: v, ref: null, entries: null, changed: false });

const LINES = [
  "local SPEED = 14",
  "local function patrol(slime: Entity, dt: number)",
  "    local s: Kept = state.slimes[slime]",
  '    local x: number = get(slime, "Transform", "x")',
  "    local reach = tuning.slime_range / 2",
  "    if math.abs(x - s.home) >= reach then",
  "        s.dir = -1",
  "    end",
  "end",
];

const pause = (line: number, step = 257): Pause => ({
  reason: "breakpoint",
  error: null,
  code: null,
  frames: [{ name: "patrol", file: "/g/slime.luau", script: "slime.luau", line }],
  frame: 0,
  values: [
    value("slime", "slime_1"),
    value("dt", "0.0167"),
    value("s", "table"),
    value("x", "29.8"),
    value("reach", "15"),
  ],
  waiting: [],
  step,
  entity: "e3.0",
});

describe("values beside the lines at a stop (code frame 2)", () => {
  it("reads the names a line gives a value to", () => {
    expect(namesOf("local function patrol(slime: Entity, dt: number)")).toEqual(["slime", "dt"]);
    expect(namesOf("    local x, y = 1, 2")).toEqual(["x", "y"]);
    expect(namesOf("    vy -= 9")).toEqual(["vy"]);
    expect(namesOf("    if x == 1 then")).toEqual([]);
  });

  it("finds the stopped function's head", () => {
    expect(functionStart(LINES, 6, "patrol")).toBe(2);
    expect(functionStart(LINES, 6, "other")).toBeNull();
  });

  it("says each name's value at the line that made it, from the head to the stop", () => {
    const lines = stopValueLines(pause(6), "/g/slime.luau", LINES);
    expect([...lines]).toEqual([
      [2, "slime = slime_1   dt = 0.0167"],
      [3, "s = table"],
      [4, "x = 29.8"],
      [5, "reach = 15"],
    ]);
    expect(stopValueLines(pause(6), "/g/other.luau", LINES).size).toBe(0);
  });

  it("lists the earlier stops at the same line, latest first", () => {
    const seen = [
      { file: "/g/slime.luau", line: 6, step: 86, entity: "e3.0" },
      { file: "/g/slime.luau", line: 7, step: 90, entity: "e3.0" },
      { file: "/g/slime.luau", line: 6, step: 140, entity: "e4.0" },
      { file: "/g/slime.luau", line: 6, step: 257, entity: "e3.0" },
    ];
    expect(stopsBefore(pause(6), seen).map((s) => s.step)).toEqual([140, 86]);
  });
});
