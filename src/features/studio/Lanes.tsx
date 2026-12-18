/**
 * The timeline's lanes: what the game sent as events, a mark a step that sent any, and what
 * each step took as the engine measured it, a bar a column (the slowest step of the column),
 * over a quarter of a step's time in the caution colour. A press on an event mark goes to its
 * step; a press on a bar opens the Profiler on that step. Every number is the engine's; an
 * engine that does not say one is said to be older.
 *
 * `EventsLane` and `CostLane` draw one track each, on the scale the foot gives them
 * (`x(step)`, pixels from the track's left edge); the foot draws their names, and
 * `CostLabel` is what goes under the cost row's name. The foot (Thread.tsx) places them.
 */
import { gameBehind, usePace } from "./gamePace";
import { useEffect, type MouseEvent as ReactMouseEvent } from "react";
import { create } from "zustand";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { eventMarks, eventWords, markText, TOUCHES, useGameEvents, type GameEvent } from "./gameEvents";
import { useTestRuns } from "./testRuns";
import { costColumns, setCostShape, SPIKE_MS, useStepCost, type StepCost } from "./stepCost";
import { useStudio } from "./store";
import { clock, grouped } from "./time";
import styles from "./Surface.module.css";
import { useOnlyRead } from "./onlyRead";
import { useAhead } from "./ahead";
import { useNewRun } from "./kept";
import { useRecord } from "./record";
import { useWatch } from "./watch";
import { placed } from "./placeNames";

/** Where a lane draws: the stretch of the run the rail shows, a step's place in pixels, and its box. */
export interface LaneProps {
  /** The first step the rail shows: 0 but in a window of a long run. */
  from: number;
  end: number;
  x: (step: number) => number;
  width: number;
  height: number;
}

/** What a step took, as the lane says it. */
const ms = (cost: StepCost) => cost.ms.toFixed(2);

/** A bar every this many pixels, one wide. */
const BAR_EVERY = 2;
/** Marks nearer than this many pixels are one mark. */
const MARK_EVERY = 6;
/** The size of an event's mark. */
const MARK = 8;

/** The step under the pointer on the cost row, for its label. */
const useAim = create<{ aim: StepCost | null }>(() => ({ aim: null }));

/**
 * What a bunch of one name says after its last mark: the engine's events in words ("15
 * contacts"), a game's own by its name and how many ("coin_taken ×5").
 */
function bunchText(name: string, count: number): string {
  return eventWords(name, count);
}

/** The time a step has at sixty steps a second. */
const STEP_HAS_MS = 1000 / 60;

/** The events lane's track: what the game sent as it was played here, up to where it stands. */
export function EventsLane(props: LaneProps) {
  const tx = useTx();
  const engine = useGameEvents((s) => s.engine);
  const held = useGameEvents((s) => s.events);
  const step = useStudio((s) => s.step);
  // Past the moment gone back to, the same run's events as the engine gave them (ahead.ts).
  const ahead = useAhead((s) => (s.ahead && s.ahead.to > step ? s.ahead : null));
  const events = ahead ? [...held.filter((e) => e.step <= step), ...ahead.events.filter((e) => e.step > step)] : held;
  if (engine === "older") {
    return <span className={styles.laneSaid}>{tx("The engine is older: it does not say what the game sent")}</span>;
  }
  return <EventMarks {...props} events={events} upTo={ahead ? ahead.to : step} />;
}

/** The accepted run's events, over the whole rail, for a failing test's Recorded row (T3). */
export function RecordedEventsLane(props: LaneProps) {
  const events = useTestRuns((s) => s.events);
  return <EventMarks {...props} events={events} upTo={props.end} />;
}

/** Events as marks at their steps on the lane's middle line, bunched where they touch. */
function EventMarks({
  from,
  end,
  x,
  width,
  height,
  events,
  upTo,
}: LaneProps & { events: readonly GameEvent[]; upTo: number }) {
  const tx = useTx();
  const said = (step: string) => tx`step ${step}`;
  // Marks near enough to touch are one: the first step of them stands for all.
  // Only what happened in the stretch the rail shows.
  const marks = eventMarks(events.filter((e) => e.step <= upTo && e.step >= from && e.step <= end));
  // `name`: the one name every event of the mark has, else null; `count`: how many events.
  const shown: { step: number; text: string; at: number; name: string | null; count: number }[] = [];
  for (const mark of marks) {
    const at = Math.round(x(mark.step));
    const text = `${clock(mark.step)} · ${said(grouped(mark.step))}\n${markText(mark)}`;
    const one = mark.names.length === 1 ? mark.names[0]!.name : null;
    const count = mark.names.reduce((sum, n) => sum + n.count, 0);
    const last = shown.at(-1);
    if (last && at - last.at < MARK_EVERY) {
      last.text += `\n${text}`;
      last.name = last.name === one ? one : null;
      last.count += count;
    } else shown.push({ step: mark.step, at, text, name: one, count });
  }
  // The last mark of a run of marks of one name says the name, and how many, where there is room.
  const named: { at: number; text: string }[] = [];
  let run = 0;
  shown.forEach((m, i) => {
    run = m.name !== null && i > 0 && shown[i - 1]!.name === m.name ? run + m.count : m.count;
    const next = shown[i + 1];
    if (m.name === null || (next && next.name === m.name)) return;
    const text = bunchText(m.name, run);
    const room = (next ? next.at : width) - m.at - MARK;
    if (room > text.length * 6.4 + 8) named.push({ at: m.at + MARK, text });
  });
  return (
    <>
      {width > 0 &&
        shown.map((m) => (
          <button
            key={m.step}
            type="button"
            className={m.name !== null && TOUCHES.has(m.name) ? styles.eventTick : styles.eventMark}
            data-touch={m.name !== null && TOUCHES.has(m.name) ? "" : undefined}
            style={{ left: m.at - MARK / 2, top: Math.round((height - MARK) / 2) }}
            title={m.text}
            aria-label={m.text.split("\n").slice(0, 2).join(": ")}
            data-step={m.step}
            onClick={(e) => {
              e.stopPropagation();
              void executeAction("studio.game.seek", m.step);
            }}
          />
        ))}
      {width > 0 &&
        named.map((n) => (
          <span key={n.at} className={styles.eventName} style={{ left: n.at, top: Math.round((height - 12) / 2) }}>
            {n.text}
          </span>
        ))}
    </>
  );
}

/** The cost row's track: one bar a column, and each spike a button to the Profiler. */
export function CostLane({ from, end, x, width, height }: LaneProps) {
  const tx = useTx();
  const said = (step: string) => tx`step ${step}`;
  const spike = (step: string, took: string) => tx`Step ${step} took ${took} ms: where the time went`;
  const engine = useStepCost((s) => s.engine);
  const held = useStepCost((s) => s.steps);
  const stood = useStudio((s) => s.step);
  // Past the moment gone back to, the same run's step costs as the engine gave them (ahead.ts).
  const ahead = useAhead((s) => (s.ahead && s.ahead.to > stood ? s.ahead : null));
  const steps = ahead ? [...held.filter((s) => s.step <= stood), ...ahead.costs.filter((s) => s.step > stood)] : held;
  const count = Math.floor(width / BAR_EVERY);
  // The engine is asked for one stretch of steps a column.
  // (Not while the row is not drawn: beside the text the small rail asks, CodeRail.tsx.)
  useEffect(() => {
    if (count > 0) setCostShape(count, end, from);
  }, [count, end, from]);
  const columns = costColumns(steps, count, (step) => x(step) / BAR_EVERY);
  const slowest = columns.reduce((most, c) => Math.max(most, c?.ms ?? 0), 0);
  // While the game makes fewer steps than it should, the line is the whole time a step has
  // (16.7 ms at sixty a second): the steps over it are why it is late.
  const late = usePace((s) => s.pace !== null && gameBehind(s.pace));
  // A game opened only to read made no step: there is nothing to hold a step's time against.
  const unrun = useOnlyRead();
  const over = late ? STEP_HAS_MS : SPIKE_MS;
  // The row is as tall as the slowest step, and never less than its line.
  const scale = Math.max(over * 1.25, slowest);
  // Bars stand on a floor 4 over the row's line, and rise at most to 4 short of the top (the frame's).
  const floor = height - 3;
  const room = Math.max(1, floor - 4);
  let calm = "";
  let busy = "";
  let spikes = "";
  // The spike's height, and the slowest step drawn, for their words.
  const line = Math.round(floor - (over / scale) * room) + 0.5;
  const top = columns.reduce<StepCost | null>((most, c) => (c && (!most || c.ms > most.ms) ? c : most), null);
  const worst = useStepCost((s) => s.worst);
  columns.forEach((c, i) => {
    if (!c) return;
    const h = Math.max(1, Math.round((c.ms / scale) * room));
    const bar = `M${i * BAR_EVERY + 0.5} ${floor}v-${h}`;
    if (c.ms > over) spikes += bar;
    else if (!late && c.ms > SPIKE_MS / 5) busy += bar;
    else calm += bar;
  });
  const columnAt = (e: ReactMouseEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return columns[Math.floor((e.clientX - box.left) / BAR_EVERY)] ?? null;
  };
  if (engine === "older") {
    return <span className={styles.laneSaid}>{tx("The engine is older: it does not say what a step took")}</span>;
  }
  return (
    <div
      className={styles.costTrack}
      style={{ width, height }}
      onPointerMove={(e) => useAim.setState({ aim: columnAt(e) })}
      onPointerLeave={() => useAim.setState({ aim: null })}
      onClick={(e) => {
        e.stopPropagation();
        const at = columnAt(e);
        if (at) void executeAction("studio.profiler.showStep", at.step);
      }}
    >
      <svg className={styles.costBars} width={width} height={height} aria-hidden="true">
        {/* A quarter of the time a step has: over it, a step is a spike. */}
        {!unrun && <path className={styles.costLine} d={`M0 ${line}H${width}`} />}
        {!late && !unrun && (
          <text className={styles.costNote} x={width - 24} y={line < 12 ? line + 10 : line - 3.5}>
            {`${SPIKE_MS} ms`}
          </text>
        )}
        <path className={styles.costCalm} d={calm} />
        <path className={styles.costBusy} d={busy} />
        <path className={styles.costSpike} d={spikes} />
        {/* Over the bars, at the lane's top right, on the lane's own colour so no bar runs through it. */}
        {late && (
          <text className={styles.costNoteLate} x={width - 4} y={10} textAnchor="end">
            {tx("the line is 16.7 ms · 60 a second")}
          </text>
        )}
        {!late && top && top.ms > SPIKE_MS && (
          <text
            className={styles.costNote}
            data-slow=""
            data-testid="studio-cost-slowest"
            x={Math.round(x(top.step)) + 8}
            y={Math.max(10, floor - Math.round((top.ms / scale) * room) + 8)}
            // The words name a step: a press on them goes to that step, not to the one under them.
            onClick={(e) => {
              e.stopPropagation();
              void executeAction("studio.profiler.showStep", top.step);
            }}
          >
            {[`${top.ms.toFixed(1)} ms`, said(grouped(top.step)), worst.find((w) => w.step === top.step)?.script]
              .filter(Boolean)
              .join(" · ")}
          </text>
        )}
      </svg>
      {/* The spikes are buttons too, so a key and a reader reach them. */}
      {columns
        .filter((c): c is StepCost => c !== null && c.ms > over)
        .map((c) => (
          <button
            key={c.step}
            type="button"
            className={styles.costSpikeKey}
            style={{ left: Math.round(x(c.step)) - 3 }}
            aria-label={spike(grouped(c.step), ms(c))}
            onClick={(e) => {
              e.stopPropagation();
              void executeAction("studio.profiler.showStep", c.step);
            }}
          />
        ))}
    </div>
  );
}

/** Under the cost row's name: what the step the game stands at took, or the step under the pointer. */
export function CostLabel() {
  const tx = useTx();
  const atStep = (took: string, step: string) => tx`${took} ms at step ${step}`;
  const engine = useStepCost((s) => s.engine);
  const here = useStepCost((s) => s.here);
  const aim = useAim((s) => s.aim);
  // Under a watched value, while a run is recorded or named, and along a new run, the frames
  // (time 2, 7 and 5) draw the row by its name alone; time frame 1 and the window's draw the value.
  const watched = useWatch((s) => s.watched !== null);
  const recording = useRecord((s) => s.phase !== "idle");
  const newRun = useNewRun((s) => s.run !== null);
  if (engine !== "answers" || watched || recording || newRun) return null;
  const shown = aim ?? here;
  if (!shown) return null;
  return <span className={styles.laneValue}>{aim ? atStep(ms(shown), grouped(aim.step)) : tx`${ms(shown)} ms`}</span>;
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ EventsLane, CostLane, CostLabel });
