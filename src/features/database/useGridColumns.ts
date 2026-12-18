import { useLayoutEffect, useState, type RefObject } from "react";

/** Keep active editors and keyboard controls mounted when wheel scrolling moves them away. */
export function useGridColumns(
  scroll: RefObject<HTMLDivElement | null>,
  widths: readonly number[],
  rowNumberWidth: number,
  pinned: readonly (number | null | undefined)[],
): number[] {
  const [viewport, setViewport] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const measure = () => {
      const left = element.scrollLeft;
      const width = element.clientWidth;
      setViewport((previous) => (previous.left === left && previous.width === width ? previous : { left, width }));
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, [scroll]);

  let offset = rowNumberWidth;
  let first = 0;
  let last = 0;
  const right = viewport.left + viewport.width;
  for (let column = 0; column < widths.length; column++) {
    const end = offset + widths[column]!;
    if (end <= viewport.left) first = column + 1;
    if (offset < right) last = column;
    offset = end;
  }
  const visible = new Set<number>();
  // One column on either side avoids blank edges during native scrolling.
  for (let column = Math.max(0, first - 1); column <= Math.min(widths.length - 1, last + 1); column++)
    visible.add(column);
  for (const column of pinned) if (column != null && column >= 0 && column < widths.length) visible.add(column);
  return [...visible].sort((a, b) => a - b);
}
