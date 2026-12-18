import { describe, expect, it } from "vitest";
import { checkColours, frameGroups, frameNames, handNote, handWays, sliceByGaps, soundFacts, wavOf } from "./handModel";

/** A w×h picture, opaque where `on(x, y)` in red, else clear. */
function picture(w: number, h: number, on: (x: number, y: number) => boolean): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) data.set([255, 0, 0, 255], (y * w + x) * 4);
  return data;
}

describe("made by hand", () => {
  it("every kind has its ways in: pictures are drawn, sounds recorded, every kind chosen", () => {
    expect(handWays("sheet")).toEqual(["file", "draw"]);
    expect(handWays("sound")).toEqual(["file", "record"]);
    expect(handWays("model")).toEqual(["file"]);
    expect(handWays("font")).toEqual(["file"]);
  });

  it("a hand-drawn sheet is sliced into its six cells by the gaps between frames", () => {
    // Six 6×8 frames, 2 px apart, in one row: 46 × 8.
    const data = picture(46, 8, (x) => x % 8 < 6);
    const { cells, cell } = sliceByGaps(data, 46, 8);
    expect(cells).toHaveLength(6);
    expect(cells[1]).toEqual({ x: 8, y: 0, w: 6, h: 8 });
    expect(cell).toEqual([6, 8]);
  });

  it("frames in two rows are read in reading order; a picture with no gaps is one cell", () => {
    const rows = picture(10, 10, (x, y) => x % 5 < 4 && y % 5 < 4);
    expect(sliceByGaps(rows, 10, 10).cells.map((c) => [c.x, c.y])).toEqual([
      [0, 0],
      [5, 0],
      [0, 5],
      [5, 5],
    ]);
    expect(
      sliceByGaps(
        picture(4, 4, () => true),
        4,
        4,
      ).cells,
    ).toEqual([{ x: 0, y: 0, w: 4, h: 4 }]);
    expect(
      sliceByGaps(
        picture(4, 4, () => false),
        4,
        4,
      ).cells,
    ).toEqual([{ x: 0, y: 0, w: 4, h: 4 }]);
  });

  it("names the frames as said, the rest by number", () => {
    expect(frameNames("walk 4, spit 2", 6)).toEqual(["walk 1", "walk 2", "walk 3", "walk 4", "spit 1", "spit 2"]);
    expect(frameNames("idle", 3)).toEqual(["idle", "frame 2", "frame 3"]);
    expect(frameNames("", 2)).toEqual(["frame 1", "frame 2"]);
    expect(frameNames("walk 4", 2)).toEqual(["walk 1", "walk 2"]);
  });

  it("checks a picture's colours against the game's, naming the ones it does not have", () => {
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255, 9, 9, 9, 0]);
    expect(checkColours(data, ["#ff0000"])).toEqual({ colours: ["#0000ff", "#ff0000"], ours: 1, others: ["#0000ff"] });
  });

  it("measures a recording and trims the silence at its ends", () => {
    const samples = new Float32Array([0, 0, 0.5, -0.8, 0.2, 0, 0]);
    const facts = soundFacts(samples, 7);
    expect(facts.seconds).toBeCloseTo(3 / 7);
    expect(facts.peak).toBeCloseTo(0.8);
    expect(facts.trimmed).toBeCloseTo(4 / 7);
    expect([...facts.samples].map((s) => Math.round(s * 10))).toEqual([5, -8, 2]);
  });

  it("writes a 16-bit mono WAV", () => {
    const wav = wavOf(new Float32Array([0, 1, -1]), 8000);
    const view = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(40, true)).toBe(6);
    expect(view.getInt16(46, true)).toBe(0x7fff);
    expect(view.getInt16(48, true)).toBe(-0x8000);
  });

  it("the note says it is yours, how it came, its cells, frames and colours", () => {
    const note = handNote({
      made: "drawn here",
      cell: [16, 16],
      frames: ["walk 1", "walk 2"],
      colours: ["#ff0000"],
      kept: "2026-12-01T10:00:00",
      came: "sha256:00",
    });
    expect(note).toContain('by = "hand"\nmade = "drawn here"\ncell = [16, 16]\nframes = ["walk 1", "walk 2"]');
    expect(note).toContain('colours = ["#ff0000"]\nkept = "2026-12-01T10:00:00"\ncame = "sha256:00"\n');
    expect(handNote({ made: "~/Desktop", cell: null, frames: [], colours: [], kept: "k", came: "c" })).not.toContain(
      "cell",
    );
  });

  it("groups the frames' names by their cells, from 0", () => {
    expect(frameGroups("walk 4, spit 2", 6)).toEqual([
      { name: "walk", from: 0, to: 3 },
      { name: "spit", from: 4, to: 5 },
    ]);
    expect(frameGroups("", 3)).toEqual([{ name: "frame", from: 0, to: 2 }]);
    expect(frameGroups("idle", 3)).toEqual([
      { name: "idle", from: 0, to: 0 },
      { name: "frame", from: 1, to: 2 },
    ]);
  });
});
