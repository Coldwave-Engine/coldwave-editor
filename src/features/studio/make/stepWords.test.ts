import { expect, it } from "vitest";
import { stepCost, stepName, stepTime } from "./stepWords";
it("uses the file's own name and preserves quoted cost words", () => {
  expect(stepName("art/long walk.png")).toBe("long walk.png");
  expect(stepCost({ service: "saved service", cost: "$0.04" })).toBe("$0.04");
  expect(stepCost({ service: "stub", cost: "0.00 · stub" })).toBe("no cost");
  expect(stepCost({ service: "stub" })).toBe("no cost");
  expect(stepCost({})).toBe("—");
});
it("formats recorded kept times without inventing one for a missing or invalid time", () => {
  expect(stepTime({ kept: "@1795773600" })).toBe(stepTime({ kept: "2026-11-27T10:00:00Z" }));
  expect(stepTime({})).toBe("—");
  expect(stepTime({ made: "2026-11-27T10:00:00Z" })).toBe("—");
  expect(stepTime({ kept: "unsaid" })).toBe("—");
});
