import { describe, expect, it } from "vitest";
import type { EngineTest } from "@/bindings";
import { ownUnrecorded, recordedCount, unrecorded } from "./testRecorded";

const NONE = "nothing to replay (no `replay` in the project)";
const test = (p: Partial<EngineTest>): EngineTest =>
  ({
    passed: true,
    runs: 1,
    failed: 0,
    run: "game.toml",
    own: true,
    line: "",
    said: "",
    step: null,
    problem: null,
    ...p,
  }) as EngineTest;

describe("a project file with no recording", () => {
  it("played nothing, and is in no count of what passes", () => {
    expect(unrecorded({ passed: true, line: NONE })).toBe(true);
    expect(unrecorded({ passed: true, line: "2124 steps, 2 shots the same" })).toBe(false);
    const alone = test({ run: "game3d.toml", line: NONE, each: [{ run: "game3d.toml", passed: true, line: NONE }] });
    expect(recordedCount(alone)).toEqual({ played: 0, passing: 0 });
    expect(ownUnrecorded(alone, "game3d.toml")).toBe(true);
    // Beside a recorded run that fails, it is still no pass, and the game's own is the one without.
    const beside = test({
      passed: false,
      runs: 2,
      failed: 1,
      run: "pong2.toml",
      own: false,
      line: "at step 3: x",
      each: [
        { run: "game.toml", passed: true, line: NONE },
        { run: "pong2.toml", passed: false, line: "at step 3: x" },
      ],
    });
    expect(recordedCount(beside)).toEqual({ played: 1, passing: 0 });
    expect(ownUnrecorded(beside, "game.toml")).toBe(true);
    // An engine that lists no runs: the test's own line says it.
    expect(recordedCount(test({ line: NONE }))).toEqual({ played: 0, passing: 0 });
    expect(recordedCount(test({ line: "120 steps" }))).toEqual({ played: 1, passing: 1 });
  });

  it("is known by the engine's own state for it, whatever its words are", () => {
    // r182 on: the run's state is no_replay, read by the door as noReplay; no wording is needed.
    const run = { run: "game.toml", passed: true, line: "", noReplay: true };
    expect(unrecorded(run)).toBe(true);
    expect(unrecorded({ passed: true, line: "120 steps", noReplay: false })).toBe(false);
    const alone = test({ line: "", noReplay: 1, each: [run] });
    expect(recordedCount(alone)).toEqual({ played: 0, passing: 0 });
    expect(ownUnrecorded(alone, "game.toml")).toBe(true);
    // Beside a recorded run that passes: one played, one passes, and the own one is the one without.
    const beside = test({
      runs: 2,
      noReplay: 1,
      run: "game.toml",
      each: [run, { run: "pad.toml", passed: true, line: "120 steps", noReplay: false }],
    });
    expect(recordedCount(beside)).toEqual({ played: 1, passing: 1 });
    expect(ownUnrecorded(beside, "game.toml")).toBe(true);
    // The count alone, from a test that lists no runs.
    expect(recordedCount(test({ line: "", noReplay: 1 }))).toEqual({ played: 0, passing: 0 });
  });
});
