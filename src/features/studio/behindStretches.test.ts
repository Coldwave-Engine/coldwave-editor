import { describe, expect, it } from "vitest";
import { SPANS_AT_ONCE, stretches } from "./behindSteps";

describe("the steps behind are asked a stretch at a time", () => {
  it("never asks the spans of more steps than the engine gives at once", () => {
    // Ten seconds at sixty: 599 steps, as the walk asked them and the engine refused (E0413).
    const parts = stretches(2, 600);
    expect(parts.every((p) => p.to - p.from + 1 <= SPANS_AT_ONCE)).toBe(true);
    expect(parts[0]).toEqual({ from: 2, to: 121 });
    expect(parts.at(-1)).toEqual({ from: 482, to: 600 });
    expect(parts.reduce((n, p) => n + p.to - p.from + 1, 0)).toBe(599);
  });

  it("asks a short stretch once, and nothing when there is nothing", () => {
    expect(stretches(1, 30)).toEqual([{ from: 1, to: 30 }]);
    expect(stretches(5, 4)).toEqual([]);
  });
});
