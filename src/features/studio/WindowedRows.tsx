import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useListWindow } from "./listWindow";

/**
 * A long run of rows in a box of its own that scrolls, `most` rows tall: only the rows in view
 * are in the page, by the one windowing every long list of the editor has (`listWindow.ts`).
 * `picked` (a row's place, -1 for none) is scrolled into view when it changes.
 */
export function WindowedRows<T extends { id: string }>({
  items,
  rowHeight,
  most,
  picked = -1,
  className,
  name,
  children,
}: {
  items: readonly T[];
  /** A row's height until it is measured. */
  rowHeight: number;
  most: number;
  picked?: number;
  className?: string;
  /** What the box holds, for a test or a style to find it (`data-rows`). */
  name?: string;
  children: (item: T, at: number) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLDivElement>(null);
  const keys = useMemo(() => items.map((item) => item.id), [items]);
  const view = useListWindow(box, start, keys, rowHeight);
  // The picked row is brought into view when another is picked, not each time the rows move.
  useEffect(() => {
    if (picked >= 0) view.reveal(picked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);
  return (
    <div
      ref={box}
      className={className}
      style={{ maxHeight: Math.min(items.length, most) * rowHeight, overflow: "auto" }}
      data-rows={name}
    >
      <div ref={start}>
        <div style={{ height: view.before }} />
        {items.slice(view.first, view.last).map((item, i) => (
          <div key={item.id} data-line={view.first + i}>
            {children(item, view.first + i)}
          </div>
        ))}
        <div style={{ height: view.after }} />
      </div>
    </div>
  );
}
