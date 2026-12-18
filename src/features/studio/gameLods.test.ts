import { describe, expect, it } from "vitest";
import { tablesOf } from "./gameSaid";

describe("r289's [lods] and [poses], as the project file writes them", () => {
  // The reference's own example tables (frost reference, r289).
  const text = [
    "[poses]",
    'walk = { seconds = 1.0, events = [{ at = 0.25, name = "step" }, { at = 0.75, name = "step" }] }',
    "idle = { seconds = 2.5, loop = false }",
    "",
    "[lods]",
    "sizes = [0.25, 0.08]",
    "far = 120",
    "band = 0.10 # either way of a size",
  ].join("\n");

  it("reads [lods] as written, a comment left out", () => {
    const tables = tablesOf(text);
    expect(tables.lods).toEqual({ sizes: "[0.25, 0.08]", band: "0.10", far: "120" });
    expect(tables.lines.lods).toBe(5);
  });

  it("reads each pose's length and whether it goes round (left out: it does)", () => {
    expect(tablesOf(text).poses).toEqual([
      { name: "walk", seconds: "1.0", loop: true, line: 2 },
      { name: "idle", seconds: "2.5", loop: false, line: 3 },
    ]);
  });

  it("has neither for a game whose project file writes neither", () => {
    const tables = tablesOf("[window]\nsize = [960, 540]\n");
    expect([tables.lods, tables.poses]).toEqual([null, null]);
  });
});
