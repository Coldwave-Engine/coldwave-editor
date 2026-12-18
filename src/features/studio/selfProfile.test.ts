import { afterEach, describe, expect, it } from "vitest";
import { notePicture, profileOf, resetSelfProfile, selfProfile, spread, type PictureParts } from "./selfProfile";

/** A picture of Embers as r336 makes it fast, at 960 by 540: the parts the door and the engine timed. */
const picture = (at: number, more: Partial<PictureParts> = {}): PictureParts => ({
  at,
  step: Math.round(at / 16.7),
  kilobytes: 640,
  stepped: 0.4,
  draw: 8.2,
  read: 3.0,
  encode: 3.0,
  text: 0.4,
  pipe: 1.1,
  engine: 16.1,
  sent: 2.5,
  waiting: 0,
  bytes: 0.6,
  decode: 4.2,
  paint: 0.3,
  ...more,
});

afterEach(() => {
  resetSelfProfile();
});

describe("the editor's own speed", () => {
  it("names the median, the slowest of twenty and the worst", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(spread(values)).toEqual({ median: 51, p95: 96, worst: 100 });
    expect(spread([])).toBeNull();
  });

  it("gives each stage of a picture its spread, and leaves out a stage nobody timed", () => {
    const shown = Array.from({ length: 61 }, (_, i) => picture(i * 16.7, i === 60 ? { encode: 142 } : {}));
    const old = shown.map((p) => ({ ...p, draw: null, read: null, encode: null, text: null, pipe: null }));
    const profile = profileOf(shown, [], [], "frames");
    expect(profile.rate).toBeCloseTo(60, 0);
    expect(profile.stages.encode).toEqual({ median: 3, p95: 3, worst: 142 });
    expect(profile.stages.decode?.median).toBe(4.2);
    expect(profile.kilobytes?.median).toBe(640);
    // An engine that does not time its parts: the door's own times are still there.
    const older = profileOf(old, [], [], "frames");
    expect(older.stages.draw).toBeUndefined();
    expect(older.stages.sent?.median).toBe(2.5);
  });

  it("counts the window's frames, those that missed a refresh, and long tasks by the browser or by frames", () => {
    const gaps = [16.7, 16.6, 33.4, 16.7, 70];
    const frames = gaps.map((ms, i) => ({ at: i * 20, ms }));
    const byFrames = profileOf([], frames, [], "frames");
    expect(byFrames.frames).toEqual({ count: 5, ms: { median: 16.7, p95: 70, worst: 70 }, missed: 2 });
    expect(byFrames.longTasks).toEqual({ count: 1, worst: 70, counted: "frames" });
    const byBrowser = profileOf([], frames, [{ at: 5, ms: 120 }], "browser");
    expect(byBrowser.longTasks).toEqual({ count: 1, worst: 120, counted: "browser" });
  });

  it("keeps the last ten seconds of pictures", () => {
    notePicture(picture(0));
    notePicture(picture(5_000));
    notePicture(picture(12_000));
    expect(selfProfile(12_000).pictures).toBe(2);
  });
});
