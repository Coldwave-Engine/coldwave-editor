import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import clsx from "clsx";
import { useShallow } from "zustand/react/shallow";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { oneChangeWords, reloadWords } from "./markWords";
import { renamedFrom } from "./renames";
import { redoWords, undoWords } from "./undoWords";
import { T } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import { CostLabel, CostLane, EventsLane, RecordedEventsLane, type LaneProps } from "./Lanes";
import { useWatch } from "./watch";
import { WatchLabel, WatchLane } from "./WatchLane";
import { CodeFoot } from "./CodeFoot";
import { CodeRail } from "./CodeRail";
import { useTwoHandsShown } from "./twoHands";
import { HandLanes } from "./HandLanes";
import { ClipLanes, useClipSay } from "./ClipLanes";
import { DiffersLabel, DiffersLane, RunsLabel, TestRunsLane, useStretch } from "./TestRunsLane";
import { useTestRuns } from "./testRuns";
import { lastShown, onShown } from "./frames";
import { errorStatus, usePause } from "./pause";
import { LoopButton } from "./LoopButton";
import { cancelScrub, endScrub, scrubTo, useReach, useWindingNote } from "./scrub";
import { useProblemCount } from "./problemCount";
import { useGameTest } from "./gameTest";
import { StopAt, StopFoot } from "./StopHeld";
import { EditsLane, SeekLine, useSeekShown } from "./SeekLine";
import { StopKeys, StoppedAt, StopLine } from "./StopPanel";
import { NewRunEnd, NewRunMarks, RunSaid, TestPlace, useRunSaid } from "./NewRun";
import { useKept, useNewRun } from "./kept";
import { DebugPanel } from "./DebugPanel";
import { useArrangement } from "./arrangement";
import { ActStrip } from "./ActStrip";
import { around, isWindow, keepSpan, railEnd, share, spanFor, stepAt, useSpan, zoomed, type Span } from "./span";
import { useStepCost } from "./stepCost";
import { NameTest, RecordButton, RecordLine, useRecordSaid } from "./RecordRun";
import { sayingNow, useSaying, useSayingNow } from "./saying";
import { useRecord } from "./record";
import { useHeld } from "./held";
import { saidAnchor, SaidLine, SaidList } from "./SaidLine";
import { useSaid } from "./said";
import { stopOf } from "./stop";
import { timelineEnd } from "./model";
import { planMarks, type RailMark } from "./rail";
import { clock, grouped } from "./time";
import { InputLane } from "./InputLane";
import { useRunPlayback } from "./runFile";
import { Stats } from "./ThreadStats";
import { useSame } from "./settled";
import { useStudio } from "./store";
import { StrokeLine, useStrokeShown } from "./TilePaint";
import { useTweaks } from "./tweaks";
import { useTrial } from "./trial";
import { namesOf, partMark } from "./parts";
import { fileMark } from "./adding";
import { useAddSay } from "./AddButton";
import dockLine from "./DockLine.module.css";
import { PaceLine } from "./Pace";
import { gameBehind, picturesBehind, usePace } from "./gamePace";
import { OpenPanel } from "./OpenPanel";
import { ScriptHolds } from "./ScriptHolds";
import { Ruler } from "./TimeRuler";
import { GridLines, GridTicks } from "./TimeGrid";
import grid from "./TimeGrid.module.css";
import { CaretPlace } from "./CodeDock";
import { LandingTab, ProfilerTab, TestsTab } from "./DockTabs";
import { GameDockTabs } from "./GameDockTabs";
import { FusionTab } from "./FusionTab";
import { useSavesSay } from "./SavesPanel";
import { useStateSay } from "./StatePanel";
import { toggleDock, useDock } from "./dock";
import { useStudioLayout } from "./layout";
import { engineRevision } from "@/platform/engineSettings";
import { DidNotOpen, OpenFoot, useUnopened } from "./Unopened";
import { NotRunLine, useGameRead } from "./ReadOnly";
import { useOnlyRead } from "./onlyRead";
import styles from "./Surface.module.css";
import { placed } from "./placeNames";

/** The step of the picture on screen while the game plays, the store's otherwise. */
function shownStep(step: number): number {
  return useStudio.getState().playing ? (lastShown()?.step ?? step) : step;
}

/** The marks whose first file is a thing's name, not a file. */
const OF_THINGS = new Set(["removed", "copied", "thingBack", "thingAgain"]);

/**
 * The foot under the game, as the published frame draws it: the transport row (where the
 * game is in its time, and the keys that move it), the timeline (a row a kind of thing that
 * happened, on one scale, with the moment on screen as a red line across them all), and the
 * dock line (what the game said, its problems). What a person says goes in the
 * conversation beside the game, the one place in the app to write to an agent.
 */
export function Thread() {
  // A script that failed part way through a step: the transport says so in the test's place.
  const held = useHeld();
  // A run being recorded has no test to say anything of yet.
  const recording = useRecord((s) => s.phase === "recording");
  const pause = usePause((s) => s.pause);
  const debugging = useDebugging();
  // Opened only to read: nothing has run, and the transport offers the other answer.
  const unrun = useOnlyRead();
  const unopened = useUnopened();
  const inCode = useStudioLayout((s) => s.layout) === "code";
  return (
    <footer className={styles.thread} data-debug={(debugging && pause !== null) || undefined}>
      <div className={styles.transport} data-transport="">
        <Keys />
        <Clock />
        <span className={styles.grow} data-grow="" />
        {unrun ? (
          <NotRunLine />
        ) : pause ? (
          // A script held at a line: where, in place of the test and the recording.
          <StoppedAt pause={pause} />
        ) : held ? (
          // A held game cannot be recorded: the stop's words alone, until the script is saved.
          <StopAt stop={held} />
        ) : (
          <>
            {unopened ? <DidNotOpen stop={unopened} /> : recording ? null : <TestPlace />}
            <RecordButton />
            <NameTest />
          </>
        )}
      </div>
      <Timeline />
      {inCode && <ScriptHolds />}
      {/* The Debug layout: under the ruler, the stop itself. */}
      {debugging && pause && <DebugPanel pause={pause} />}
      {/* Beside the text the column's foot is one line of its own; the dock's is under the editor. */}
      {inCode ? <CodeFoot /> : <Last />}
    </footer>
  );
}

/**
 * The timeline, and over its lanes the dock's open panel (the Profiler) with the ruler still
 * above it to drag, in the Game layout; in Code the dock is under the editor (CodeDock.tsx).
 */
function Timeline() {
  const gameLayout = useStudioLayout((s) => s.layout) === "studio";
  const docked = useDock((s) => s.panel);
  const panel = gameLayout ? docked : null;
  // A script held at a line opens the dock's Stopped panel over the lanes; going on shuts it.
  const pause = usePause((s) => s.pause);
  // In the Debug layout the stop has its own place under the ruler instead.
  const debugging = useDebugging();
  const atLine = pause !== null && !debugging;
  // In either layout's dock: over the lanes, or under the editor (code frame 2).
  useEffect(() => {
    if (atLine) useDock.setState({ panel: "stopped" });
    else useDock.setState((s) => (s.panel === "stopped" ? { panel: null } : s));
  }, [atLine]);
  // A held game says why in the timeline's place, at its height, so the picture stays put.
  const held = useHeld();
  // So does a game that did not open, of the problem it did not open with.
  const unopened = useUnopened();
  const read = useGameRead();
  return (
    <div className={styles.timeline} data-timeline="" data-panel={panel ?? undefined}>
      {held && <StopFoot stop={held} />}
      {unopened && !panel && <OpenFoot stop={unopened} game={read} />}
      <Time />
      <OpenPanel panel={panel} className={styles.dockPanel} assetsOwn />
    </div>
  );
}

/** Whether the Debug layout is in use: the Game layout, arranged for a script held at a line. */
function useDebugging(): boolean {
  const arrangement = useArrangement((s) => s.arrangement);
  const layout = useStudioLayout((s) => s.layout);
  return arrangement === "debug" && layout === "studio";
}

/** "step 14,212", as the clock says it: digits grouped, as the dock groups them. */
function shownSteps(at: number, tx: ReturnType<typeof useTx>): string {
  const step = grouped(at);
  return tx`step ${step}`;
}

/** Where the game is in its time: the moment on screen, the rail's length and the step. */
function Clock() {
  const tx = useTx();
  const step = useStudio((s) => s.step);
  // Gone back to a moment, the rail still reaches the end of the run kept after it.
  const reach = useReach();
  const end = railEnd(reach, timelineEnd(reach));
  const clockRef = useRef<HTMLSpanElement>(null);
  const stepRef = useRef<HTMLSpanElement>(null);
  const endRef = useRef<HTMLSpanElement>(null);
  // The run read last; a picture played past it is a longer run, so the end goes with it.
  const reachRef = useRef(reach);
  useEffect(() => {
    reachRef.current = reach;
  }, [reach]);
  // The clock follows every picture of a playing game without a render.
  useEffect(
    () =>
      onShown((shown) => {
        if (!useStudio.getState().playing) return;
        if (clockRef.current) {
          clockRef.current.textContent = clock(shown.step);
          clockRef.current.parentElement!.dataset.step = String(shown.step);
        }
        if (stepRef.current) stepRef.current.textContent = shownSteps(shown.step, tx);
        if (endRef.current && shown.step > reachRef.current && useRecord.getState().phase !== "recording") {
          const live = shown.step;
          const endText = clock(railEnd(live, timelineEnd(live)));
          endRef.current.textContent = `${tx`of ${endText}`} · `;
        }
      }),
    [tx],
  );
  const at = shownStep(step);
  const endText = clock(end);
  // A run being recorded has no end yet: the clock says so, in the colour of now.
  const recording = useRecord((s) => s.phase === "recording");
  // A script held at a line is inside a step of the game: the clock says which.
  const holdingAt = usePause((s) => s.pause?.step ?? null);
  const inside = holdingAt === null ? null : grouped(holdingAt);
  const unrun = useOnlyRead(); // a game that has not run has no run to be part way through
  return (
    <span className={clsx(styles.clock, grid.clock)} aria-label={tx("Step counter")} data-step={at}>
      <span ref={clockRef} className={styles.clockNow} data-recording={recording || undefined}>
        {clock(at)}
      </span>{" "}
      <span className={styles.clockOf} data-clock-of="">
        {inside !== null ? (
          tx`inside step ${inside}`
        ) : unrun ? (
          shownSteps(at, tx)
        ) : (
          <>
            {/* One string, so that the live end set over it is the text React updates. */}
            <span
              ref={endRef}
              className={styles.clockEnd}
            >{`${recording ? tx("recording") : tx`of ${endText}`} · `}</span>
            <span ref={stepRef}>{shownSteps(at, tx)}</span>
          </>
        )}
      </span>
    </span>
  );
}

/** One change on the rail. */
interface Mark extends RailMark {
  title: string;
  who: "you" | "other";
  failed?: boolean;
  data: Record<string, string | boolean>;
  open?: () => void;
}

function Time() {
  const tx = useTx();
  const beside = useStudioLayout((s) => s.layout === "code");
  const savedRun = useRunPlayback((s) => s.path !== null && s.steps > 0);
  const watched = useWatch((s) => (savedRun ? null : s.watched));
  const clips = useArrangement((s) => s.arrangement === "animation");
  // Both runs of a failing test (unless no accepted game is kept to read), or the stretch it differs in.
  const differs = useTestRuns((s) => (!savedRun && s.problem === null ? s.differs : null));
  const stretch = useStretch();
  const step = useStudio((s) => s.step);
  const reloads = useStudio((s) => s.reloads);
  const yours = useTrial((s) => s.yours);
  const decisions = useTrial((s) => s.decisions);
  const asking = useTrial((s) => s.asking);
  const onTrial = useTrial((s) => s.changes.length);
  const written = useTweaks((s) => s.written);
  const stopped = useStudio((s) => s.problemAt === "step" && s.problem !== null);
  // Gone back to a moment, the rail still reaches the end of the run kept after it.
  const reach = useReach();
  const end = railEnd(reach, timelineEnd(reach));
  // The stretch the lanes show: all of a short run; of a long one, or one zoomed into, a window.
  const kept = useSpan((s) => s.kept);
  const together = useTwoHandsShown();
  const span = useSame(spanFor(end, shownStep(step), kept));
  const windowed = isWindow(span, end);
  const newRun = useNewRun((s) => s.run);
  // Beside the text the rail is the frame's small one, with its own ticks (TimeRuler.tsx).
  const small = useStudioLayout((s) => s.layout) === "code";
  const rows = useRef<HTMLDivElement>(null);
  useZoom(rows, span, end);
  const nowRef = useRef<HTMLElement>(null);
  // The red line follows every picture of a playing game without a render.
  useEffect(
    () =>
      onShown((shown) => {
        if (!useStudio.getState().playing || !nowRef.current) return;
        nowRef.current.style.left = `${Math.max(0, Math.min(100, share(span, shown.step) * 100))}%`;
      }),
    [span],
  );
  const inside = (s: number) => s >= span.from && s <= span.to;
  const place = (s: number) => `${Math.max(0, Math.min(100, share(span, s) * 100))}%`;
  const at = place(shownStep(step));
  // Every change is a mark, in the order they happened: saved scripts, values set, decisions.
  const marks: Mark[] = [
    ...reloads.map((r): Mark => {
      // A script the person just made is made, not changed (markWords.ts).
      const { label, you } = reloadWords(r, reloads, decisions, yours.includes(r.number), tx, renamedFrom);
      return {
        key: `reload:${r.number}`,
        step: r.step,
        label,
        title: r.ok ? label : (r.error ?? label),
        who: you ? "you" : "other",
        failed: !r.ok,
        data: { "data-ok": r.ok },
      };
    }),
    ...written.map((w): Mark => {
      const what = w.what;
      const label = tx`You set ${what}`;
      return { key: `set:${w.id}`, step: w.step, label, title: label, who: "you", data: { "data-set": "" } };
    }),
    ...decisions.map((d): Mark => {
      const file = d.files[0] ?? "";
      const count = d.files.length;
      const one = count === 1;
      // A part put on a thing or taken off names the thing and the part; any other mark is worded here.
      const ofPart = partMark(d) ?? fileMark(d) ?? oneChangeWords(d, tx);
      const plain =
        d.kind === "removed"
          ? tx`Deleted ${file}`
          : d.kind === "copied"
            ? tx`Duplicated ${file}`
            : d.kind === "thingBack"
              ? d.what === "copied"
                ? tx`Undone: Duplicate ${file}`
                : tx`Undone: Delete ${file}`
              : d.kind === "thingAgain"
                ? d.what === "copied"
                  ? tx`Redone: Duplicate ${file}`
                  : tx`Redone: Delete ${file}`
                : d.kind === "valueBack"
                  ? tx`Undone: ${file}`
                  : d.kind === "valueAgain"
                    ? tx`Redone: ${file}`
                    : d.kind === "yours"
                      ? tx`Kept ${file}: you edited it`
                      : d.kind === "unkept"
                        ? one
                          ? tx`${file} is on trial again`
                          : tx`${count} files are on trial again`
                        : d.kind === "kept"
                          ? one
                            ? tx`You kept ${file}`
                            : tx`You kept ${count} files`
                          : d.kind === "putBack"
                            ? one
                              ? tx`You put back ${file}`
                              : tx`You put back ${count} files`
                            : one
                              ? tx`You brought back ${file}`
                              : tx`You brought back ${count} files`;
      const label = ofPart ?? plain;
      return {
        key: `decision:${d.id}`,
        step: d.step,
        label,
        // A thing's mark names the thing; pointed at, it says the file too.
        title: `${label}\n${d.files.slice(ofPart ? namesOf(d) : OF_THINGS.has(d.kind) ? 1 : 0).join("\n")}`,
        who: "you",
        data: { "data-decision": d.kind },
        open: () => void executeAction("studio.trial.showRequest", d.at),
      };
    }),
  ];
  // Undo is about to take back a decision, or redo to make one again: said here first, done on the second press.
  if (asking) {
    const undo = asking.direction === "redo" ? redoWords(asking, tx) : undoWords(asking, tx);
    const label = tx`${undo} · press again`;
    marks.push({
      key: `asking:${asking.number}`,
      step: asking.step,
      label,
      title: `${label}\n${asking.files.join("\n")}`,
      who: "you",
      data: { "data-asking": asking.kind },
    });
  }
  // A cluster's lead says all of what it stands for when pointed at: each mark's full
  // title (an error's own words), not its short label.
  const shown = marks.filter((m) => inside(m.step));
  const plan = planMarks(
    shown.map((m) => ({ key: m.key, step: m.step - span.from, label: m.title })),
    span.to - span.from,
    shownStep(step) - span.from,
  );
  return (
    <div ref={rows} className={styles.rows}>
      {/* Under every lane, a faint line at each time the ruler writes. */}
      {!small && <GridLines span={span} underAct={windowed} />}
      {/* A window of the run: the whole of it above the ruler, the window a bracket on it. */}
      {windowed && <Act end={end} reach={reach} span={span} step={shownStep(step)} />}
      <div className={styles.row} data-row="time">
        <span className={styles.rowName} data-head="">
          {tx("Timeline")}
        </span>
        <div className={styles.track}>
          <Ruler span={span} />
          {beside && <CodeRail span={span} />}
          {!small && <GridTicks span={span} />}
          {newRun && <NewRunMarks run={newRun} span={span} at={shownStep(step)} />}
          <Scrub span={span} step={shownStep(step)} />
          {/* Every change is a diamond on the ruler, named with its time when pointed at. */}
          <div className={styles.time} role="group" aria-label={tx("Time and changes")}>
            {shown.map((m) => {
              const p = plan.get(m.key)!;
              return (
                <i
                  key={m.key}
                  className={clsx(styles.tick, m.failed && styles.tickFailed)}
                  {...m.data}
                  data-who={m.who}
                  data-lead={p.lead || undefined}
                  data-near={p.near || undefined}
                  data-hang={p.hang}
                  onClick={m.open}
                  style={{ left: place(m.step) }}
                  title={
                    p.lead && p.more > 0 ? `${clock(m.step)}\n${p.all.join("\n")}` : `${clock(m.step)} · ${m.title}`
                  }
                >
                  <span className={styles.tickLabel}>{m.label}</span>
                </i>
              );
            })}
            {onTrial > 0 && (
              <button
                type="button"
                className={styles.trialTick}
                style={{ left: at }}
                data-trial=""
                title={tx("A change is on trial: decide in the conversation")}
                aria-label={tx("A change is on trial: decide in the conversation")}
                onClick={() => void executeAction("studio.trial.show")}
              />
            )}
            {stopped && <i className={clsx(styles.tick, styles.tickFailed)} style={{ left: at }} data-stop="" />}
          </div>
        </div>
      </div>
      {/* While the two hands' card is shown its test lanes are the lanes (agents frame 8). */}
      {/* The Animation layout's lanes: which clip a thing plays, and what its frames sent. */}
      {together ? null : clips ? (
        <ClipLanes span={span} />
      ) : (
        <>
          {/* Gone back, the person's edits (T4). While a test fails its two runs (T3) are the lanes (events, the
              value they part on, where), and Input and Step cost are back once it passes; a watched value (T2) is Input's. */}
          <EditsLane span={span} />
          {!differs && !watched && (
            <div className={styles.row} data-row="input">
              <span className={styles.rowName}>{tx("Input")}</span>
              <div className={styles.track}>
                <InputLane span={span} />
              </div>
            </div>
          )}
          {differs && (
            <LaneRow name={tx("Recorded")} row="recorded" span={span} height={26} lane={RecordedEventsLane} />
          )}
          <LaneRow name={differs ? tx("Now") : tx("Events")} row="events" span={span} height={26} lane={EventsLane} />
          {watched && (
            <LaneRow
              name={`${watched.name}.${watched.field}`}
              row="watch"
              span={span}
              height={124}
              lane={WatchLane}
              label={<WatchLabel />}
            />
          )}
          {differs && (
            <LaneRow
              name={`${differs.thing}.${differs.field}`}
              row="runs"
              span={span}
              height={76}
              lane={TestRunsLane}
              label={<RunsLabel />}
            />
          )}
          {(differs || stretch) && (
            <LaneRow
              name={tx("Differs")}
              row="differs"
              span={span}
              height={26}
              lane={DiffersLane}
              label={<DiffersLabel />}
            />
          )}
          {!differs && (
            <LaneRow
              name={tx("Step cost")}
              row="cost"
              span={span}
              height={watched ? 40 : 48}
              lane={CostLane}
              label={<CostLabel />}
            />
          )}
        </>
      )}
      {/* Everyone in the game, a lane a hand, while an agent is in it. */}
      <HandLanes span={span} top={windowed ? 31 : 0} />
      {/* A new run's lanes end where it has come to: under Input, which keeps the whole run's keys;
          drawn first, so that the moment on screen is the solid red line on top where they meet. */}
      {newRun && (
        <div className={styles.nowTrack} aria-hidden="true" style={{ top: (windowed ? 31 : 0) + 48 }}>
          <NewRunEnd run={newRun} span={span} at={shownStep(step)} />
        </div>
      )}
      {/* The moment on screen, across every row. */}
      <div className={styles.nowTrack} aria-hidden="true" data-now="" data-under-act={windowed || undefined}>
        <i ref={nowRef} className={styles.now} style={{ left: at }} />
      </div>
    </div>
  );
}

/**
 * A row whose track is drawn by a lane of its own (the Events and Step cost rows, Lanes.tsx):
 * the lane is given the rail's scale in pixels of the track, which is measured as it changes.
 */
function LaneRow({
  name,
  row,
  span,
  height,
  lane: Lane,
  label,
}: {
  name: string;
  row: string;
  span: Span;
  height: number;
  lane: (props: LaneProps) => ReactNode;
  label?: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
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
  return (
    <div className={styles.row} data-row={row} role="group" aria-label={name}>
      <span className={clsx(styles.rowName, label !== undefined && styles.rowNameTwo)} style={{ height }}>
        {label !== undefined ? <span>{name}</span> : name}
        {label}
      </span>
      <div ref={track} className={styles.track} style={{ height }}>
        <Lane
          from={span.from}
          end={span.to}
          x={(step) => share(span, step) * width}
          width={width}
          height={height - 1}
        />
      </div>
    </div>
  );
}

/** The act strip over a window of the run: a press or a drag on it moves the window and the game there. */
function Act({ end, reach, span, step }: { end: number; reach: number; span: Span; step: number }) {
  const costs = useStepCost((s) => s.act);
  const keyframes = useKept((s) => s.keyframes) ?? [];
  return (
    <ActStrip
      end={end}
      run={reach}
      span={span}
      step={step}
      keyframes={keyframes}
      costs={costs}
      onAim={(aimed, done) => {
        const at = Math.min(reach, aimed);
        keepSpan(around(at, span.to - span.from, end));
        if (done) void endScrub(at);
        else scrubTo(at);
      }}
    />
  );
}

/** ⌘ or ctrl and the wheel over the timeline zoom it about the step under the pointer. */
function useZoom(rows: RefObject<HTMLDivElement | null>, span: Span, end: number) {
  useEffect(() => {
    const at = rows.current;
    if (!at) return;
    const wheel = (e: WheelEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const track = at.querySelector<HTMLElement>(`[data-row="time"] .${styles.track}`);
      if (!track) return;
      e.preventDefault();
      const box = track.getBoundingClientRect();
      const under = stepAt(span, Math.max(0, Math.min(1, (e.clientX - box.left) / Math.max(1, box.width))));
      keepSpan(zoomed(span, under, e.deltaY > 0 ? 1.25 : 0.8, end));
    };
    at.addEventListener("wheel", wheel, { passive: false });
    return () => at.removeEventListener("wheel", wheel);
  }, [rows, span, end]);
}

/**
 * The rail as a scrubber: press on it and the game goes back to that moment; drag and the
 * picture follows through all that was played, and the game stands where the pointer lets
 * go. Only what has been played can be gone to: gone back, the run after the moment is kept,
 * and is reached again, until the game moves on from there.
 */
function Scrub({ span, step }: { span: Span; step: number }) {
  const tx = useTx();
  const reach = useReach();
  const ready = useStudio((s) => s.phase === "ready");
  const [aim, setAim] = useState<number | null>(null);
  const aimAt = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const along = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    return Math.min(reach, stepAt(span, along));
  };
  return (
    <div
      className={styles.scrub}
      role="slider"
      tabIndex={ready ? 0 : -1}
      aria-label={tx("Moment of the game")}
      aria-valuemin={0}
      aria-valuemax={Math.max(reach, step)}
      aria-valuenow={aim ?? step}
      aria-valuetext={clock(aim ?? step)}
      aria-disabled={!ready}
      onPointerDown={(e) => {
        if (!ready || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setAim(aimAt(e));
      }}
      onPointerMove={(e) => {
        if (aim === null) return;
        // The thumb is there at once; the picture follows as the game gives it.
        setAim(aimAt(e));
        scrubTo(aimAt(e));
      }}
      onPointerUp={(e) => {
        if (aim === null) return;
        setAim(null);
        void endScrub(aimAt(e));
      }}
      onPointerCancel={() => {
        setAim(null);
        void cancelScrub();
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") void executeAction("studio.game.stepBack");
        else if (e.key === "ArrowRight") void executeAction("studio.game.step");
        else if (e.key === "Home") void executeAction("studio.game.seek", 0);
        else return;
        e.preventDefault();
      }}
    >
      {aim !== null && (
        <i className={styles.aim} style={{ left: `${Math.max(0, Math.min(100, share(span, aim) * 100))}%` }}>
          <span className={styles.aimText}>{clock(aim)}</span>
        </i>
      )}
    </div>
  );
}

function Keys() {
  const tx = useTx();
  // A script held at a line: Play goes on, and the step keys stand beside it.
  const atLine = usePause((s) => s.pause !== null);
  // In the Debug layout the moves are the stop panel's, at its head.
  const debugging = useDebugging();
  const phase = useStudio((s) => s.phase);
  const playing = useStudio((s) => s.playing);
  const ready = phase === "ready";
  const seeking = useStudio((s) => s.seeking);
  const step = useStudio((s) => s.step);
  const speed = useStudio((s) => s.speed);
  const speedText = speed === 0.5 ? "½" : speed === 0.25 ? "¼" : String(speed);
  // A step on from a held game would fail where it stopped: the script is saved first.
  const held = useHeld() !== null;
  const unrun = useOnlyRead();
  const unopened = useUnopened() !== null;
  if (atLine && !debugging) {
    // Held at a line, the transport is the stop's: go on, the next line, into the call, out of it.
    return (
      <div className={styles.keys} role="toolbar" aria-label={tx("Game")}>
        <button
          type="button"
          className={clsx(styles.key, styles.keyMain)}
          aria-label={tx("Go on")}
          title={tx("Go on")}
          onClick={() => void executeAction("studio.game.playPause")}
        >
          <Icon name="play" solid />
        </button>
        {!debugging && <StopKeys />}
      </div>
    );
  }
  return (
    <div className={styles.keys} role="toolbar" aria-label={tx("Game")} data-unrun={unrun || unopened || undefined}>
      <button
        type="button"
        className={styles.key}
        aria-label={tx("From the start")}
        title={tx("From the start")}
        // From the start ends a stop: the game is put at step 0, and nothing is held.
        disabled={!ready || seeking || step === 0}
        onClick={() => void executeAction("studio.game.seek", 0)}
      >
        <Icon name="start" />
      </button>
      <button
        type="button"
        className={clsx(styles.key, styles.fold)}
        aria-label={tx("Step back")}
        title={tx("Step back")}
        // The engine refuses a step back or on while a script is held part way through a step.
        disabled={!ready || playing || seeking || step === 0 || atLine}
        onClick={() => void executeAction("studio.game.stepBack")}
      >
        <Icon name="stepb" solid />
      </button>
      <button
        type="button"
        className={clsx(styles.key, styles.keyMain)}
        aria-label={tx(playing ? "Pause" : atLine ? "Go on" : "Play")}
        title={tx(playing ? "Pause" : atLine ? "Go on" : "Play")}
        aria-pressed={playing}
        disabled={phase === "none" || phase === "starting" || unrun || unopened}
        onClick={() => void executeAction("studio.game.playPause")}
      >
        {playing ? <Icon name="pause" /> : <Icon name="play" solid />}
      </button>
      <button
        type="button"
        className={styles.key}
        aria-label={tx("Step")}
        title={held ? tx("One step on: the script must be saved first") : tx("Step")}
        disabled={!ready || playing || held || atLine}
        onClick={() => void executeAction("studio.game.step")}
      >
        <Icon name="stepf" solid />
      </button>
      <LoopButton />
      <button
        type="button"
        className={clsx(styles.key, styles.speed, styles.fold)}
        aria-label={tx`Speed, ${speedText} of real time`}
        title={tx("Speed")}
        disabled={!ready}
        data-testid="studio-speed"
        onClick={() => void executeAction("studio.game.speed")}
      >
        {speedText}×
      </button>
    </div>
  );
}

/**
 * What was last done on the left; what is known to hold on the right, in short phrases.
 * `engineLine` stands for the engine's own line and the step's counts, where a view says
 * something else of the engine (the export: the player is the engine that tested the game).
 */
export function Last({ engineLine, under = false }: { engineLine?: string; under?: boolean } = {}) {
  const tx = useTx();
  const phase = useStudio((s) => s.phase);
  const reloads = useStudio((s) => s.reloads);
  const stop = useStudio(useShallow(stopOf));
  const pause = usePause((s) => s.pause);
  const dockPanel = useDock((s) => s.panel);
  const debugMode = useDebugging();
  // The stop line names the engine by its release alone, as the dock does: "engine r93".
  const revision = engineRevision(useStudio((s) => s.engine?.version))?.match(/\br\d+\b/)?.[0] ?? null;
  const held = errorStatus(pause);
  const waits = !!pause?.waiting.length;
  const winding = useWindingNote();
  const stroke = useStrokeShown();
  const said = useSaid((s) => s.lines.at(-1));
  const moved = useStudio((s) => s.moved);
  const engineNow = useStudio((s) => s.engine);
  const last = reloads.at(-1);
  // The same count as the Code layout's foot, from the same place: a failing test is a row too.
  const { errors: counted, warnings } = useProblemCount();
  const problemsOpen = useDock((s) => s.panel === "problems");
  const layout = useStudioLayout((s) => s.layout);
  // So is a script the game is held at.
  const holding = useHeld() !== null;
  const atStep = useStudio((s) => s.step);
  // What going back to the moment on screen cost stands in the engine's place until the game moves on.
  const seek = useSeekShown();
  const runSaid = useRunSaid();
  // A run recorded, or waiting for its name, says so in the engine's place; what was done with it, for a moment.
  const recordSaid = useRecordSaid();
  const saying = useSaying();
  const speaks = useSayingNow();
  const errors = counted + (holding ? 1 : 0);
  // While the saves are open the dock line speaks of them.
  const savesSay = useSavesSay();
  // And while what scripts keep is open, of that.
  const stateSay = useStateSay();
  const clipSay = useClipSay();
  const addSay = useAddSay();
  const saves = addSay ?? savesSay ?? stateSay ?? clipSay;
  const unrun = useOnlyRead();
  // A game opened only to read was not asked to start: the engine's line says so.
  // A game that did not open says so in the transport: once is enough, and there is nothing to count.
  const unopened = useUnopened() !== null && layout !== "code";
  const starts = (phase === "ready" && stop?.when !== "start") || unrun || unopened;
  const notStarted = [revision ? tx`engine ${revision}` : tx("engine"), tx("not started for this game")].join(" · ");
  return (
    <div className={`${styles.last} ${saidAnchor}`}>
      {/* In Code the dock's line is under the editor (`under`, CodeDock.tsx): the list opens there. */}
      {(layout !== "code" || under) && <SaidList />}
      {pause && (
        // The stop's own panel, first in the dock while a script is held.
        <button
          type="button"
          className={styles.dockTab}
          data-on={dockPanel === "stopped" || debugMode || undefined}
          aria-expanded={dockPanel === "stopped" || debugMode}
          onClick={() => toggleDock("stopped")}
        >
          {tx("Stopped")}
        </button>
      )}
      <LandingTab />
      {/* With no panel open over the lanes, Output is the tab in use, as the frame marks it. */}
      <button
        type="button"
        className={clsx(styles.dockTab, dockPanel === null && !debugMode && layout !== "code" && dockLine.rest)}
        onClick={() => void executeAction("studio.said.list")}
      >
        <T>Output</T>
      </button>
      <ul className={styles.checks} aria-label={tx("Checks")}>
        {/* A game on screen has started: only one that has not is worth a word. */}
        {!starts && (
          <li data-check="starts" data-ok={false}>
            {phase === "starting" ? tx("Starting") : tx("Does not start")}
          </li>
        )}
        {/* A script held where it raised an error is the problem; a stop is never "No problems". */}
        {held && (
          <li data-check="problems" data-ok={false}>
            <button
              type="button"
              className={styles.checkLink}
              onClick={() => void executeAction("studio.pause.frame", 0)}
            >
              {held}
            </button>
          </li>
        )}
        <li data-check="problems" data-ok={errors === 0} hidden={pause !== null && held !== null}>
          {/* "Problems", and how many only when there are some; the whole sentence for a reader. */}
          <button
            type="button"
            className={styles.dockTab}
            data-on={problemsOpen || undefined}
            aria-expanded={layout === "studio" || under ? problemsOpen : undefined}
            data-held={holding || undefined}
            aria-label={
              errors
                ? errors === 1
                  ? tx("1 problem")
                  : tx`${errors} problems`
                : warnings
                  ? warnings === 1
                    ? tx("No problems, 1 warning")
                    : tx`No problems, ${warnings} warnings`
                  : tx("No problems")
            }
            onClick={() =>
              problemsOpen ? void executeAction("studio.problems.close") : void executeAction("studio.showProblems")
            }
          >
            {tx("Problems")}
            {(errors > 0 || warnings > 0) && (
              <>
                {" "}
                <span className={styles.dockCount} data-ok={errors === 0}>
                  {errors || warnings}
                </span>
              </>
            )}
          </button>
        </li>
      </ul>
      <TestsTab />
      <ProfilerTab />
      <FusionTab />
      {!under && <GameDockTabs />}
      {/* The line and the counts, at the right: the line is cut before the counts are, as every frame's. */}
      <span className={dockLine.end} data-dock-end="">
        {under && <CaretPlace />}
        {/* What just happened stands here for a moment; then the engine's own line again. */}
        {stroke ? (
          <StrokeLine />
        ) : saves ? (
          <Say {...saves} />
        ) : (
          <Say
            what={
              // While a script is held, the stop's own line stands: a reload's "kept running" would be untrue.
              stop || pause ? null : moved ? (
                // The game moved to another engine and starts again there: its name first.
                [
                  engineRevision(engineNow?.version)?.match(/\br\d+\b/)?.[0] ?? null,
                  tx`the other engine came to another game by step ${moved.step}, so the game starts from the beginning on it`,
                ]
                  .map((part, i) => (i === 0 ? (part ? tx`engine ${part}` : null) : part))
                  .filter(Boolean)
                  .join(" · ")
              ) : saying ? (
                saying.what
              ) : winding ? (
                winding.words
              ) : said && (waits || !last || said.step >= last.step) ? (
                // What the game said last is newer than its last change.
                <SaidLine />
              ) : last && !waits ? (
                last.ok ? (
                  tx`${last.script} changed at ${clock(last.step)} and the game kept running.`
                ) : (
                  tx`${last.script} did not load at ${clock(last.step)}. The game runs the version before it.`
                )
              ) : null
            }
            kind={
              moved
                ? `moved:${moved.at}`
                : saying
                  ? saying.kind
                  : winding
                    ? winding.kind
                    : said && (waits || !last || said.step >= last.step)
                      ? `said:${said.step}:${said.text}`
                      : last
                        ? `reload:${last.number}`
                        : ""
            }
            ok={last ? last.ok : undefined}
            counts={!moved && !!saying?.counts}
            holding={holding ? atStep : null}
            standing={
              pause ? (
                <StopLine pause={pause} revision={revision} />
              ) : recordSaid ? (
                <RecordLine said={recordSaid} />
              ) : runSaid ? (
                <RunSaid said={runSaid} at={atStep} />
              ) : (
                seek && <SeekLine wound={seek} />
              )
            }
            line={engineLine ?? (unrun ? notStarted : undefined)}
          />
        )}
        {/* What just happened is said whole for its moment: the counts give way while it stands, as the frame's. */}
        {engineLine === undefined && !stroke && !speaks && !under && !unrun && !unopened && (
          <span className={dockLine.tail}>
            <span className={styles.dockSep} />
            <Stats />
          </span>
        )}
      </span>
    </div>
  );
}

/** How long what just happened stands in the dock line before the engine's line comes back. */
const SAID_MS = 4000;

/**
 * The right of the dock line: what just happened (a script changed, what the game said) for
 * a few seconds, else the engine's own line: its build, and that the game is the same on
 * every machine (short enough to stand whole beside the dock's seven tabs at 1442). `kind` names what is said, so a new thing is shown afresh.
 */
function Say({
  what,
  kind,
  ok,
  counts = false,
  holding = null,
  standing = null,
  line,
  rest,
}: {
  what: ReactNode;
  kind: string;
  ok?: boolean;
  /** What is said keeps the counts beside it: it is cut before they are. */
  counts?: boolean;
  /** The step a held game holds: the engine's line says it in place of its rate. */
  holding?: number | null;
  /** What stands in the engine's place while it holds (what going back cost); it says itself when it does not. */
  standing?: ReactNode;
  /** The engine's line as a view says it in place of the engine's own (the export's). */
  line?: string;
  /** A panel's own resting line (the saves'), said in the engine's place. */
  rest?: ReactNode;
}) {
  const tx = useTx();
  const engine = useStudio((s) => s.engine);
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => {
    if (!kind) return;
    const show = requestAnimationFrame(() => setFresh(kind));
    const hide = setTimeout(() => setFresh((was) => (was === kind ? null : was)), SAID_MS);
    return () => {
      cancelAnimationFrame(show);
      clearTimeout(hide);
    };
  }, [kind]);
  // The dock names the engine by its release alone, as the frame does: "engine r93".
  const revision = engineRevision(engine?.version)?.match(/\br\d+\b/)?.[0] ?? null;
  const counted = usePace((s) => s.pace);
  const pace = counted && (gameBehind(counted) || picturesBehind(counted)) ? <PaceLine /> : null;
  // While the run the editor plays differs from its recording, the dock says where.
  const differs = useGameTest(
    useShallow((s) =>
      s.result && !s.result.passed && s.result.own && s.result.step !== null
        ? {
            run: s.result.run,
            step: s.result.step,
            steps: s.result.steps ?? null,
            // How far it differs, only from an engine that said what it was told against.
            until: s.result.against ? (s.result.until ?? null) : undefined,
          }
        : null,
    ),
  );
  const speaking = Boolean(what) && fresh === kind;
  useEffect(() => sayingNow(speaking && !counts), [speaking, counts]);
  useEffect(() => () => sayingNow(false), []);
  if (speaking) {
    return (
      <span className={styles.lastText} data-ok={ok}>
        {what}
      </span>
    );
  }
  // A panel that has its own resting line (the saves) says it in the engine's place.
  if (rest) return <span className={styles.lastText}>{rest}</span>;
  // While the game falls short of its pace, the dock says by how much.
  if (pace) return pace;
  if (differs) {
    const step = grouped(differs.step);
    // The run's length, from an engine that says it.
    const count = differs.steps === null ? null : grouped(differs.steps);
    return (
      <span className={styles.engineLine} data-testid="studio-test-line">
        <b className={styles.dockName}>{differs.run}</b>
        {count !== null && (
          <>
            {" · "}
            {tx`${count} steps`}
          </>
        )}
        {" · "}
        {/* Short enough to stand whole beside the dock's seven tabs at 1442 (e2e/dockLines.spec.ts). */}
        {differs.until === null
          ? tx`differs from step ${step} to the end`
          : typeof differs.until === "number"
            ? tx`differs from step ${step} to step ${grouped(differs.until)}`
            : tx`differs first at step ${step}`}
      </span>
    );
  }
  if (standing && holding === null) return standing;
  return (
    <span className={styles.engineLine} data-testid="studio-engine-line">
      {line ??
        (holding !== null
          ? [revision ? tx`engine ${revision}` : tx("engine"), tx`holding step ${holding}`]
          : [revision ? tx`engine ${revision}` : tx("engine"), tx("same on every machine")]
        ).join(" · ")}
    </span>
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ Clock, Time, Keys, Last });
