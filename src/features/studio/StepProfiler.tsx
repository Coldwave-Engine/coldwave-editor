/**
 * The Profiler: where the time of the step on the rail went, as the engine measured it. It
 * follows the rail. On the left, the step as an icicle on a time axis: the whole step, its
 * stages in the order they run, and under the scripts each script's part; then one sentence
 * of what took the most, and the picture drawn after the step, which is no part of its time.
 * On the right, the run's worst steps (a press moves the rail there) and each script's share
 * of the run. From an engine that nests its spans, the icicle goes down to each function and
 * the engine calls it made, at their lines, and a press on one opens that line. Every number
 * is the engine's; what an engine does not give is not drawn.
 */
import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { isFusionSpan } from "./fusion";
import { setProfilerOpen, SPIKE_MS, useStepCost, type ScriptShare, type StepDetail, type StepSpan } from "./stepCost";
import { icicle, Icicle, SCRIPT, STAGES, type After } from "./StepIcicle";
import { onShown } from "./frames";
import { useStudio } from "./store";
import { is3D } from "./space";
import { PassTable, usePasses, usePassesHead } from "./PassTable";
import { cardOf, useAddsUp } from "./cardTime";
import { ProfilerAsk } from "./profilerAsk";
import { FlameView } from "./FlameGraph";
import { FrameProfiler, ProfilerModes, useProfilerShows } from "./FrameProfiler";
import { clock, grouped } from "./time";
import prof from "./StepProfiler.module.css";
import styles from "./Surface.module.css";

const ms = (cost: { ms: number }) => cost.ms.toFixed(2);

/**
 * The slowest part of a slow step that names its line, as the frame says it: the deepest bar
 * of the hot chain ("physics.ray at ball.luau:18"), what it took, the stage it is in and the
 * step's whole time. Only what the engine answered; none on a step that is not slow.
 */
export function spikeOf(
  shown: StepDetail,
): { name: string; line: string; took: string; of: string; total: string } | null {
  const bars = icicle(shown);
  const stage = bars.filter((b) => b.depth === 1 && b.hot)[0];
  const place = bars.filter((b) => b.hot && b.line && b.depth > 2).at(-1);
  if (!stage || !place) return null;
  return { name: place.name, line: place.line!, took: ms(place), of: stage.name, total: ms(shown) };
}

function stepSaid(shown: StepDetail, tx: ReturnType<typeof useTx>): { lead: string; rest: string } | null {
  const spike = spikeOf(shown);
  if (!spike) return null;
  const { name, line, took, of, total } = spike;
  return {
    lead: tx`${name} at ${line} takes ${took} ms here.`,
    rest: tx`That is in ${of}, of this step's ${total} ms.`,
  };
}

/**
 * Whether the game has played on past the step the Profiler reads: while it plays, the step
 * on the rail is read again once a second, and the clock follows every picture.
 */
function usePlayedOn(step: number): boolean {
  const playing = useStudio((s) => s.playing);
  // Of the step it was said of, so that a new step is not said to be played past before a picture says so.
  const [past, setPast] = useState<number | null>(null);
  useEffect(() => {
    if (!playing) return;
    return onShown((shown) => setPast((was) => (shown.step > step ? step : was === step ? null : was)));
  }, [playing, step]);
  return playing && past === step;
}

/** The Profiler: the step on the rail, or the frames the engine kept (FrameProfiler.tsx). */
export function StepProfiler() {
  const shows = useProfilerShows();
  return shows === "frames" ? <FrameProfiler /> : shows === "flame" ? <FlameView /> : <StepView />;
}

function StepView() {
  const tx = useTx();
  const stepTitle = (step: string) => tx`Step ${step}`;
  const profilingTitle = (step: string) => tx`Profiling step ${step}`;
  const goToTook = (step: string, ms: string) => tx`Go to step ${step}, which took ${ms} ms`;
  const engine = useStepCost((s) => s.engine);
  const shown = useStepCost((s) => s.shown);
  // What the step took as this machine ran it; after going back, `shown` is of it played again.
  const played = useStepCost((s) => s.here);
  const problem = useStepCost((s) => s.shownProblem);
  const worst = useStepCost((s) => s.worst);
  const shares = useStepCost((s) => s.shares);
  const sharesFrom = useStepCost((s) => s.sharesFrom);
  const step = useStudio((s) => s.step);
  const playedOn = usePlayedOn(step);
  // Shown, the Profiler follows the rail: the step there is read with where its time went.
  useEffect(() => {
    setProfilerOpen(true);
    return () => setProfilerOpen(false);
  }, []);
  // The picture's own time: its render and GPU spans, which the step's record sums over every
  // redraw (drawn again while paused, it says twice as much).
  const pictureSpans = useStudio((s) => s.profile?.spans ?? null);
  const drawing = pictureSpans?.filter((s) => drawsPicture(s.name)) ?? [];
  const pictureMs = drawing.length ? drawing.reduce((t, s) => t + (s.totalMs ?? 0), 0) : null;
  // The draws and the things are the dock line's, said once there; a column too narrow for the
  // dock line to say them has them here instead (Surface.module.css, .profilerCounts).
  const things = useStudio((s) => s.entities.length);
  const counted = shown?.counters ?? {};
  const pictureDraws = useStudio((s) => s.profile?.draws ?? null);
  const draws = pictureDraws ?? counted.draw_calls;
  // A 3D game's frame is the depth frame's: the passes as compiled, beside the step's spans.
  const solid = useStudio((s) => is3D(s.components));
  const passes = usePasses();
  const passesHead = usePassesHead(solid ? passes : null);
  // The step's picture on the graphics card, from an engine whose passes' times add up (cardTime.ts).
  const card = cardOf(passes, useAddsUp());
  const counts: string[] = [];
  if (typeof draws === "number") counts.push(draws === 1 ? tx("1 draw") : tx`${draws} draws`);
  if (things > 0 && !passesHead) counts.push(things === 1 ? tx("1 thing") : tx`${things} things`);
  // After the step and no part of its time: sound, the picture drawn of it, requests answered.
  // From an engine that nests its spans, the ones at the top beside the step; else by name.
  const spans = shown?.spans ?? [];
  const nested = spans.some((s) => s.parent !== undefined);
  const afterSpans = spans.filter((s) =>
    nested
      ? (s.parent ?? null) === null && s.name !== "step" && s.ms > 0
      : !STAGES.includes(s.name) && s.name !== "step" && !s.name.startsWith(SCRIPT) && s.ms > 0,
  );
  const after = afterOf(afterSpans, pictureMs);
  const said = shown && shown.spans ? stepSaid(shown, tx) : null;
  // The time the step took as it ran: a worst step keeps it (played again, the engine says
  // another); else what the plain list says of it, else the detail's.
  const ran = worst.find((w) => w.step === step && !w.replayed);
  const asRan = ran ?? (played?.step === step ? played : shown);
  // The bars are of the step as the engine played it again whenever their time is not the
  // time it took as it ran (the engine does not always mark a replayed step as one).
  const again = shown && asRan && asRan !== shown && Math.abs(asRan.ms - shown.ms) >= 0.005;
  return (
    <div className={styles.profiler} data-testid="studio-profiler">
      <div className={`${styles.profilerHead} ${prof.head}`}>
        <ProfilerModes />
        <b data-testid="studio-profiler-step">{playedOn ? profilingTitle(grouped(step)) : stepTitle(grouped(step))}</b>
        <span className={styles.profilerMono} data-keep="">
          {clock(step)}
        </span>
        {shown && shown.step === step && (
          <span className={styles.profilerQuiet} data-keep="">
            {/* The time it took as it ran stands first; the engine playing it again took another. */}
            <span
              className={styles.profilerMono}
              data-slow={asRan!.ms > SPIKE_MS || undefined}
              data-testid="studio-profiler-took"
            >
              {tx`${ms(asRan!)} ms`}
            </span>{" "}
            {card && (
              <>
                {tx("step and")}{" "}
                <span className={styles.profilerMono} data-testid="studio-profiler-card">
                  {tx`${ms(card)} ms`}
                </span>{" "}
                {tx("frame")}{" "}
              </>
            )}
            {/* 16.7 ms: the time a step has at sixty steps a second. */}
            {tx("of the 16.7 a frame has, as recorded")}
            {again && (
              <>
                {" · "}
                <span className={styles.profilerMono}>{tx`${ms(shown)} ms`}</span> {tx("played again now")}
              </>
            )}
            <FusionTook step={shown} />
          </span>
        )}
        {/* Last, so that a narrow panel cuts these words before the step's time. */}
        {playedOn && <span className={styles.profilerQuiet}>{tx("the last read; the game plays on")}</span>}
        <span className={styles.profilerGrow} />
        {passesHead && <span className={styles.profilerQuiet}>{passesHead}</span>}
        {counts.length > 0 && (
          <span className={prof.counts} data-keep="" data-testid="studio-profiler-counts">
            {counts.join(" · ")}
          </span>
        )}
        <button
          type="button"
          className={styles.profilerClose}
          title={tx("Close")}
          aria-label={tx("Close the Profiler")}
          onClick={() => void executeAction("studio.profiler.close")}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </div>
      <div className={styles.profilerBody}>
        <div className={styles.profilerLeft}>
          {engine === "older" ? (
            <p className={styles.profilerSaid}>{tx("This engine is older: it does not say what a step took.")}</p>
          ) : !shown || shown.step !== step ? (
            <p className={styles.profilerSaid}>
              {problem ??
                (step !== 0
                  ? tx("Reading where the time of this step went.")
                  : worst.length > 0
                    ? // Back at the start of a run that ran: its steps are listed beside this.
                      tx(
                        "Step 0 is the game as it opened: no step has run to it. Go to a step on the rail, or to one of the worst.",
                      )
                    : tx("Nothing has run yet: play the game or step it, and the step on the rail is shown here."))}
            </p>
          ) : shown.spans === null ? (
            <p className={styles.profilerSaid}>
              {tx("Where the time of a step went is kept for the last minute of steps: this one is older.")}
            </p>
          ) : (
            <>
              <Icicle shown={shown} after={after} card={card} />
              {said && (
                <p className={styles.profilerSentence}>
                  <span data-slow>{said.lead}</span> {said.rest}{" "}
                  <button
                    type="button"
                    className={styles.profilerAsk}
                    onClick={() => void executeAction("studio.profiler.ask")}
                  >
                    {tx("Ask Claude about it")}
                  </button>
                </p>
              )}
              {shown.stopped && (
                <p className={styles.profilerNote}>
                  {tx("A debugger stopped a script in this step: the wait is not counted.")}
                </p>
              )}
              <p className={styles.profilerNote}>
                {tx("Times are this machine's, as the steps ran: they differ from run to run and machine to machine.")}
              </p>
            </>
          )}
        </div>
        <div className={styles.profilerRight}>
          {solid && passes ? (
            <PassTable said={passes} />
          ) : (
            <>
              <table className={prof.worst} aria-label={tx("The worst steps")}>
                <caption>{tx("The worst steps")}</caption>
                <thead>
                  <tr>
                    <th scope="col" data-number="">
                      {tx("step")}
                    </th>
                    <th scope="col" data-number="">
                      {tx("time")}
                    </th>
                    <th scope="col">{tx("where")}</th>
                  </tr>
                </thead>
                <tbody>
                  {worst.map((w) => (
                    <tr
                      key={w.step}
                      data-on={w.step === step || undefined}
                      onClick={() => void executeAction("studio.game.seek", w.step)}
                    >
                      <td data-number="">
                        <button
                          type="button"
                          aria-label={goToTook(grouped(w.step), ms(w))}
                          onClick={(e) => {
                            e.stopPropagation();
                            void executeAction("studio.game.seek", w.step);
                          }}
                        >
                          {grouped(w.step)}
                        </button>
                      </td>
                      <td data-number="" data-slow={w.ms > SPIKE_MS || undefined}>
                        {tx`${ms(w)} ms`}
                      </td>
                      <td data-quiet="">
                        <span className={prof.askCell}>
                          <span>{w.script ?? ""}</span>
                          <ProfilerAsk
                            compact
                            label={tx`Ask the agent about step ${grouped(w.step)}`}
                            ask={() => ({
                              about: `Step ${w.step} is one of the run's worst: ${ms(w)} ms${w.script ? `, most of it in ${w.script}` : ""}. Why, and how can it be made faster?`,
                              step: w.step,
                              answers: [{ asked: "profile.steps worst row", answer: w }],
                            })}
                          />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {shares && shares.length > 0 && (
                <>
                  <div className={prof.shareHead}>
                    {sharesFrom > 1
                      ? tx("Each script's share of the last minute")
                      : tx("Each script's share of the run")}
                  </div>
                  <p className={prof.shares}>{shareText(shares, tx)}</p>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * What ran after the step, as bars after it: drawing its picture (the engine's render and GPU
 * spans together, the picture's own time when it is known), its sound, answering the editor,
 * and the rest.
 */
function afterOf(after: StepSpan[], pictureMs: number | null): After[] {
  const sum = (test: (name: string) => boolean) => after.filter((s) => test(s.name)).reduce((t, s) => t + s.ms, 0);
  const sounds = (n: string) => n === "sound" || n.startsWith("audio");
  const items: After[] = [
    { kind: "draw", ms: pictureMs ?? sum(drawsPicture) },
    { kind: "sound", ms: sum(sounds) },
    { kind: "answering", ms: sum((n) => n === "protocol") },
    { kind: "rest", ms: sum((n) => !drawsPicture(n) && !sounds(n) && n !== "protocol") },
  ];
  return items.filter((a) => a.ms > 0);
}

/** " · Fusion 0.034 ms of it, the scripts' own code compiled": nothing for a step Fusion had no part in. */
function FusionTook({ step }: { step: StepDetail }) {
  const tx = useTx();
  const ms = fusionMs(step);
  if (ms === null) return null;
  const took = ms.toFixed(3);
  return (
    <>
      {" · "}
      <span className={styles.profilerMono} data-step-fusion="">
        {tx`Fusion ${took} ms`}
      </span>{" "}
      {tx("of it, the scripts' own code compiled")}
    </>
  );
}

/** What Fusion's own code took of a step: its outermost `fusion` and `fusion.*` spans, or null with none. */
function fusionMs(step: StepDetail): number | null {
  const spans = step.spans ?? [];
  const outer = spans.filter(
    (s) => isFusionSpan(s.name) && !(s.parent != null && isFusionSpan(spans[s.parent]?.name ?? "")),
  );
  return outer.length ? outer.reduce((sum, s) => sum + s.ms, 0) : null;
}

/** "main.luau 61% · kit.luau 22% · 2 more 17%": the four largest, and the rest together. */
function shareText(shares: ScriptShare[], tx: ReturnType<typeof useTx>): string {
  // A share that rounds to nothing is said as under one, not as none.
  const pct = (share: number) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`);
  const shown = shares.slice(0, 4).map((s) => `${s.script} ${pct(s.share)}`);
  const rest = shares.slice(4);
  if (rest.length > 0) {
    const count = rest.length;
    const share = pct(rest.reduce((sum, s) => sum + s.share, 0));
    shown.push(tx`${count} more ${share}`);
  }
  return shown.join(" · ");
}

/** A span of drawing the picture: the engine's render and GPU work. */
function drawsPicture(name: string): boolean {
  return name.startsWith("render") || name.startsWith("gpu") || name.startsWith("draw");
}
