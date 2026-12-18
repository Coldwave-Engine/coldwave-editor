import { describe, expect, it } from "vitest";
import type { StepDetail } from "./stepCost";
import { behindOf, REST } from "./behindSteps";

/** A step as r198 answers it with spans: the stages under "step", each script under "scripts". */
const step = (n: number, ms: number, flicker: number, hero: number, physics: number): StepDetail => ({
  step: n,
  ms,
  stopped: false,
  replayed: false,
  counters: null,
  spans: [
    { name: "step", ms, count: 1, parent: null, at: null },
    { name: "physics", ms: physics, count: 1, parent: 0, at: null },
    { name: "physics.solve", ms: physics / 2, count: 1, parent: 1, at: null },
    { name: "scripts", ms: flicker + hero, count: 1, parent: 0, at: null },
    { name: "script flicker.luau", ms: flicker, count: 1, parent: 3, at: null },
    { name: "step()", ms: flicker, count: 1, parent: 4, at: "flicker.luau:12" },
    { name: "script hero.luau", ms: hero, count: 1, parent: 3, at: null },
  ],
});

describe("why the game is behind", () => {
  it("cuts each step into its scripts, physics and the rest, and takes each part's median", () => {
    const said = behindOf([step(1, 24, 11, 1, 8), step(2, 25, 12, 1, 7), step(3, 23, 11, 1, 7)])!;
    expect(said.median).toBe(24);
    expect(said.parts.map((p) => [p.name, p.kind, p.ms])).toEqual([
      ["flicker.luau", "script", 11],
      ["hero.luau", "script", 1],
      ["physics", "physics", 7],
      [REST, "rest", 4],
    ]);
    expect([said.from, said.to, said.count]).toEqual([1, 3, 3]);
  });

  it("lists the worst steps with the part most of each one's time went to, and each script's share", () => {
    const said = behindOf([step(1, 20, 4, 1, 12), step(2, 31, 20, 1, 6), step(3, 22, 11, 1, 7)])!;
    expect(said.worst).toEqual([
      { step: 2, ms: 31, most: "flicker.luau" },
      { step: 3, ms: 22, most: "flicker.luau" },
      { step: 1, ms: 20, most: "physics" },
    ]);
    expect(said.shares.map((s) => [s.script, Math.round(s.share * 100)])).toEqual([
      ["flicker.luau", 48],
      ["hero.luau", 4],
    ]);
  });

  it("says nothing of steps whose spans are no longer kept, or that were only played again", () => {
    expect(behindOf([{ ...step(1, 24, 11, 1, 8), spans: null }])).toBeNull();
    expect(behindOf([{ ...step(1, 24, 11, 1, 8), replayed: true }])).toBeNull();
  });
});
