/**
 * The stretch of a run the timeline's lanes show, as the published frame has it ("A long run,
 * the scrub always instant"): the whole run while it is short; for a long one, a window of
 * it around the moment on screen, which the act strip above the ruler shows as a bracket on
 * the whole run. The window follows the playhead out of it, zooms about a point (the wheel
 * with ⌘ or ctrl) and is dragged along the strip. Steps, never pixels: the foot turns a step
 * into its place.
 */

import { create } from "zustand";

export interface Span {
  from: number;
  to: number;
}

/** A run longer than this many steps (a minute) is shown a window at a time. */
export const LONG_RUN = 3600;
/** The window a long run opens at: thirty seconds. */
export const WINDOW = 1800;
/** The narrowest a window zooms to: five seconds. */
export const NARROWEST = 300;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/**
 * The last step the rail shows for a run that reaches `reach`: the next of 600, 1200, 2400…
 * steps (`rail`) while that is short, so the run grows into it; a long run ends where it ends.
 */
export function railEnd(reach: number, rail: number): number {
  return isLong(rail) ? Math.max(1, reach) : rail;
}

/** Whether a run of `end` steps is long: shown a window at a time, under its act strip. */
export function isLong(end: number): boolean {
  return end > LONG_RUN;
}

/** A window `width` wide, centred on `centre` as far as the run allows. */
export function around(centre: number, width: number, end: number): Span {
  const wide = clamp(Math.round(width), Math.min(NARROWEST, end), end);
  const from = clamp(Math.round(centre - wide / 2), 0, end - wide);
  return { from, to: from + wide };
}

/**
 * The stretch to show: the window kept (zoomed or dragged to), else the whole run when it is
 * short and a window around `step` when it is long. A window the moment on screen has left is
 * moved to have it again, at its middle.
 */
export function spanFor(end: number, step: number, kept: Span | null): Span {
  if (!kept && !isLong(end)) return { from: 0, to: end };
  const span = kept ? around((kept.from + kept.to) / 2, kept.to - kept.from, end) : around(step, WINDOW, end);
  return step < span.from || step > span.to ? around(step, span.to - span.from, end) : span;
}

/** Whether the lanes show less than the whole run: then the act strip shows all of it. */
export function isWindow(span: Span, end: number): boolean {
  return span.from > 0 || span.to < end;
}

/** The window the person zoomed or dragged to; none until they do. */
export const useSpan = create<{ kept: Span | null }>(() => ({ kept: null }));

export function keepSpan(span: Span | null) {
  useSpan.setState({ kept: span });
}

/** The window zoomed about `at` (a step under the pointer, which stays under it): `factor` above 1 shows more. */
export function zoomed(span: Span, at: number, factor: number, end: number): Span {
  const width = span.to - span.from;
  const wide = clamp(Math.round(width * factor), Math.min(NARROWEST, end), end);
  const share = width > 0 ? (at - span.from) / width : 0.5;
  const from = clamp(Math.round(at - share * wide), 0, end - wide);
  return { from, to: from + wide };
}

/** Where a step stands in the stretch, from 0 at its start to 1 at its end; outside, below 0 or above 1. */
export function share(span: Span, step: number): number {
  const width = span.to - span.from;
  return width > 0 ? (step - span.from) / width : 0;
}

/** The step at a share of the stretch, the nearest whole one. */
export function stepAt(span: Span, at: number): number {
  return Math.round(span.from + at * (span.to - span.from));
}
