import { describe, expect, it } from "vitest";
import type { EngineCopy, EngineLanding, EngineTest } from "@/bindings";
import { gameRecords } from "./keepNotes";

const NOW = 1_700_000_000_000;

describe("the engine's records kept for the landing", () => {
  it("are the line's landings and holds, the copies' last tests, and the game's test failing since", () => {
    const log = [
      {
        n: 3,
        copy: "claude",
        who: "Claude",
        verdict: "landed",
        line: "landed: crate heavier",
        at: 1_699_999_000,
        files: [{ path: "ball.luau" }],
      },
      {
        n: 4,
        copy: "codex",
        who: "Codex",
        verdict: "held",
        line: "held: slime.luau differs at step 220",
        at: 1_699_999_500,
        first: [{ part: "slime", step: 220 }],
      },
    ] as EngineLanding[];
    const copies = [
      {
        copy: "gemini",
        who: "Gemini",
        test: { passes: true, n: 2, line: "3 of 3 pass" },
        last_change: { n: 2 },
        files: [{ path: "lift.luau" }],
      },
      { copy: "old", who: "Old", test: { passes: false, n: 1 }, last_change: { n: 5 } },
    ] as EngineCopy[];
    const test = {
      passed: false,
      runs: 3,
      failed: 1,
      step: 131,
      line: "ball.x is 131.5",
      run: "game.toml",
    } as EngineTest;
    const records = gameRecords(copies, log, test, [], NOW);
    expect(records.map((r) => [r.kind, r.verdict ?? null, r.who, r.step])).toEqual([
      ["verdict", "proved", "Gemini", null],
      ["failingSince", null, null, 131],
      ["verdict", "held", "Codex", 220],
      ["landed", null, "Claude", null],
    ]);
    // A test older than its copy's last change is not a verdict on it now.
    expect(records.some((r) => r.copy === "old")).toBe(false);
    // Seen again later, what was already recorded keeps the time it was first seen.
    const again = gameRecords(copies, log, test, records, NOW + 60_000);
    expect(again.find((r) => r.kind === "failingSince")!.at).toBe(NOW);
    expect(again.find((r) => r.copy === "gemini")!.at).toBe(NOW);
  });
});
