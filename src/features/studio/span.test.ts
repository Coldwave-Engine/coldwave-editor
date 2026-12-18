import { describe, expect, it } from "vitest";
import { around, isLong, isWindow, NARROWEST, share, spanFor, stepAt, WINDOW, zoomed } from "./span";

describe("the stretch of a run the lanes show", () => {
  it("is the whole run while it is short", () => {
    expect(isLong(2400)).toBe(false);
    expect(spanFor(2400, 900, null)).toEqual({ from: 0, to: 2400 });
  });

  it("is thirty seconds around the moment on screen in a long run, inside the run", () => {
    expect(isLong(38400)).toBe(true);
    expect(spanFor(38400, 14212, null)).toEqual({ from: 14212 - WINDOW / 2, to: 14212 + WINDOW / 2 });
    expect(spanFor(38400, 100, null)).toEqual({ from: 0, to: WINDOW });
    expect(spanFor(38400, 38300, null)).toEqual({ from: 38400 - WINDOW, to: 38400 });
  });

  it("stays put while the moment is inside it, and moves to have it again when it leaves", () => {
    const kept = { from: 13200, to: 15000 };
    expect(spanFor(38400, 14800, kept)).toEqual(kept);
    expect(spanFor(38400, 15300, kept)).toEqual({ from: 14400, to: 16200 });
  });

  it("zooms about the step under the pointer, which stays under it, between five seconds and the whole run", () => {
    const span = { from: 13200, to: 15000 };
    const at = 13650;
    const nearer = zoomed(span, at, 0.5, 38400);
    expect(nearer.to - nearer.from).toBe(900);
    expect(share(nearer, at)).toBeCloseTo(share(span, at), 2);
    expect(zoomed(span, at, 0.01, 38400).to - zoomed(span, at, 0.01, 38400).from).toBe(NARROWEST);
    expect(zoomed(span, at, 100, 38400)).toEqual({ from: 0, to: 38400 });
  });

  it("keeps a window zoomed into a short run, and is the whole run again when zoomed all the way out", () => {
    const kept = zoomed({ from: 0, to: 600 }, 300, 0.5, 600);
    expect(spanFor(600, 300, kept)).toEqual({ from: 150, to: 450 });
    expect(isWindow(spanFor(600, 300, kept), 600)).toBe(true);
    expect(isWindow(spanFor(600, 300, zoomed(kept, 300, 10, 600)), 600)).toBe(false);
  });

  it("is less than the whole run exactly when the act strip shows, whatever the run's length", () => {
    // The frame's rule: the strip is the bracket for the part in view, never a step count.
    // A short run zoomed in shows it.
    const short = zoomed(spanFor(2000, 1000, null), 1000, 0.5, 2000);
    expect(isWindow(spanFor(2000, 1000, short), 2000)).toBe(true);
    // A long run opens on a window, and shows it; zoomed all the way out, whole, it does not.
    expect(isWindow(spanFor(23872, 14212, null), 23872)).toBe(true);
    const whole = zoomed(spanFor(23872, 14212, null), 14212, 100, 23872);
    expect(isWindow(spanFor(23872, 14212, whole), 23872)).toBe(false);
  });

  it("turns a step into its place and back", () => {
    const span = { from: 13200, to: 15000 };
    expect(share(span, 14100)).toBe(0.5);
    expect(stepAt(span, 0.5)).toBe(14100);
    expect(share(span, 12000)).toBeLessThan(0);
    expect(around(5, 1800, 600)).toEqual({ from: 0, to: 600 });
  });
});

describe("where the rail ends", () => {
  it("is the next round length while the run is short, and the run's own end once it is long", async () => {
    const { railEnd } = await import("./span");
    expect(railEnd(500, 600)).toBe(600);
    expect(railEnd(23872, 38400)).toBe(23872);
  });
});
