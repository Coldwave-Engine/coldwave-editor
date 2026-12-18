import { describe, expect, it } from "vitest";
import { measured, measureSays, snapEnd, tagPlace } from "./Measure";

describe("Measure", () => {
  it("says the length and the legs in the game's pixels, up as the world's y grows", () => {
    expect(measureSays({ x: 100, y: 62 }, { x: 164, y: 100 })).toEqual({ length: 74, across: 64, up: 38 });
    expect(measureSays({ x: 164, y: 100 }, { x: 100, y: 62 })).toEqual({ length: 74, across: 64, up: -38 });
  });

  it("says one decimal when an end is not on a pixel", () => {
    expect(measureSays({ x: 0, y: 0 }, { x: 37.5, y: 0 })).toEqual({ length: 37.5, across: 37.5, up: 0 });
  });

  it("holds the line level or upright with Shift, whichever way it leans more", () => {
    expect(measured({ x: 0, y: 0 }, { x: 40, y: 10 }, true)).toEqual({ x: 40, y: 0 });
    expect(measured({ x: 0, y: 0 }, { x: 10, y: 40 }, true)).toEqual({ x: 0, y: 40 });
    expect(measured({ x: 0, y: 0 }, { x: 10, y: 40 }, false)).toEqual({ x: 10, y: 40 });
  });

  it("lands an end on a thing's edge within 4 screen pixels, else on the grid while snapping, else a whole pixel", () => {
    // A box 20 wide and 10 high about (100, 50): edges at x 90 and 110, y 45 and 55. Two screen pixels a game pixel.
    const box = [{ x: 100, y: 50, w: 20, h: 10 }];
    expect(snapEnd({ x: 111.4, y: 52.2 }, box, 2, null)).toEqual({ x: 110, y: 52 });
    expect(snapEnd({ x: 100.3, y: 56.6 }, box, 2, null)).toEqual({ x: 100, y: 55 });
    // Three game pixels off is six on the screen: out of reach.
    expect(snapEnd({ x: 113, y: 52 }, box, 2, null)).toEqual({ x: 113, y: 52 });
    // Beside the box's span only: far above it, its sides do not take the end.
    expect(snapEnd({ x: 110.5, y: 90 }, box, 2, null)).toEqual({ x: 111, y: 90 });
    expect(snapEnd({ x: 121, y: 90 }, box, 2, 16)).toEqual({ x: 128, y: 96 });
  });

  it("puts the tag right of the middle, left when a name tag is there, else past the name tag", () => {
    const tag = { w: 120, h: 18 };
    const layer = { w: 800, h: 600 };
    expect(tagPlace({ x: 100, y: 100 }, tag, layer, [])).toEqual({ left: 108, top: 91 });
    const name = { left: 100, top: 85, right: 180, bottom: 103 };
    expect(tagPlace({ x: 300, y: 100 }, tag, layer, [{ ...name, left: 300, right: 380 }])).toEqual({
      left: 172,
      top: 91,
    });
    // A name tag on both sides: under it.
    const wide = { left: 0, top: 85, right: 600, bottom: 103 };
    expect(tagPlace({ x: 300, y: 100 }, tag, layer, [wide])).toEqual({ left: 308, top: 107 });
    // No room on the right at the layer's edge: the left.
    expect(tagPlace({ x: 780, y: 100 }, tag, layer, [])).toEqual({ left: 652, top: 91 });
  });
});
