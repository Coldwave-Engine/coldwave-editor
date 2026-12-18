/**
 * Over the ruler of a long run, the whole of it in one row (the published frame's "the strip
 * at the top is the whole act"): the stretch the lanes below show as a bracket, the moments
 * the editor keeps to go back by as faint ticks under it, each spike of step cost in the
 * caution colour, and the moment on screen as a red line. A press or a drag on it moves the
 * bracket there and the game with it; pointed at, it names the step.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTx } from "@/platform/i18n";
import { share, type Span } from "./span";
import { SPIKE_MS, type StepCost } from "./stepCost";
import { clock, grouped } from "./time";
import styles from "./ActStrip.module.css";

export interface ActStripProps {
  /** The steps the rail is long, the steps played, and the stretch the lanes show. */
  end: number;
  run: number;
  span: Span;
  /** The moment on screen. */
  step: number;
  /** The moments the editor keeps to go back by. */
  keyframes: readonly number[];
  /** What the run's steps took, the slowest of each stretch, when the engine says. */
  costs: readonly StepCost[];
  /** The pointer pressed or dragged at `step`; `done` when it let go there. */
  onAim: (step: number, done: boolean) => void;
}

/** The strip's height, as the frame draws it. */
const HEIGHT = 30;

export function ActStrip({ end, run, span, step, keyframes, costs, onAim }: ActStripProps) {
  const tx = useTx();
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<{ x: number; step: number } | null>(null);
  const [aiming, setAiming] = useState(false);
  useEffect(() => {
    const at = track.current;
    if (!at) return;
    const read = () => setWidth(at.clientWidth);
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    watcher?.observe(at);
    const first = requestAnimationFrame(read);
    return () => {
      cancelAnimationFrame(first);
      watcher?.disconnect();
    };
  }, []);
  const whole = { from: 0, to: end };
  const x = (s: number) => share(whole, s) * width;
  const stepOf = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = Math.max(0, Math.min(1, (e.clientX - box.left) / Math.max(1, box.width)));
    return Math.round(at * end);
  };
  // A spike a column: the slowest step of the column, over a quarter of a step's time.
  let spikes = "";
  const columns = new Map<number, number>();
  for (const c of costs) {
    if (c.ms <= SPIKE_MS) continue;
    const column = Math.floor(x(c.step));
    columns.set(column, Math.max(columns.get(column) ?? 0, c.ms));
  }
  for (const column of columns.keys()) spikes += `M${column + 0.5} 20V9`;
  const ticks = keyframes.map((k) => `M${Math.round(x(k)) + 0.5} 23v4`).join("");
  const left = x(span.from);
  const right = x(span.to);
  const count = grouped(run);
  return (
    <div className={styles.row} data-row="act" role="group" aria-label={tx("The whole run")}>
      <span className={styles.name}>
        <b>{tx("This run")}</b>
        <small>{tx`${count} steps`}</small>
      </span>
      <div
        ref={track}
        className={styles.track}
        role="slider"
        tabIndex={-1}
        aria-label={tx("The whole run: press or drag to go there")}
        aria-valuemin={0}
        aria-valuemax={end}
        aria-valuenow={step}
        aria-valuetext={clock(step)}
        data-from={span.from}
        data-to={span.to}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setAiming(true);
          onAim(stepOf(e), false);
        }}
        onPointerMove={(e) => {
          const at = stepOf(e);
          setHover({ x: x(at), step: at });
          if (aiming) onAim(at, false);
        }}
        onPointerUp={(e) => {
          if (!aiming) return;
          setAiming(false);
          onAim(stepOf(e), true);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {width > 0 && (
          <svg width={width} height={HEIGHT} aria-hidden="true">
            <rect
              className={styles.bracket}
              x={Math.round(left) + 0.5}
              y={3.5}
              width={Math.max(4, Math.round(right - left) - 1)}
              height={23}
              rx={3}
            />
            <path className={styles.base} d={`M0 20.5H${width}`} />
            <path className={styles.spike} d={spikes} />
            <path className={styles.tick} d={ticks} />
            <path className={styles.now} d={`M${Math.round(x(step)) + 0.5} 0V${HEIGHT}`} />
          </svg>
        )}
        {hover && (
          <span className={styles.hover} style={{ left: Math.round(hover.x) }}>
            {`${clock(hover.step)} · `}
            {tx("step")} <b>{grouped(hover.step)}</b>
          </span>
        )}
      </div>
    </div>
  );
}
