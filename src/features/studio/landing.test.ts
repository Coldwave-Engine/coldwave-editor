import { describe, expect, it } from "vitest";
import type { EngineCopy, EngineLanding, EngineTestStage } from "@/bindings";
import recorded from "../../../e2e/fixtures/studio/copies-r556.json";
import {
  cellsOf,
  changedWords,
  entryCells,
  headWords,
  isToday,
  linesWords,
  runningCells,
  STAGES,
  todaysEntries,
  verdictWords,
  waitingOf,
} from "./landing";

/** The engine's own answers (r289), as copies-r556.json recorded them. */
const answer = (method: string, nth = 0) =>
  recorded.steps.filter((s) => s.method === method)[nth]!.answer as Record<string, unknown>;
const landed = answer("copy.land", 0) as { test: { stages: EngineTestStage[] } };
const held = answer("copy.land", 1) as { test: { stages: EngineTestStage[] } };
const log = (answer("copy.landed", 2) as { entries: EngineLanding[] }).entries;
const states = (cells: { state: string }[]) => cells.map((c) => c.state).join(" ");

describe("the seven cells", () => {
  it("read the engine's six stages, leaving only budget empty", () => {
    expect(landed.test.stages.map((s) => s.name)).toEqual(STAGES);
    expect(states(cellsOf(landed.test.stages))).toBe("ok ok ok ok ok ok none");
    expect(cellsOf(landed.test.stages)[0]!.line).toBe("the change loads");
  });

  it("of a change held: passed up to the stage that failed, the rest not run", () => {
    expect(states(cellsOf(held.test.stages))).toBe("ok no none none none none none");
    expect(cellsOf(held.test.stages)[2]!.line).toBeNull();
  });

  it("of a stage the engine left out or did not reach are not run, never passed", () => {
    expect(states(cellsOf([{ name: "loads", passes: true }]))).toBe("ok none none none none none none");
    expect(states(cellsOf(undefined))).toBe("none none none none none none none");
  });

  it("of a change landing now: the first under way", () => {
    expect(states(runningCells())).toBe("run none none none none none none");
  });

  it("of the log: recorded stages show even when this editor did not hear the landing", () => {
    const [first, second] = log;
    expect(first!.verdict).toBe("landed");
    expect(states(entryCells(first!, undefined))).toBe("ok ok ok ok ok ok none");
    expect(second!.verdict).toBe("held");
    expect(states(entryCells(second!, undefined))).toBe("ok no none none none none none");
    expect(states(entryCells(second!, held.test.stages))).toBe("ok no none none none none none");
    // The log's stages take precedence over what this editor heard.
    expect(states(entryCells({ ...second!, stages: landed.test.stages }, held.test.stages))).toBe(
      "ok ok ok ok ok ok none",
    );
  });
});

describe("the head and the rows", () => {
  it("says the last landing and how many landed or were held today", () => {
    const now = new Date(log[0]!.at! * 1000);
    expect(isToday(log[0]!.at, now)).toBe(true);
    expect(isToday(log[0]!.at! - 86_400, now)).toBe(false);
    expect(isToday(null, now)).toBe(false);
    expect(todaysEntries(log, now).map((e) => e.n)).toEqual([2, 1]);
    expect(headWords(1, 2)).toBe("r 1 · 2 today");
  });

  it("writes a log entry's files by their lines, and a copy's with the lines added and taken out", () => {
    expect(linesWords(log[0]!.files)).toBe("demo.toml:45 +1 −1");
    expect(linesWords([{ path: "a.luau", from: 3, to: 5 }, { path: "b.toml" }])).toBe("a.luau:3–5, b.toml");
    // An engine whose log counts them (after r198): the frame's "ball.luau:14 +2 −1".
    expect(linesWords([{ path: "ball.luau", from: 14, to: 15, added: 2, removed: 1 }])).toBe("ball.luau:14–15 +2 −1");
    expect(changedWords([{ path: "ball.luau", line: 14, added: 2, removed: 1 }])).toBe("ball.luau:14 +2 −1");
  });

  it("ends a row with who landed it, why it was held, or that it was taken back", () => {
    expect(verdictWords(log[0]!)).toEqual({ word: "landed: you kept it", state: "landed" });
    expect(verdictWords({ ...log[0]!, by: "itself" }).word).toBe("landed by itself");
    expect(verdictWords({ ...log[0]!, undone: true })).toEqual({ word: "taken back", state: "undone" });
    expect(verdictWords({ ...log[0]!, change: null, undone: null }).word).toBe("landed in an earlier session");
    const words = verdictWords(log[1]!);
    expect(words.state).toBe("held");
    expect(words.word).toMatch(/^held: note_5\.Rect\.w is 16\.0/);
  });

  it("counts the copies with a change not landed, for the tab", () => {
    const copies = (answer("copy.list", 0) as { copies: EngineCopy[] }).copies;
    expect(waitingOf(copies)).toBe(copies.filter((c) => c.files?.length).length);
    expect(waitingOf(null)).toBe(0);
  });
});
