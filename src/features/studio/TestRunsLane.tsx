/**
 * A failing test's two runs on the timeline, as the frame's T3 draws them: the value that
 * differs over the run as accepted (dashed, "recorded") and as the game is now (solid,
 * "now"), on one scale; under it, the run marked in red from the first step that differs.
 */
import clsx from "clsx";
import { useEffect } from "react";
import { useTx } from "@/platform/i18n";
import type { LaneProps } from "./Lanes";
import { useGameTest } from "./gameTest";
import { setRunsShape, useTestRuns } from "./testRuns";
import { grouped } from "./time";
import { useStudio } from "./store";
import { useTrial } from "./trial";
import { watchColumns, type Stretch, type WatchColumn } from "./watch";
import { valueText } from "./WatchLane";
import stretched from "./Stretch.module.css";
import styles from "./Surface.module.css";
import own from "./TestRuns.module.css";

/** Pixels a column of the lane. */
const EVERY = 2;
const PAD = 5;

/** A path through the last value of each column, broken where a column has no number. */
function path(columns: (WatchColumn | null)[], y: (v: number) => number): string {
  let d = "";
  let open = false;
  columns.forEach((c, i) => {
    if (!c) return;
    if (typeof c.last !== "number") {
      open = false;
      return;
    }
    d += `${open ? "L" : "M"}${i * EVERY + 1} ${y(c.last).toFixed(1)}`;
    open = true;
  });
  return d;
}

/** The last column that has a number, for the line's own word at its end. */
function lastNumber(columns: (WatchColumn | null)[]): { i: number; v: number } | null {
  for (let i = columns.length - 1; i >= 0; i--) {
    const v = columns[i]?.last;
    if (typeof v === "number") return { i, v };
  }
  return null;
}

/** Under the row's name: what the row draws. */
export function RunsLabel() {
  const tx = useTx();
  const comparing = useTrial((s) => s.comparing);
  const step = useStudio((s) => s.step);
  const now = useTestRuns((s) => s.now);
  const accepted = useTestRuns((s) => s.accepted);
  // While before and after are compared: what the value is now and what it was in the run as
  // accepted, at the step shown ("316.7 ← 331"); one number where the two are the same.
  if (comparing) {
    const [is, was] = [valueAt(now, step), valueAt(accepted, step)];
    if (is !== null && was !== null) {
      return (
        <span className={styles.laneValue} data-runs-at={step}>
          {is === was ? valueText(is) : `${valueText(is)} ← ${valueText(was)}`}
        </span>
      );
    }
  }
  return <span className={styles.laneValue}>{tx("both runs")}</span>;
}

/**
 * The value at one step of a run read as stretches, when it is known: a stretch that holds one
 * value all along says it; one that holds several over its steps does not say which is this step's.
 */
export function valueAt(run: readonly Stretch[], step: number): number | null {
  const at = run.find((s) => s.from <= step && step <= s.to);
  if (!at || typeof at.last !== "number") return null;
  return at.from === at.to || at.min === at.max ? at.last : null;
}

export function TestRunsLane({ from, end, x, width, height }: LaneProps) {
  const tx = useTx();
  const differs = useTestRuns((s) => s.differs);
  const now = useTestRuns((s) => s.now);
  const accepted = useTestRuns((s) => s.accepted);
  const count = Math.floor(width / EVERY);
  useEffect(() => setRunsShape(count, end, from), [count, end, from]);
  if (!differs) return null;
  const ours = watchColumns(now, count, (s) => x(s) / EVERY);
  const theirs = watchColumns(accepted, count, (s) => x(s) / EVERY);
  const numbers = [...ours, ...theirs]
    .flatMap((c) => [c?.min, c?.max])
    .filter((v): v is number => typeof v === "number");
  if (numbers.length === 0) return null;
  const top = Math.max(...numbers);
  const bottom = Math.min(...numbers);
  const y = (v: number) => (top === bottom ? height / 2 : PAD + ((top - v) / (top - bottom)) * (height - 2 * PAD));
  const endOurs = lastNumber(ours);
  const endTheirs = lastNumber(theirs);
  // Each line's word at its end, clear of the lines: "recorded" above its own line (below it
  // only where the line runs at the row's top), "now" under its own.
  const above = endTheirs ? y(endTheirs.v) - 4 : 0;
  const wordTheirs = endTheirs ? (above >= 10 ? above : y(endTheirs.v) + 12) : 0;
  let wordOurs = endOurs ? Math.min(height - 2, y(endOurs.v) + 11) : 0;
  // Where the two lines run close, "now" takes the next line of type down so the words never touch.
  if (endTheirs && endOurs && Math.abs(wordOurs - wordTheirs) < 11) wordOurs = Math.min(height - 2, wordTheirs + 11);
  return (
    <svg className={styles.watchTrack} width={width} height={height} aria-hidden="true" data-testid="studio-test-runs">
      <path className={styles.runsAccepted} d={path(theirs, y)} />
      <path className={clsx(styles.watchLine, own.now)} d={path(ours, y)} />
      <text className={styles.costNote} x={4} y={11}>
        {valueText(top)}
      </text>
      <text className={styles.costNote} x={4} y={height - 3}>
        {valueText(bottom)}
      </text>
      {endTheirs && (
        <text className={styles.runsWord} x={width - 4} y={wordTheirs} textAnchor="end">
          {tx("recorded")}
        </text>
      )}
      {endOurs && (
        <text className={clsx(styles.runsWord, own.nowWord)} x={width - 4} y={wordOurs} textAnchor="end">
          {tx("now")}
        </text>
      )}
    </svg>
  );
}

/** Under the Differs row's name: from which step. */
export function DiffersLabel() {
  const tx = useTx();
  const differs = useTestRuns((s) => s.differs);
  const stretch = useStretch();
  // Only a stretch is known: the row says so, and its lane draws the stretch (StretchLane).
  if (!differs) return stretch ? <span className={styles.laneValue}>{tx("in a stretch")}</span> : null;
  const from = grouped(differs.step);
  return <span className={styles.laneValue}>{tx`from step ${from}`}</span>;
}

/** What differs: the value, and how many more values do. */
function values(thing: string, field: string, more: number, tx: ReturnType<typeof useTx>): string {
  const what = `${thing}.${field}`;
  return more > 0 ? (more === 1 ? tx`${what} and 1 more value` : tx`${what} and ${more} more values`) : what;
}

/** The run in red from the first step that differs, with what differs there and how far. */
export function DiffersLane(props: LaneProps) {
  const { x, width, height } = props;
  const tx = useTx();
  const differs = useTestRuns((s) => s.differs);
  if (!differs) return <StretchLane {...props} />;
  if (width <= 0) return null;
  const at = Math.round(x(differs.step));
  const step = grouped(differs.step);
  const more = differs.more;
  // The frame's measures in the row's 26: the red 3 thick from 17, a mark down to it from 5.
  // Red as far as the run still differs: to the recording's end, or to the last step that
  // differs when the engine names one; an engine that does not say is drawn to the rail's end.
  const until = differs.until;
  const stop = typeof until === "number" ? Math.max(at + 1, Math.round(x(until))) : width;
  const what = values(differs.thing, differs.field, more, tx);
  const said =
    until === null
      ? tx`${what}, to the end`
      : typeof until === "number"
        ? tx`${what}, to step ${grouped(until)}`
        : what;
  return (
    <svg
      className={styles.watchTrack}
      width={width}
      height={height}
      aria-hidden="true"
      data-testid="studio-test-differs"
    >
      <path className={clsx(styles.runsDiffers, own.differs)} d={`M${at} 18.5H${stop}`} />
      <path className={own.from} d={`M${at + 0.5} 5V20`} />
      <text className={clsx(styles.runsStepText, own.fromWord)} x={at - 6} y={15} textAnchor="end">
        {tx`step ${step}`}
      </text>
      <text className={styles.runsWord} x={at + 6} y={13}>
        {said}
      </text>
    </svg>
  );
}

/** The stretch a run the engine could not place more closely lies in, while no step is named. */
export function useStretch(): { from: number; to: number } | null {
  return useGameTest((s) =>
    s.result && !s.result.passed && s.result.own && s.result.step === null ? (s.result.stretch ?? null) : null,
  );
}

/**
 * The stretch in red dashed: the run differs somewhere in it, and the engine has not named the
 * step, so the line is not solid.
 */
function StretchLane({ x, width, height }: LaneProps) {
  const tx = useTx();
  const stretch = useStretch();
  if (!stretch || width <= 0) return null;
  const from = Math.round(x(stretch.from));
  const to = Math.max(from + 1, Math.round(x(stretch.to)));
  const mid = Math.round(height / 2);
  const start = grouped(stretch.from);
  const end = grouped(stretch.to);
  return (
    <svg
      className={styles.watchTrack}
      width={width}
      height={height}
      aria-hidden="true"
      data-testid="studio-test-stretch"
    >
      <path className={stretched.line} d={`M${from} ${mid}H${to}`} />
      <text className={styles.runsWord} x={from + 6} y={mid - 4}>
        {tx`somewhere in steps ${start}–${end}`}
      </text>
    </svg>
  );
}
