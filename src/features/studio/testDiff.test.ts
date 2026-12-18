import { describe, expect, it } from "vitest";
import type { EngineTest } from "@/bindings";
import { testFinding } from "./gameTest";
import { valueText, withRecording, type RecordedDiff } from "./testDiff";

/** As r289 says a run it can only place between two checkpoints, nothing accepted and no git. */
const STRETCH = {
  passed: false,
  runs: 1,
  failed: 1,
  run: "the_run.toml",
  own: true,
  said: "the game first goes another way between step 256 and step 512",
  line: "the game first goes another way between step 256 and step 512",
  step: null,
  steps: 600,
  stretch: { from: 256, to: 512 },
  reason: "No earlier game is kept to play beside this one.",
  problem: null,
} as unknown as EngineTest;

/** game.diff's answer for the frame's ball (testbase 8804d226). */
const BALL: RecordedDiff = {
  step: 362,
  entity: "ball",
  component: "Transform",
  field: "x",
  recorded: 317.4,
  now: 316.7,
  file: "ball.luau",
  line: 15,
  what: "ball.Transform.x is 316.7 and was 317.4",
  more: 1,
};

describe("a failing test named from its recording", () => {
  it("puts the step, the value and the line into the test's answer, told against the recording", () => {
    const named = withRecording(STRETCH, BALL)!;
    expect(named.step).toBe(362);
    expect(named.against).toBe("recording");
    expect(named.stretch).toBeNull();
    expect(testFinding(named.line)).toEqual({
      thing: "ball",
      component: "Transform",
      field: "x",
      now: "316.7",
      was: "317.4",
    });
    expect(named.said).toContain("(1 more value differ)");
    expect(named.problem).toMatchObject({ file: "ball.luau", line: 14, entity: "ball" });
  });

  it("names nothing when the engine names no step or no field: the stretch stands", () => {
    expect(withRecording(STRETCH, null)).toBeNull();
    expect(withRecording(STRETCH, { ...BALL, field: null, what: "the world differs" })).toBeNull();
  });

  it("writes values as the engine's test words do", () => {
    expect(valueText(320)).toBe("320.0");
    expect(valueText(316.68)).toBe("316.7");
    expect(valueText(null)).toBe("absent");
    expect(valueText(true)).toBe("true");
  });
});
