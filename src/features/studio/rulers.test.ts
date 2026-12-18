import { describe, expect, it } from "vitest";
import { rulerMarks, wholeNumbers } from "./Rulers";

describe("the rulers' marks", () => {
  it("marks the world as the frame does: a mark 24 to 32 pixels apart, powers of two, a number every fourth", () => {
    // 320 world units over 640 pixels: 2 pixels a unit, so a mark every 16 units (32 px), a number every 64.
    const { minor, major } = rulerMarks(0, 320, 640);
    expect(major.map((m) => m.label)).toEqual(["0", "64", "128", "192", "256", "320"]);
    expect(major[1]!.at).toBe(128);
    expect(minor.slice(0, 3)).toEqual([32, 64, 96]);
    // The walker's Ballast fitted at 85%: a mark every 32 units, about 27 px; a number every 128.
    const fitted = rulerMarks(0, 480, 480 * 0.85);
    expect(fitted.major.map((m) => m.label)).toEqual(["0", "128", "256", "384"]);
    // At three times its size: every 8 units, 24 px.
    expect(rulerMarks(0, 100, 300).minor[0]).toBe(24);
  });

  it("counts upwards for y, which runs down the screen", () => {
    // The top of the ruler shows 180 and its foot 0, over 360 pixels.
    const { major } = rulerMarks(180, 0, 360);
    expect(major[0]).toEqual({ at: 360, label: "0" });
    expect(major.at(-1)!.label).toBe("128");
    expect(major.at(-1)!.at).toBeCloseTo(104);
  });

  it("draws nothing for a ruler of no length or no span", () => {
    expect(rulerMarks(0, 0, 100)).toEqual({ minor: [], major: [] });
    expect(rulerMarks(0, 10, 0)).toEqual({ minor: [], major: [] });
  });

  it("leaves out a number that would be cut at either end of its ruler, never drawing half of it", () => {
    const major = [
      { at: 10, label: "-64" },
      { at: 200, label: "0" },
      { at: 395, label: "64" },
    ];
    // Down the side a number ends 3 above its mark: "-64" at 10 would start above the ruler.
    expect(wholeNumbers(major, 400, "side").map((m) => m.label)).toEqual(["0", "64"]);
    // Along the top it starts 3 after its mark: "64" at 395 would run past the end.
    expect(wholeNumbers(major, 400, "top").map((m) => m.label)).toEqual(["-64", "0"]);
  });
});
