import { describe, expect, it } from "vitest";
import { frameAt } from "./clips";
import {
  clipLength,
  clockOf,
  frameStart,
  heldAt,
  hold,
  nextRate,
  peaksAt,
  play,
  rateWords,
  seek,
  soundAt,
  soundFacts,
  timeOf,
  wavePeaks,
  withRate,
} from "./viewerClock";

describe("the viewer's clock", () => {
  it("stands still while held and runs at its rate while playing", () => {
    let c = heldAt();
    expect(timeOf(c, 5000)).toBe(0);
    c = play(c, 1000);
    expect(timeOf(c, 1500)).toBeCloseTo(0.5);
    c = hold(c, 2000);
    expect(timeOf(c, 9000)).toBeCloseTo(1);
    c = withRate(play(c, 9000), 0.5, 9000);
    expect(timeOf(c, 11000)).toBeCloseTo(2);
  });

  it("keeps playing when moved, from where it was put", () => {
    const c = seek(play(heldAt(), 0), 0.25, 400);
    expect(timeOf(c, 400)).toBe(0.25);
    expect(timeOf(c, 900)).toBeCloseTo(0.75);
    expect(timeOf(seek(heldAt(3), 1, 50), 900)).toBe(1);
  });

  it("changing the rate never moves the time", () => {
    const c = play(heldAt(), 0);
    expect(timeOf(withRate(c, 2, 1000), 1000)).toBeCloseTo(1);
    expect(timeOf(withRate(c, 2, 1000), 1500)).toBeCloseTo(2);
  });

  it("goes round a looping sound and stops a sound that does not loop at its end", () => {
    expect(soundAt(0.5, 0.18, true).at).toBeCloseTo(0.14);
    expect(soundAt(0.5, 0.18, false)).toEqual({ at: 0.18, over: true });
    expect(soundAt(0.1, 0.18, false)).toEqual({ at: 0.1, over: false });
  });

  it("shows a clip's frames at its own rate, round when it loops and held on the last when it does not", () => {
    const run = { count: 4, fps: 8, loop: true };
    expect(clipLength(run)).toBe(0.5);
    expect([0, 0.124, 0.125, 0.49, 0.5, 0.63].map((t) => frameAt(run, t))).toEqual([0, 0, 1, 3, 0, 1]);
    expect(frameAt({ ...run, loop: false }, 9)).toBe(3);
    // A step to a frame puts the clock where that frame begins, at every rate the engine takes.
    for (const fps of [1, 3, 6, 7, 10, 12, 24, 60, 240])
      for (let f = 0; f < 40; f++)
        expect(frameAt({ count: 40, fps, loop: true }, frameStart({ count: 40, fps, loop: true }, f))).toBe(f);
  });

  it("goes through the preview's rates and says them as the transport does", () => {
    expect([1, 2, 0.5, 0.25].map(nextRate)).toEqual([2, 0.5, 0.25, 1]);
    expect([1, 0.5, 0.25, 2].map(rateWords)).toEqual(["1×", "½×", "¼×", "2×"]);
  });

  it("says time as the editor does, in tenths, never rounded up", () => {
    expect(clockOf(0)).toBe("0:00.0");
    expect(clockOf(0.18)).toBe("0:00.1");
    expect(clockOf(0.3)).toBe("0:00.3");
    expect(clockOf(62.05)).toBe("1:02.0");
  });
});

function wav(channels: number, rate: number, bits: number): Uint8Array {
  const b = new Uint8Array(48);
  const v = new DataView(b.buffer);
  b.set(
    [..."RIFF"].map((c) => c.charCodeAt(0)),
    0,
  );
  b.set(
    [..."WAVE"].map((c) => c.charCodeAt(0)),
    8,
  );
  // A chunk before fmt is gone over.
  b.set(
    [..."LIST"].map((c) => c.charCodeAt(0)),
    12,
  );
  v.setUint32(16, 0, true);
  b.set(
    [..."fmt "].map((c) => c.charCodeAt(0)),
    20,
  );
  v.setUint32(24, 16, true);
  v.setUint16(28, 1, true);
  v.setUint16(30, channels, true);
  v.setUint32(32, rate, true);
  v.setUint16(42, bits, true);
  return b;
}

describe("a sound's facts and wave", () => {
  it("reads a WAV's channels, rate and bits", () => {
    expect(soundFacts(wav(2, 44100, 16))).toEqual({ format: "wav", channels: 2, rate: 44100, bits: 16 });
  });

  it("reads an Ogg Vorbis file's channels and rate, and says nothing of what it does not know", () => {
    const b = new Uint8Array(64);
    b.set(
      [..."OggS"].map((c) => c.charCodeAt(0)),
      0,
    );
    b[28] = 1;
    b.set(
      [..."vorbis"].map((c) => c.charCodeAt(0)),
      29,
    );
    b[39] = 1;
    new DataView(b.buffer).setUint32(40, 48000, true);
    expect(soundFacts(b)).toEqual({ format: "ogg", channels: 1, rate: 48000, bits: null });
    expect(soundFacts(new Uint8Array([1, 2, 3]))).toEqual({ format: null, channels: null, rate: null, bits: null });
  });

  it("keeps each column's lowest and highest sample over every channel, and gathers them for any width", () => {
    const left = new Float32Array([0.1, -0.5, 0.2, 0.9, 0, 0, -0.1, 0.3]);
    const right = new Float32Array([0, 0, 0, 0, -0.8, 0, 0, 0]);
    const peaks = wavePeaks([left, right], 4);
    // Each column reaches the first sample of the next, so a wave with fewer samples than pixels stays whole.
    expect([...peaks.low].map((v) => +v.toFixed(2))).toEqual([-0.5, -0.8, -0.8, -0.1]);
    expect([...peaks.high].map((v) => +v.toFixed(2))).toEqual([0.2, 0.9, 0, 0.3]);
    expect(peaksAt(peaks, 2).map(([lo, hi]) => [+lo.toFixed(2), +hi.toFixed(2)])).toEqual([
      [-0.8, 0.9],
      [-0.8, 0.3],
    ]);
    // Wider than the samples: no pixel is left empty between two samples of opposite sign.
    const sine = new Float32Array(Array.from({ length: 8 }, (_, i) => (i % 2 ? -1 : 1)));
    for (const [lo, hi] of peaksAt(wavePeaks([sine], 8), 64).slice(0, 56)) expect([lo, hi]).toEqual([-1, 1]);
  });
});
