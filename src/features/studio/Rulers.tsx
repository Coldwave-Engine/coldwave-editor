/**
 * The rulers along the top and the left of the game's view, in the world's units as the
 * engine says the picture shows them (`frame.view`, with every picture): a mark every so
 * many units and the number every fourth mark, y growing upwards as in the game. The picked
 * thing's extent is a short bar on each. With no view from the engine there are no rulers.
 */
import { useEffect, useState, type RefObject } from "react";
import { useTx } from "@/platform/i18n";
import type { EngineView } from "@/platform/ipc";
import { lastShown, onShown } from "./frames";
import { useLens } from "./lens";
import { useStudio } from "./store";
import styles from "./Surface.module.css";
import { sameData } from "./settled";

/** How thick a ruler is. */
export const RULER = 16;
/** Marks no closer than this many screen pixels: the frame's 8, 16 or 32 world units at its zooms. */
const LEAST_GAP = 24;

/** How long a ruler's number is, in its 10.5 px mono. */
const wide = (label: string) => Math.ceil(label.length * 6.4);

/**
 * The numbers of a ruler `length` long that are whole on it: along the top each starts 3 after
 * its mark; down the side each is turned and ends 3 before it. One that would be cut is left out.
 */
export function wholeNumbers(major: Marks["major"], length: number, along: "top" | "side"): Marks["major"] {
  return major.filter(({ at, label }) => {
    const from = along === "top" ? at + 3 : at - 3 - wide(label);
    return from >= 0 && from + wide(label) <= length;
  });
}

/** A run of marks along one ruler: where each falls (px from the ruler's start) and its number. */
export interface Marks {
  minor: number[];
  major: { at: number; label: string }[];
}

/**
 * The marks of a ruler `length` pixels long whose start shows world `from` and whose end
 * shows world `to` (to may be less than from, as y is down the screen). Steps are powers
 * of two, the smallest whose marks stand `LEAST_GAP` apart; every fourth is numbered.
 */
export function rulerMarks(from: number, to: number, length: number): Marks {
  const span = to - from;
  if (!length || !span || !Number.isFinite(span)) return { minor: [], major: [] };
  const perPx = Math.abs(span) / length;
  let step = 1;
  while (step / perPx < LEAST_GAP && step < 1 << 20) step *= 2;
  while (step / perPx >= LEAST_GAP * 2 && step > 1 / 64) step /= 2;
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  const minor: number[] = [];
  const major: { at: number; label: string }[] = [];
  for (let w = Math.ceil(low / step) * step; w <= high; w += step) {
    const at = ((w - from) / span) * length;
    if (Math.round(w / step) % 4 === 0) major.push({ at, label: String(+w.toFixed(3)) });
    else minor.push(at);
  }
  return { minor, major };
}

interface Placed {
  /** The picture's box in the stage's pixels. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** The stage's size. */
  stageWidth: number;
  stageHeight: number;
}

/** Where the picture lies in the stage now, read again as it moves or the view changes. */
export function usePlaced(
  stage: RefObject<HTMLDivElement | null>,
  pic: RefObject<HTMLDivElement | null>,
): Placed | null {
  const lens = useLens();
  // The picture's size, not each picture: a playing game's pictures of one size move nothing here.
  const picture = useStudio((s) => (s.picture ? `${s.picture.width}x${s.picture.height}` : null));
  const [placed, setPlaced] = useState<Placed | null>(null);
  useEffect(() => {
    const [s, p] = [stage.current, pic.current];
    if (!s || !p) return;
    const read = () => {
      const [a, b] = [s.getBoundingClientRect(), p.getBoundingClientRect()];
      const now = {
        left: b.left - a.left,
        top: b.top - a.top,
        width: b.width,
        height: b.height,
        stageWidth: a.width,
        stageHeight: a.height,
      };
      // Where it was: what follows it is not drawn again.
      setPlaced((was) => (was && sameData(was, now) ? was : now));
    };
    const frame = requestAnimationFrame(read);
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    watcher?.observe(s);
    watcher?.observe(p);
    return () => {
      cancelAnimationFrame(frame);
      watcher?.disconnect();
    };
  }, [stage, pic, lens, picture]);
  return placed;
}

/**
 * The view of the picture on screen, followed picture by picture while the game plays; only
 * while `on` (what reads it would draw something): off, it is not followed, and a playing
 * game's pictures do not draw the part that reads it again for nothing.
 */
export function useShownView(on = true) {
  const [view, setView] = useState(() => lastShown()?.view ?? null);
  useEffect(() => {
    if (!on) return;
    const follow = (now: EngineView | null) =>
      setView((was) =>
        was?.left === now?.left && was?.right === now?.right && was?.top === now?.top && was?.bottom === now?.bottom
          ? was
          : now,
      );
    follow(lastShown()?.view ?? null);
    return onShown((shown) => follow(shown.view));
  }, [on]);
  return on ? view : null;
}

export function Rulers({
  stage,
  pic,
  picked,
  of,
  sideAxis,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
  /** The picked thing's box on the picture, in percent. */
  picked: { left: number; top: number; width: number; height: number } | null;
  /** The world the box shows, where no picture says it: a game's own frame before anything ran. */
  of?: { left: number; right: number; top: number; bottom: number };
  /** What the side ruler counts, when it is not the world's y (a flat view from above: its z). */
  sideAxis?: string;
}) {
  const tx = useTx();
  const placed = usePlaced(stage, pic);
  const shown = useShownView();
  const view = of ?? shown;
  if (!placed || !view || view.left === null || view.right === null || view.top === null || view.bottom === null)
    return null;
  const across = placed.stageWidth - RULER;
  const down = placed.stageHeight - RULER;
  // World x at the ruler's start and end: the picture's left edge shows view.left.
  const worldX = (px: number) => view.left! + ((px - placed.left) / placed.width) * (view.right! - view.left!);
  const worldY = (py: number) => view.top! - ((py - placed.top) / placed.height) * (view.top! - view.bottom!);
  const top = rulerMarks(worldX(RULER), worldX(placed.stageWidth), across);
  const side = rulerMarks(worldY(RULER), worldY(placed.stageHeight), down);
  const pickedX = picked && {
    from: placed.left + (picked.left / 100) * placed.width - RULER,
    size: (picked.width / 100) * placed.width,
  };
  const pickedY = picked && {
    from: placed.top + (picked.top / 100) * placed.height - RULER,
    size: (picked.height / 100) * placed.height,
  };
  return (
    <>
      <div className={styles.rulerTop} aria-label={tx("The world's x")} role="img" data-testid="studio-ruler-x">
        <svg width={across} height={RULER} aria-hidden="true">
          <path d={top.minor.map((x) => `M${Math.round(x) + 0.5} 11V16`).join("")} />
          <path d={top.major.map(({ at }) => `M${Math.round(at) + 0.5} 5V16`).join("")} />
          {wholeNumbers(top.major, across, "top").map(({ at, label }) => (
            <text key={label} x={Math.round(at) + 3} y={12}>
              {label}
            </text>
          ))}
          {pickedX && <rect className={styles.rulerPicked} x={pickedX.from} y={13} width={pickedX.size} height={3} />}
        </svg>
      </div>
      <div
        className={styles.rulerSide}
        aria-label={sideAxis ?? tx("The world's y")}
        role="img"
        data-testid="studio-ruler-y"
      >
        <svg width={RULER} height={down} aria-hidden="true">
          <path d={side.minor.map((y) => `M11 ${Math.round(y) + 0.5}H16`).join("")} />
          <path d={side.major.map(({ at }) => `M5 ${Math.round(at) + 0.5}H16`).join("")} />
          {wholeNumbers(side.major, down, "side").map(({ at, label }) => (
            <text key={label} transform={`translate(12 ${Math.round(at) - 3}) rotate(-90)`}>
              {label}
            </text>
          ))}
          {pickedY && <rect className={styles.rulerPicked} x={13} y={pickedY.from} width={3} height={pickedY.size} />}
        </svg>
      </div>
      <div className={styles.rulerCorner} />
    </>
  );
}
