/**
 * The watched value's row of the timeline (time frame 2): one field of one thing over the whole
 * run, as the engine plays the run again aside (`world.series`), past where the game stands to
 * the rail's end. A number is a line through the last value of each column, with its least-to-
 * most where a column holds more than one, the run's top and bottom written at the left, and a
 * point where the game stands with the value beside it; anything else is a mark where it
 * changes, with the new value beside it where there is room. A point of the lane under the
 * pointer is the one of its column (the least, the most or the last) nearest it, named with its
 * step; pressed, the game goes there and Why? answers beside it (LaneWhy.tsx). `WatchLabel`
 * goes under the row's name: the value where the game stands and the step, and the button that
 * stops watching. The foot places the row only while a value is watched.
 */
import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { LaneProps } from "./Lanes";
import { whyAtPoint } from "./pointWhy";
import { LaneWhy, oneplace } from "./LaneWhy";
import { useStudio } from "./store";
import { grouped } from "./time";
import { pointNear, setWatchShape, useWatch, valueAt, watchColumns, type WatchColumn, type WatchPoint } from "./watch";
import styles from "./Surface.module.css";
import lane from "./WatchLane.module.css";

/** A column every this many pixels. */
const EVERY = 2;
/** Room kept above the line and under it (the frame's line runs from 10 to 114 of the row's 124). */
const PAD = 10;
const FOOT = 10;
/** How many columns either side a point is looked for when the one under the pointer holds none. */
const NEAR = 6;
/** A character of the tag's code face, and its padding, to keep it inside the lane. */
const CHAR = 6.3;

/** A value as the row writes it: a number to at most two places, text and true/false as they are. */
export function valueText(value: unknown): string {
  if (typeof value === "number") return String(+value.toFixed(2));
  if (value === null || value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * Under the name: what the recorded run holds where the game stands and the step ("331.0 at
 * 14,184"), said as the recorded run's, and what the game holds now when that differs (a game
 * played by hand, or changed, has left the recording); and the button that stops watching.
 */
export function WatchLabel() {
  const tx = useTx();
  const watched = useWatch((s) => s.watched);
  const stretches = useWatch((s) => s.stretches);
  const now = useWatch((s) => s.now);
  const step = useStudio((s) => s.step);
  if (!watched) return null;
  const name = `${watched.name}.${watched.field}`;
  const recorded = valueAt(stretches, step);
  const recordedText = valueText(recorded);
  const nowText = valueText(now);
  const differs = now !== undefined && now !== null && recorded !== undefined && nowText !== recordedText;
  const value = oneplace(recorded);
  const at = grouped(step);
  return (
    <>
      <span className={styles.laneValue} title={tx("The value in the run the project records, at this step")}>
        {differs ? tx`${recordedText} recorded` : recorded === undefined ? "" : tx`${value} at ${at}`}
      </span>
      {differs && (
        <span
          className={styles.laneValue}
          title={tx("The value in the game as it stands now, as the Inspector shows it")}
        >
          {tx`${nowText} now`}
        </span>
      )}
      <button
        type="button"
        className={styles.watchStop}
        title={tx`Stop watching ${name}`}
        aria-label={tx`Stop watching ${name}`}
        onClick={() => void executeAction("studio.watch.stop")}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6" />
        </svg>
      </button>
    </>
  );
}

/** What the tag over a point says: which of its column it is, its value and its step. */
function usePointWords() {
  const tx = useTx();
  return (p: WatchPoint) => {
    const [value, step, from, to] = [oneplace(p.value), grouped(p.step), grouped(p.from), grouped(p.to)];
    if (p.from === p.to) return tx`${value} at step ${step} · press for Why?`;
    if (p.which === "highest") return tx`highest of ${from}–${to}: ${value} at step ${step} · press for Why?`;
    if (p.which === "lowest") return tx`lowest of ${from}–${to}: ${value} at step ${step} · press for Why?`;
    return tx`last of ${from}–${to}: ${value} at step ${step} · press for Why?`;
  };
}

export function WatchLane({ from, end, x, width, height }: LaneProps) {
  const tx = useTx();
  const watched = useWatch((s) => s.watched);
  const engine = useWatch((s) => s.engine);
  const stretches = useWatch((s) => s.stretches);
  const ahead = useWatch((s) => s.ahead);
  const problem = useWatch((s) => s.problem);
  const live = useWatch((s) => s.now);
  const step = useStudio((s) => s.step);
  const words = usePointWords();
  const [hover, setHover] = useState<{ x: number; y: number; point: WatchPoint } | null>(null);
  const count = Math.floor(width / EVERY);
  // The engine is asked for one stretch of the run a column.
  useEffect(() => setWatchShape(count, end, from), [count, end, from]);
  if (!watched) return null;
  if (engine === "older") {
    return <span className={styles.laneSaid}>{tx("The engine is older: it does not read a value over the run")}</span>;
  }
  if (problem) return <span className={styles.laneSaid}>{problem}</span>;
  // The run up to where the game stands, and the run kept ahead of it, not over each other.
  const reached = stretches.at(-1)?.to ?? -1;
  const whole = [...stretches, ...ahead.filter((s) => s.from > reached)];
  const columns = watchColumns(whole, count, (s) => x(s) / EVERY);
  const numbers = columns.flatMap((c) => [c?.min, c?.max]).filter((v): v is number => typeof v === "number");
  if (numbers.length === 0) return <Changes columns={columns} height={height} width={width} />;
  const top = Math.max(...numbers);
  const bottom = Math.min(...numbers);
  const y = (v: number) => (top === bottom ? height / 2 : PAD + ((top - v) / (top - bottom)) * (height - FOOT - PAD));
  let line = "";
  let band = "";
  let open = false;
  columns.forEach((c, i) => {
    // A column no stretch fell in is crossed by the line; one where the thing was not, breaks it.
    if (!c) return;
    const cx = i * EVERY + 1;
    const v = c.last;
    if (typeof v !== "number") {
      // The thing is not there in this column: the line breaks.
      open = false;
      return;
    }
    line += `${open ? "L" : "M"}${cx} ${y(v).toFixed(1)}`;
    open = true;
    if (typeof c.min === "number" && typeof c.max === "number" && y(c.min) - y(c.max) >= 1) {
      band += `M${cx + 0.5} ${y(c.max).toFixed(1)}V${y(c.min).toFixed(1)}`;
    }
  });
  const here = valueAt(stretches, step);
  const hereX = x(step);
  const right = hereX > width - 60;
  // The point of the column under the pointer, or of the nearest column that holds one.
  const aim = (px: number, py: number) => {
    const at = Math.floor(px / EVERY);
    for (let d = 0; d <= NEAR; d++) {
      for (const i of d ? [at - d, at + d] : [at]) {
        const point = pointNear(columns[i] ?? null, py, y);
        if (point) return { x: x(point.step), y: y(point.value), point };
      }
    }
    return null;
  };
  const tagText = hover ? words(hover.point) : "";
  const half = (tagText.length * CHAR + 14) / 2;
  return (
    <>
      <svg className={styles.watchTrack} width={width} height={height} aria-hidden="true">
        <path className={styles.watchBand} d={band} />
        <path className={styles.watchLine} d={line} />
        <text className={lane.scale} x={4} y={11}>
          {valueText(top)}
        </text>
        <text className={lane.scale} x={4} y={height - 3}>
          {valueText(bottom)}
        </text>
        {typeof here === "number" && (
          <>
            <circle className={lane.hereDot} cx={hereX} cy={y(here)} r={3.5} />
            <text
              className={lane.hereText}
              data-here=""
              x={hereX + (right ? -8 : 8)}
              y={y(here) + 4}
              textAnchor={right ? "end" : undefined}
            >
              {oneplace(here)}
            </text>
          </>
        )}
        {/* What the game holds now, when the run played here has left the recording. */}
        {typeof live === "number" && live !== here && (
          <circle className={styles.watchNow} cx={hereX} cy={y(Math.min(top, Math.max(bottom, live)))} r={3} />
        )}
        {hover && <circle className={lane.pointDot} cx={hover.x} cy={hover.y} r={3.5} />}
      </svg>
      {hover && <i className={lane.pointLine} style={{ left: hover.x }} />}
      <div
        className={lane.pointer}
        data-watch-point=""
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setHover(aim(e.clientX - box.left, e.clientY - box.top));
        }}
        onPointerLeave={() => setHover(null)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const box = e.currentTarget.getBoundingClientRect();
          const at = aim(e.clientX - box.left, e.clientY - box.top);
          if (at) void whyAtPoint({ step: at.point.step, x: at.x, y: at.y });
        }}
      />
      {hover && (
        <span
          className={lane.pointTag}
          data-testid="studio-watch-point"
          data-x={hover.x.toFixed(1)}
          style={{ left: Math.max(half + 2, Math.min(width - half - 2, hover.x)) }}
        >
          {tagText}
        </span>
      )}
      <LaneWhy width={width} height={height} />
    </>
  );
}

/** A value that is not a number: a mark where it changes, and the new value beside it where there is room. */
function Changes({ columns, height, width }: { columns: (WatchColumn | null)[]; height: number; width: number }) {
  const changes: { at: number; text: string }[] = [];
  let before: string | undefined;
  columns.forEach((c, i) => {
    if (!c) return;
    const text = valueText(c.last);
    if (text !== before) changes.push({ at: i * EVERY + 1, text });
    before = text;
  });
  return (
    <svg className={styles.watchTrack} width={width} height={height} aria-hidden="true">
      {changes.map((c, i) => {
        const room = (changes[i + 1]?.at ?? width) - c.at;
        return (
          <g key={c.at}>
            <path className={styles.watchLine} d={`M${c.at} ${PAD}V${height - PAD}`} />
            {room > c.text.length * 6.4 + 10 && (
              <text className={styles.costNote} x={c.at + 4} y={height / 2 + 4}>
                {c.text}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
