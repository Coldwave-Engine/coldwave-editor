import { describe, expect, it } from "vitest";
import { valueAt } from "./TestRunsLane";
import {
  countsOf,
  decidedFiles,
  diffLines,
  firstLine,
  linesToRead,
  MOST_CELLS,
  nameAt,
  thingsOnTrial,
  verdictFor,
} from "./trialFiles";

const said = (lines: ReturnType<typeof diffLines>) => lines?.map((l) => `${l.line}${l.sign}${l.text}`);

describe("the lines of a file on trial", () => {
  it("are the lines taken out and put in, each with its number in its own text, out before in", () => {
    const before = 'local x = 1\nset(ball, "x", x + vx)\nreturn x\n';
    const after = 'local x = 1\nif x >= 320 then vx = -vx end\nset(ball, "x", clamp(x + vx))\nreturn x\n';
    expect(said(diffLines(before, after))).toEqual([
      '2−set(ball, "x", x + vx)',
      "2+if x >= 320 then vx = -vx end",
      '3+set(ball, "x", clamp(x + vx))',
    ]);
  });

  it("count as the host counts them", () => {
    const count = (a: string, b: string) => {
      const lines = diffLines(a, b)!;
      return [lines.filter((l) => l.sign === "+").length, lines.filter((l) => l.sign === "−").length];
    };
    expect(count("", "")).toEqual([0, 0]);
    expect(count("", "a\nb\n")).toEqual([2, 0]);
    expect(count("a\nb\n", "")).toEqual([0, 2]);
    expect(count("a\nb\nc\n", "a\nB\nc\n")).toEqual([1, 1]);
    expect(count("a\nc\n", "a\nb\nc\n")).toEqual([1, 0]);
    expect(count("a\nb\nc\nd\n", "b\nd\ne\nf\n")).toEqual([2, 2]);
    expect(count("x\ny\nx\ny\n", "y\nx\ny\nx\n")).toEqual([1, 1]);
    // The end of a line is not the line.
    expect(count("a\r\nb\r\n", "a\nb\n")).toEqual([0, 0]);
  });

  it("are every line of a file that was not there, or is not there now", () => {
    expect(said(diffLines(null, "a\nb\n"))).toEqual(["1+a", "2+b"]);
    expect(said(diffLines("a\nb", null))).toEqual(["1−a", "2−b"]);
  });

  it("are not shown for two texts too different to compare at once", () => {
    const side = Math.ceil(Math.sqrt(MOST_CELLS)) + 1;
    expect(diffLines("a\n".repeat(side), "b\n".repeat(side))).toBeNull();
    // The same long text with one line more is compared: only what differs is.
    expect(said(diffLines("a\n".repeat(side), `${"a\n".repeat(side)}b\n`))).toEqual([`${side + 1}+b`]);
  });

  it("say a file's counts only when the host counted them, and its first line once read", () => {
    const counts = {
      "demo.luau": { path: "demo.luau", kind: "changed" as const, added: 2, removed: 1 },
      "art/hero.png": { path: "art/hero.png", kind: "changed" as const, added: null, removed: null },
    };
    expect(countsOf(counts, "demo.luau")).toBe("+2 −1");
    expect(countsOf(counts, "art/hero.png")).toBeNull();
    expect(countsOf(counts, "other.luau")).toBeNull();
    expect(firstLine(undefined)).toBeNull();
    expect(firstLine({ problem: "E0001" })).toBeNull();
    expect(firstLine({ said: {} as never, lines: [{ line: 14, sign: "−", text: "x" }] })).toBe(14);
  });

  it("are named in the bar at the first that differs once read, and bare before or without any", () => {
    const lines = {
      "src/ball.luau": diffLines("a\nb\n", "a\nc\n"),
      "room1.toml": [],
      "big.toml": null,
    };
    expect(nameAt("src/ball.luau", lines)).toBe("ball.luau:2");
    expect(nameAt("room1.toml", lines)).toBe("room1.toml");
    expect(nameAt("big.toml", lines)).toBe("big.toml");
    expect(nameAt("art/hero.png", lines)).toBe("hero.png");
  });

  it("are read only for files the host counted: a long generated file is never read, and named bare", () => {
    const listed = [
      { path: "ball.luau", kind: "changed" as const, added: 2, removed: 1 },
      { path: "gen/level.json", kind: "changed" as const, added: null, removed: null },
      { path: "art/hero.png", kind: "changed" as const, added: null, removed: null },
    ];
    expect(linesToRead(listed).map((c) => c.path)).toEqual(["ball.luau"]);
    expect(nameAt("gen/level.json", {})).toBe("level.json");
    // Counted, but more lines differ than are compared here: no lines, the bare name.
    const wide = Array.from({ length: 2_001 }, (_, i) => `a${i}`).join("\n");
    const other = Array.from({ length: 2_001 }, (_, i) => `b${i}`).join("\n");
    expect(diffLines(wide, other)).toBeNull();
    expect(nameAt("gen/big.toml", { "gen/big.toml": diffLines(wide, other) })).toBe("big.toml");
  });

  it("are a thing's when they stand in what its scene file writes of it, from its line to the next thing's", () => {
    const things = [
      { id: "e1.0", name: "ground", file: "demo.toml", line: 1 },
      { id: "e2.0", name: "crate", file: "demo.toml", line: 4 },
      { id: "e3.0", name: "lamp", file: "demo.toml", line: 8 },
      { id: "e4.0", name: "made", file: null, line: null },
      { id: "e5.0", name: "far", file: "other.toml", line: 1 },
    ];
    const before = "[ground]\nw = 1\n\n[crate]\nw = 2\n\n[lamp]\nreach = 3\nold = 1\n";
    const after = "[ground]\nw = 1\n\n[crate]\nw = 2\nBody = 1\n\n[lamp]\nreach = 3\n";
    // A line put in under the crate; a line taken out at the lamp's end.
    expect(thingsOnTrial(things, { "demo.toml": diffLines(before, after) })).toEqual(new Set(["e2.0", "e3.0"]));
    // A file whose lines are not known marks nothing.
    expect(thingsOnTrial(things, { "demo.toml": null })).toEqual(new Set());
    expect(thingsOnTrial(things, {})).toEqual(new Set());
  });

  it("decided by themselves are read from the host's list of steps above the one the change came on, whoever pressed", () => {
    const n = (step: number, kind: string, files: string[], fromTop: number, undone = false) => ({
      step,
      kind,
      files,
      undone,
      fromTop,
    });
    const on = ["c.toml"];
    // The next undo first. Put back and then kept: kept. A step undone decides nothing; a value's step is no decision.
    const said = [
      n(5, "kept", ["a.luau"], 0),
      n(4, "value", ["x.toml"], 1),
      n(3, "putBack", ["b.luau"], 2),
      n(2, "putBack", ["a.luau"], 3),
      n(1, "kept", ["old.luau"], 4),
      n(6, "putBack", ["c.toml"], 0, true),
      n(7, "kept", ["d.luau"], 1, true),
    ];
    expect(decidedFiles(said, 1, on)).toEqual([
      { path: "a.luau", kind: "kept" },
      { path: "b.luau", kind: "putBack" },
    ]);
    expect(decidedFiles(said, 0, on).map((f) => f.path)).toEqual(["a.luau", "b.luau", "old.luau"]);
    // A file decided and on trial again (brought back by hand) is a row on trial, not a decided one.
    expect(decidedFiles(said, 0, ["a.luau"]).map((f) => f.path)).toEqual(["b.luau", "old.luau"]);
  });

  it("the test's line goes under the file the engine names, and a passing run under every file", () => {
    const test = (over: object) =>
      ({
        passed: false,
        own: true,
        run: "game.toml",
        runs: 1,
        failed: 1,
        steps: 600,
        step: 1362,
        line: "ball.x is 316.7 and was 317.4",
        said: "",
        ...over,
      }) as never;
    const said =
      "the run first differs at step 1362: ball.x is 316.7 and was 317.4; last written by script ball.luau:15 in step.";
    const differs = verdictFor(test({ said }), "ball.luau", "game.toml");
    expect(differs).toMatchObject({ passes: false, what: "ball.x is 316.7 and was 317.4", by: "ball.luau:15" });
    expect(verdictFor(test({ said }), "scripts/ball.luau", "game.toml")?.passes).toBe(false);
    expect(verdictFor(test({ said }), "room1.toml", "game.toml")).toBeNull();
    // No writer named: which file moved the run is not known.
    expect(verdictFor(test({ said: "the run first differs at step 1362." }), "ball.luau", "game.toml")).toBeNull();
    expect(verdictFor(test({ passed: true, failed: 0 }), "room1.toml", "game.toml")).toEqual({ passes: true });
    // Told of another game's run, the own one passed. Nothing recorded, or no test yet: nothing is said.
    expect(verdictFor(test({ own: false, run: "other.toml" }), "room1.toml", "game.toml")).toEqual({ passes: true });
    expect(
      verdictFor(
        test({ passed: true, failed: 0, line: "nothing to replay: game.toml has no replay" }),
        "room1.toml",
        "game.toml",
      ),
    ).toBeNull();
    expect(verdictFor(null, "room1.toml", "game.toml")).toBeNull();
  });

  it("of the compared value: what a run holds at a step is said only where its stretch holds one value", () => {
    const run = [
      { from: 0, to: 79, min: 120, max: 120, last: 120 },
      { from: 80, to: 80, min: 131.5, max: 131.5, last: 131.5 },
      { from: 81, to: 120, min: 132, max: 180, last: 180 },
    ];
    expect(valueAt(run, 40)).toBe(120);
    expect(valueAt(run, 80)).toBe(131.5);
    expect(valueAt(run, 100)).toBeNull();
    expect(valueAt(run, 500)).toBeNull();
  });
});
