import { describe, expect, it } from "vitest";
import { cellByGaps, cutCells, drawnCells, pitchOf, rowsByGaps } from "./gameFiles";

/** A sheet `width` by `height` with the rectangles given drawn opaque, four bytes a pixel. */
function sheet(width: number, height: number, drawn: [x: number, y: number, w: number, h: number][]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (const [x0, y0, w, h] of drawn)
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) rgba[(y * width + x) * 4 + 3] = 255;
  return rgba;
}

describe("a sheet's cells, found by the gaps", () => {
  it("splits rows where a whole row is clear", () => {
    expect(
      rowsByGaps(
        sheet(4, 7, [
          [0, 1, 2, 2],
          [1, 5, 1, 2],
        ]),
        4,
        7,
      ),
    ).toEqual([
      { y: 1, h: 2 },
      { y: 5, h: 2 },
    ]);
  });

  it("takes the widest step that gives each frame a cell of its own", () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ at: i * 16 + 2, size: 12 }));
    expect(pitchOf(96, six)).toBe(16);
    expect(pitchOf(96, [{ at: 3, size: 38 }])).toBe(96);
    // A frame across where a cell's edge would be: only the whole fits.
    expect(
      pitchOf(32, [
        { at: 0, size: 6 },
        { at: 14, size: 7 },
      ]),
    ).toBe(32);
  });

  it("the frame's spitter: a strip of six, 16 × 16, six drawn", () => {
    const rgba = sheet(
      96,
      16,
      Array.from({ length: 6 }, (_, i) => [i * 16 + 1, 2, 14, 13] as [number, number, number, number]),
    );
    const cell = cellByGaps(rgba, 96, 16);
    expect(cell).toEqual({ w: 16, h: 16, found: true });
    expect(drawnCells(rgba, 96, cutCells(96, 16, cell))).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("a grid of two rows with an empty cell: 16 × 16, four across, seven drawn", () => {
    const at = [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ];
    const rgba = sheet(
      64,
      32,
      at.map(([c, r]) => [c! * 16 + 2, r! * 16 + 2, 12, 12] as [number, number, number, number]),
    );
    const cell = cellByGaps(rgba, 64, 32);
    expect(cell).toEqual({ w: 16, h: 16, found: true });
    const cells = cutCells(64, 32, cell);
    expect(cells).toHaveLength(8);
    expect(drawnCells(rgba, 64, cells)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("frames that touch: nothing found, the sheet is one cell until the person says its size", () => {
    const rgba = sheet(32, 16, [[0, 0, 32, 16]]);
    expect(cellByGaps(rgba, 32, 16)).toEqual({ w: 32, h: 16, found: false });
    expect(drawnCells(rgba, 32, cutCells(32, 16, { w: 16, h: 16 }))).toEqual([0, 1]);
  });

  it("an empty sheet has no cell drawn", () => {
    const rgba = sheet(16, 16, []);
    expect(cellByGaps(rgba, 16, 16)).toEqual({ w: 16, h: 16, found: false });
    expect(drawnCells(rgba, 16, cutCells(16, 16, { w: 16, h: 16 }))).toEqual([]);
  });
});
