import { describe, expect, it } from "vitest";
import { coloursOf, inPalette, topColours } from "./palette";

describe("the game's own colours", () => {
  it("counts each opaque colour of a picture's pixels and leaves the clear ones out", () => {
    const data = new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 9, 9, 9, 0]);
    const counts = coloursOf(data);
    expect([...counts.entries()]).toEqual([
      ["#ff0000", 2],
      ["#00ff00", 1],
    ]);
    expect(topColours(counts, 1)).toEqual(["#ff0000"]);
  });

  it("says how many of a picture's colours are the game's", () => {
    expect(inPalette(["#ff0000", "#00ff00", "#0000ff"], ["#ff0000", "#0000ff"])).toEqual({ of: 3, ours: 2 });
  });
});
