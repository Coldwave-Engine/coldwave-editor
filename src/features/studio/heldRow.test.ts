import { describe, expect, it } from "vitest";
import type { EngineTest } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { failedAt, heldByTests } from "./ExportView";

const test = (over: Partial<EngineTest>): EngineTest => ({
  passed: false,
  runs: 4,
  failed: 1,
  each: [],
  run: "game.toml",
  own: true,
  line: "step 131 has world checksum 0a1b2c3d4e5f6071, and `replay` says 17ad4c834b971183",
  said: "",
  step: 131,
  problem: null,
  ...over,
});
/** The engine named no step, only the stretch between two checkpoints it first differs in. */
const STRETCH = { step: null, stretch: { from: 0, to: 256 } };
const say = (t: EngineTest) => heldByTests(t, tx as never);

describe("the row of an export a failing test holds", () => {
  it("says the test, where the game has one", () => {
    expect(say(test({ runs: 1 }))).toBe("Not exported: the test fails at step 131");
    expect(say(test({ runs: 1, ...STRETCH }))).toBe("Not exported: the test fails between step 0 and step 256");
    expect(say(test({ runs: 1, step: null, stretch: null }))).toBe("Not exported: the test fails");
  });

  it("counts the tests, and says where the first goes another way", () => {
    expect(say(test({}))).toBe("Not exported: 1 of 4 tests fails at step 131");
    expect(say(test({ failed: 3 }))).toBe("Not exported: 3 of 4 tests fail, the first at step 131");
    expect(say(test({ ...STRETCH }))).toBe("Not exported: 1 of 4 tests fails between step 0 and step 256");
    expect(say(test({ failed: 3, ...STRETCH }))).toBe(
      "Not exported: 3 of 4 tests fail, the first between step 0 and step 256",
    );
    expect(say(test({ step: null, stretch: null }))).toBe("Not exported: 1 of 4 tests fails");
    expect(say(test({ failed: 3, step: null, stretch: null }))).toBe("Not exported: 3 of 4 tests fail");
  });

  it("goes to the step, or to a stretch's start; nowhere when the engine names neither", () => {
    expect(failedAt(test({}))).toEqual({ step: 131 });
    expect(failedAt(test({ ...STRETCH }))).toEqual({ from: 0, to: 256 });
    expect(failedAt(test({ step: null, stretch: null }))).toBeNull();
  });
});
