/**
 * A long list draws only its lines in view: the lines of a scroll box, each measured once it has
 * been drawn and estimated until then, with room kept above and below for the rest. A list of a
 * hundred thousand costs what the forty in view cost, and scrolling draws the lines that come
 * into view, never the whole list again.
 *
 *     const lines = useListWindow(box, start, keys, 22);
 *     <div ref={start}>
 *       <div style={{ height: lines.before }} />
 *       {keys.slice(lines.first, lines.last).map((key, i) => <div key={key} data-line={lines.first + i}>…</div>)}
 *       <div style={{ height: lines.after }} />
 *     </div>
 *
 * `start` is the element the lines begin in, inside the scroll box `box` (anything above them in
 * the box, a field or a head, scrolls with them). The view's height is read from the box; a box
 * not laid out yet (or a page with no layout) draws the first lines a tall window would.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

/** Lines drawn beyond the view's edges, in pixels: a scroll of a few rows meets lines drawn. */
const OVER = 320;
/** The view assumed until the box has a height of its own. */
const UNLAID = 1000;

export interface ListWindow {
  /** The first line drawn, and one past the last. */
  first: number;
  last: number;
  /** The room kept for the lines above and below the ones drawn. */
  before: number;
  after: number;
  /** Where line `index` begins, from the top of `start`. */
  offsetOf: (index: number) => number;
  /** Scrolls the box so line `index` is in view, when it is not. */
  reveal: (index: number) => void;
}

/** The first index whose end is past `y`: offsets hold each line's start and, last, the end. */
function lineAt(offsets: Float64Array, y: number): number {
  let [lo, hi] = [0, offsets.length - 1];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1]! <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function useListWindow(
  box: RefObject<HTMLElement | null>,
  start: RefObject<HTMLElement | null>,
  keys: readonly string[],
  estimate: number,
): ListWindow {
  // Each line's measured height, by its key: kept while the list changes around it.
  const heights = useRef(new Map<string, number>());
  const [measured, setMeasured] = useState(0);
  // The view: how far the box is scrolled past where the lines start, and how tall it is.
  const [view, setView] = useState({ top: 0, height: UNLAID });
  const offsets = useMemo(() => {
    const at = new Float64Array(keys.length + 1);
    for (let i = 0; i < keys.length; i++) at[i + 1] = at[i]! + (heights.current.get(keys[i]!) ?? estimate);
    return at;
    // `measured` says the heights changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, estimate, measured]);
  const read = useCallback(() => {
    const [el, lines] = [box.current, start.current];
    if (!el || !lines) return;
    const below = lines.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    const next = { top: el.scrollTop - below, height: el.clientHeight || UNLAID };
    setView((was) => (was.top === next.top && was.height === next.height ? was : next));
  }, [box, start]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    read();
    el.addEventListener("scroll", read, { passive: true });
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    sizes?.observe(el);
    return () => {
      el.removeEventListener("scroll", read);
      sizes?.disconnect();
    };
  }, [box, read]);
  // The line at the view's top and how far into it the view starts: when lines come or go above
  // it (a list growing page by page), the box is scrolled by as much, so what is in view stays.
  const anchor = useRef<{ key: string; into: number; offsets: Float64Array } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const was = anchor.current;
    // Only the lines changed move it back: a scroll of the person's own is where they went.
    if (el && was && was.offsets !== offsets && view.top > 0) {
      const at = keys.indexOf(was.key);
      const moved = at < 0 ? 0 : offsets[at]! + was.into - view.top;
      if (Math.abs(moved) >= 1) {
        el.scrollTop += moved;
        // The view's top is read again: until it is, the same line is the one at the top.
        anchor.current = { ...was, offsets };
        read();
        return;
      }
    }
    const top = keys.length && view.top > 0 ? lineAt(offsets, view.top) : -1;
    anchor.current = top < 0 ? null : { key: keys[top]!, into: view.top - offsets[top]!, offsets };
  }, [keys, offsets, view.top, box, read]);
  const total = offsets[keys.length]!;
  const first = keys.length ? lineAt(offsets, Math.max(0, view.top - OVER)) : 0;
  const last = keys.length ? Math.min(keys.length, lineAt(offsets, Math.max(0, view.top + view.height + OVER)) + 1) : 0;
  // The lines drawn are measured after every draw (a group opened grows its line, its key the
  // same); a height that differs from the one kept moves the lines after it, and a height kept
  // is not set again, so the measuring ends.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const lines = start.current;
    if (!lines) return;
    let changed = false;
    for (const el of lines.querySelectorAll<HTMLElement>(":scope > [data-line]")) {
      const key = keys[Number(el.dataset.line)];
      const height = el.offsetHeight;
      if (key === undefined || !height || heights.current.get(key) === height) continue;
      heights.current.set(key, height);
      changed = true;
    }
    if (changed) setMeasured((n) => n + 1);
  });
  const reveal = useCallback(
    (index: number) => {
      const [el, lines] = [box.current, start.current];
      if (!el || !lines || index < 0 || index >= offsets.length - 1) return;
      const below = lines.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      const [top, bottom] = [below + offsets[index]!, below + offsets[index + 1]!];
      const height = el.clientHeight || UNLAID;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + height) el.scrollTop = Math.min(top, bottom - height);
      read();
    },
    [box, start, offsets, read],
  );
  return {
    first,
    last,
    before: offsets[first]!,
    after: total - offsets[last]!,
    offsetOf: (index) => offsets[index] ?? total,
    reveal,
  };
}
