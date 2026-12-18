/**
 * Measure, a hand of the tool strip: a drag from one point of the picture to another shows how
 * far apart they are in the game's pixels (one world unit is one pixel in this engine), on a
 * line drawn over the picture in its own light, with one tag at its middle. Its ends snap to
 * a thing's edge within 4 screen pixels, else to whole pixels; Shift holds it level or upright. The tag keeps clear
 * of the picture's name tags. It stays until the next press, Esc, or another tool. It is a
 * look, not an edit: nothing is written and no step is kept.
 */
import clsx from "clsx";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import type { DrawnBox } from "./boxes";
import { useDrawn } from "./Layers";
import { displayToGame } from "./model";
import styles from "./Surface.module.css";

type Point = { x: number; y: number };

/** Where two ends stand, Shift holding the second level or upright with the first. */
export function measured(a: Point, b: Point, level: boolean): Point {
  if (!level) return b;
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
}

/** How near, in screen pixels, a thing's edge takes an end. */
const EDGE_REACH = 4;

/**
 * Where an end lands: on the nearest edge of a drawn thing within 4 screen pixels (`scale` is
 * screen pixels to a game pixel), each way by itself; otherwise on the grid of `unit` while
 * snapping, else on the whole pixel.
 */
export function snapEnd(
  p: Point,
  boxes: readonly Pick<DrawnBox, "x" | "y" | "w" | "h">[],
  scale: number,
  grid: number | null,
): Point {
  const reach = EDGE_REACH / scale;
  const near = (v: number, edges: number[]) => {
    let best: number | null = null;
    for (const e of edges)
      if (Math.abs(e - v) <= reach && (best === null || Math.abs(e - v) < Math.abs(best - v))) best = e;
    return best;
  };
  // An edge counts where the end is beside it: within the box's span the other way, give or take the reach.
  const xs: number[] = [];
  const ys: number[] = [];
  for (const b of boxes) {
    const [l, r, bo, t] = [b.x - b.w / 2, b.x + b.w / 2, b.y - b.h / 2, b.y + b.h / 2];
    if (p.y >= bo - reach && p.y <= t + reach) xs.push(l, r);
    if (p.x >= l - reach && p.x <= r + reach) ys.push(bo, t);
  }
  const whole = (v: number) => (grid ? Math.round(v / grid) * grid + 0 : Math.round(v));
  return { x: near(p.x, xs) ?? whole(p.x), y: near(p.y, ys) ?? whole(p.y) };
}

/**
 * What a measure says: its length, how far across and how far up or down, in game pixels:
 * whole ones, or to one decimal when an end is not on a pixel.
 */
export function measureSays(a: Point, b: Point): { length: number; across: number; up: number } {
  const across = Math.abs(b.x - a.x);
  const up = b.y - a.y;
  const onPixels = [a.x, a.y, b.x, b.y].every(Number.isInteger);
  const round = (v: number) => (onPixels ? Math.round(v) : Math.round(v * 10) / 10);
  return { length: round(Math.hypot(across, up)), across: round(across), up: round(up) };
}

type Rect = { left: number; top: number; right: number; bottom: number };
const meets = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Where the tag stands, its top-left in the layer: 8 to the right of the line's middle, or to
 * the left when the right has no room or a name tag is there; else just past the name tag it
 * would meet, under it or over it.
 */
export function tagPlace(
  mid: { x: number; y: number },
  tag: { w: number; h: number },
  layer: { w: number; h: number },
  names: readonly Rect[],
): { left: number; top: number } {
  const at = (left: number, top: number) => ({ left, top, right: left + tag.w, bottom: top + tag.h });
  const top = mid.y - tag.h / 2;
  const tries = [at(mid.x + 8, top), at(mid.x - 8 - tag.w, top)];
  for (const name of names) tries.push(at(mid.x + 8, name.bottom + 4), at(mid.x + 8, name.top - 4 - tag.h));
  const inside = (r: Rect) => r.left >= 0 && r.right <= layer.w && r.top >= 0 && r.bottom <= layer.h;
  const clear = (r: Rect) => !names.some((n) => meets(r, n));
  const best = tries.find((r) => inside(r) && clear(r)) ?? tries.find(clear) ?? tries[0]!;
  return { left: best.left, top: best.top };
}

export function MeasureLayer({ size }: { size: { width: number; height: number } }) {
  const tx = useTx();
  const layer = useRef<HTMLDivElement>(null);
  const tagRef = useRef<HTMLSpanElement>(null);
  const drawn = useDrawn();
  // The ends in the game's pixels, and the layer's size on the screen when they were set.
  const [ends, setEnds] = useState<{ a: Point; b: Point; w: number; h: number } | null>(null);
  const dragging = useRef(false);
  // Esc puts the measure away.
  useEffect(() => {
    const away = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEnds(null);
    };
    // Ahead of the keymap, which gives Escape to letting go of the picked thing.
    window.addEventListener("keydown", away, true);
    return () => window.removeEventListener("keydown", away, true);
  }, []);
  const at = (e: PointerEvent): { p: Point; w: number; h: number } | null => {
    const box = layer.current?.getBoundingClientRect();
    if (!box) return null;
    const p = displayToGame(box, size, e.clientX - box.left, e.clientY - box.top);
    if (!p) return null;
    const end = snapEnd(p, drawn ?? [], box.width / size.width, null);
    return { p: end, w: box.width, h: box.height };
  };
  const said = ends && measureSays(ends.a, ends.b);
  // On the screen: x from the left, y down from the top.
  const sx = (x: number) => (ends ? (x / size.width) * ends.w : 0);
  const sy = (y: number) => (ends ? (1 - y / size.height) * ends.h : 0);
  const line = ends && { x1: sx(ends.a.x), y1: sy(ends.a.y), x2: sx(ends.b.x), y2: sy(ends.b.y) };
  // The ticks cross each end at right angles to the line, 6 px long.
  const tick =
    line &&
    (() => {
      const [dx, dy] = [line.x2 - line.x1, line.y2 - line.y1];
      const len = Math.hypot(dx, dy) || 1;
      return { nx: (-dy / len) * 3, ny: (dx / len) * 3 };
    })();
  const diagonal = line && line.x1 !== line.x2 && line.y1 !== line.y2;
  // The tag keeps clear of the picture's name tags (the picked thing's, the pointed-at one's).
  useLayoutEffect(() => {
    const el = tagRef.current;
    const box = layer.current?.getBoundingClientRect();
    if (!el || !box || !line) return;
    const stage = layer.current!.parentElement ?? document.body;
    const names = [...stage.querySelectorAll<HTMLElement>("[data-name-of]")].map((n) => {
      const r = n.getBoundingClientRect();
      return { left: r.left - box.left, top: r.top - box.top, right: r.right - box.left, bottom: r.bottom - box.top };
    });
    const place = tagPlace(
      { x: (line.x1 + line.x2) / 2, y: (line.y1 + line.y2) / 2 },
      { w: el.offsetWidth, h: el.offsetHeight },
      { w: box.width, h: box.height },
      names,
    );
    el.style.left = `${place.left}px`;
    el.style.top = `${place.top}px`;
  });
  return (
    <div
      ref={layer}
      className={styles.measure}
      data-testid="studio-measure"
      // A press here is the measure's alone: the picture behind it neither picks nor draws a band.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        const got = at(e);
        if (!got) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        setEnds({ a: got.p, b: got.p, w: got.w, h: got.h });
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return;
        const got = at(e);
        if (got) setEnds((was) => was && { ...was, b: measured(was.a, got.p, e.shiftKey), w: got.w, h: got.h });
      }}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
    >
      {line && tick && said && said.length > 0 && (
        <>
          <svg className={styles.measureLine} aria-hidden="true">
            {/* A slanted measure shows its two legs, across and up, faintly. */}
            {diagonal && (
              <>
                <line x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y1} data-leg="" />
                <line x1={line.x2} y1={line.y1} x2={line.x2} y2={line.y2} data-leg="" />
              </>
            )}
            <line {...line} />
            {[
              [line.x1, line.y1],
              [line.x2, line.y2],
            ].map(([x, y], i) => (
              <line key={i} x1={x! + tick.nx} y1={y! + tick.ny} x2={x! - tick.nx} y2={y! - tick.ny} />
            ))}
          </svg>
          <span
            ref={tagRef}
            className={clsx(kit.name, kit.nameNear, styles.measureTag)}
            data-testid="studio-measure-tag"
          >
            <span className={styles.measureLength}>{tx`${said.length} px`}</span>{" "}
            <span className={styles.measureLegs}>
              {said.up === 0
                ? tx`${said.across} across`
                : said.up > 0
                  ? tx`${said.across} across · ${said.up} up`
                  : tx`${said.across} across · ${-said.up} down`}
            </span>
          </span>
        </>
      )}
    </div>
  );
}
