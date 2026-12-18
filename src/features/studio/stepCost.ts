/**
 * What each step of the game took, as the engine measured it (`profile.steps`): the Step
 * cost lane of the timeline, and for the Profiler, while it shows, the step on the rail with
 * where its time went and the run's worst steps.
 * The editor keeps no time of its own: every number here is the engine's. Time is no part
 * of the game (in no checksum, no snapshot) and differs from run to run.
 *
 * The row asks the engine for one stretch of steps a column (`buckets`), the slowest step
 * of each, so the engine picks what a column shows over the whole run, an hour of steps;
 * and for the step the game stands at, for the row's name. An engine without `buckets`
 * gives the list of the last minute's steps, read twice a second while the game plays and
 * once when it stops, and whole again when the game went back. An engine without
 * `profile.steps` is said to be older, and not asked again until the game is started again.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";
import { useStudio } from "./store";

/** What one step took, all its stages together. */
export interface StepCost {
  step: number;
  ms: number;
}

/** One span of a step: a stage ("physics"), a script's part ("script ball.luau"), or the picture drawn of it. */
export interface StepSpan {
  name: string;
  ms: number;
  count: number;
  /** The index, in the same list, of the span it ran inside; null at the top; absent from an engine that does not nest them. */
  parent?: number | null;
  /** "main.luau:30": the line a function starts on, or the line that made an engine call. */
  at?: string | null;
}

/** A script's share of the scripts' time over the run, as the engine summed it. */
export interface ScriptShare {
  script: string;
  share: number;
}

/** Everything the engine measured in one step. */
export interface StepDetail {
  step: number;
  ms: number;
  /** A debugger stopped a script in the step: the wait is in no span. Null: where its time went is no longer kept. */
  stopped: boolean | null;
  /** The engine played the step again on the way to another and drew nothing of it. */
  replayed: boolean;
  /** Null for a step older than the last minute of steps: its time is kept, where it went is not. */
  spans: StepSpan[] | null;
  counters: Record<string, number> | null;
}

/** One of the run's worst steps: what it took, and the script that took the most of it when that is still kept. */
export interface WorstStep {
  step: number;
  /** As this machine ran it; a step the engine only played again says that time, and `replayed`. */
  ms: number;
  script: string | null;
  replayed: boolean;
}

/** How many of the worst steps the Profiler lists, none nearer than `APART` steps to another. */
const WORST_SHOWN = 4;
const APART = 4;

/** The engine's slowest steps as the Profiler lists them: a spike that lasts a few steps is one. */
export function worstSteps(records: readonly StepDetail[]): WorstStep[] {
  const out: WorstStep[] = [];
  for (const r of records) {
    if (out.some((w) => Math.abs(w.step - r.step) < APART)) continue;
    const script = (r.spans ?? [])
      .filter((s) => s.name.startsWith("script "))
      .reduce<StepSpan | null>((most, s) => (!most || s.ms > most.ms ? s : most), null);
    out.push({
      step: r.step,
      ms: r.ms,
      script: script ? script.name.slice("script ".length) : null,
      replayed: r.replayed,
    });
    if (out.length === WORST_SHOWN) break;
  }
  return out;
}

interface CostState {
  /** Whether the engine says what a step took: unknown until it was asked. */
  engine: "unknown" | "answers" | "older";
  /** What the row draws, in step order, none past where the game stands: the slowest step of each stretch, or every step. */
  steps: StepCost[];
  /** What the step the game stands at took. */
  here: StepCost | null;
  /** The step on the rail with where its time went, while the Profiler shows. */
  shown: StepDetail | null;
  /** The run's worst steps, the slowest first: all the Profiler lists while it shows, else the slowest. */
  worst: WorstStep[];
  /** Each script's share of the run while the Profiler shows; null when the engine does not sum them. */
  shares: ScriptShare[] | null;
  /** The first step the shares are of: spans are kept for the last minute of steps. */
  sharesFrom: number;
  /** Why the step asked for could not be shown. */
  shownProblem: string | null;
  /** Shown a window of a long run: the whole run's slowest step of each stretch, for the act strip. */
  act: StepCost[];
}

const empty = (): CostState => ({
  engine: "unknown",
  steps: [],
  act: [],
  here: null,
  shown: null,
  worst: [],
  shares: null,
  sharesFrom: 0,
  shownProblem: null,
});

export const useStepCost = create<CostState>(empty);

/** The tool window the Profiler is. */
export const PROFILER_WINDOW = "studio.profiler";
export const COST_READ_MS = 500;
/**
 * Over this a step is drawn as a spike: a quarter of the 16.7 ms a step has at sixty
 * steps a second.
 */
export const SPIKE_MS = 4;

/** The most stretches the engine cuts a range into. */
const MOST_BUCKETS = 2000;

let generation = 0;
/** Whether the engine cuts a range into stretches: unknown until it was asked. */
let cuts: "unknown" | "yes" | "no" = "unknown";
/** Whether the engine sums a range's spans: unknown until it was asked. */
let sums: "unknown" | "yes" | "no" = "unknown";
/** The row as it is drawn: how many columns, and the stretch of the run the rail shows. */
let shape = { columns: 0, from: 0, end: 600 };
/** The act strip's columns: the whole run is read in this many stretches while a window shows. */
const ACT_COLUMNS = 740;
let running: Promise<void> | null = null;
/** How far the run reaches: the furthest step the game stood at since it last went another way. */
let reach = 0;
/** The Profiler shows: the step on the rail is read with where its time went. */
let profiling = false;
/** The game moved while a read was on its way: one more read when it is back. */
let again = false;

/** The engine's answer, read as text through the door every read goes through. */
async function read(params: Record<string, unknown>): Promise<{
  steps: StepDetail[] | StepCost[] | null;
  buckets?: { step: number | null; ms: number | null }[] | null;
  worst?: StepDetail[];
  totals?: { from: number; to: number; steps: number; spans: StepSpan[] } | null;
}> {
  return JSON.parse(await call(commands.engineRead("profile.steps", JSON.stringify(params))));
}

/**
 * Reads what is new, and once more when the game moved while a read was on its way; what
 * it returns is settled when what is held is of where the game stands.
 */
export function refreshCosts(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  const mine = generation;
  const going: Promise<void> = (async () => {
    do {
      again = false;
      // oxlint-disable-next-line no-await-in-loop -- reads again while a newer ask came in during the read, one read at a time
      await readCosts();
    } while (again && mine === generation);
  })().finally(() => {
    if (running === going) running = null;
  });
  running = going;
  return going;
}

/** The Profiler shows, or no longer does: while it shows, the step on the rail is read with where its time went. */
export function setProfilerOpen(open: boolean): void {
  if (open === profiling) return;
  profiling = open;
  if (open) void refreshCosts();
  else useStepCost.setState({ shown: null, shownProblem: null });
}

/**
 * Says how wide the row is drawn and which stretch of the run it shows (`from` to `end`), for
 * the stretches asked for: read again when it changed.
 */
export function setCostShape(columns: number, end: number, from = 0): void {
  if (columns === shape.columns && end === shape.end && from === shape.from) return;
  shape = { columns, from, end };
  if (cuts !== "no") void refreshCosts();
}

/** The row's steps: one stretch a column when the engine cuts them, else the list. */
async function readCosts(): Promise<void> {
  const game = useStudio.getState();
  if (game.phase !== "ready" || useStepCost.getState().engine === "older") return;
  if (cuts !== "no" && shape.columns > 0) {
    const mine = generation;
    // The columns of the rail up to where the game stands; shown a window, those of the window.
    const windowed = shape.from > 0 || game.step > shape.end;
    const to = Math.min(shape.end, game.step);
    const stretches = windowed
      ? Math.max(1, Math.min(MOST_BUCKETS, Math.round((shape.columns * (to - shape.from)) / (shape.end - shape.from))))
      : Math.max(1, Math.min(MOST_BUCKETS, Math.round((shape.columns * game.step) / shape.end)));
    const range = windowed ? { from: shape.from, to: Math.max(shape.from, to) } : null;
    try {
      const [whole, now, detail, act] = await Promise.all([
        // The slowest step at least, for the row's words beside it: its script.
        read({
          ...range,
          buckets: stretches,
          worst: profiling ? WORST_ASKED : 1,
          ...(profiling && sums !== "no" ? { totals: true } : null),
        }),
        // The time the step took as it ran (the plain list), and while the Profiler shows,
        // where its time went (which, after going back, is of the engine playing it again).
        read({ from: game.step, to: game.step, worst: 0 }),
        profiling ? read({ from: game.step, to: game.step, worst: 0, spans: true }) : null,
        // The whole run, for the act strip over a window.
        // Its worst steps too: a window must not hide a spike outside it from the Profiler.
        windowed ? read({ buckets: ACT_COLUMNS, worst: profiling ? WORST_ASKED : 1 }) : null,
      ]);
      if (mine !== generation) return;
      cuts = "yes";
      const steps = (whole.buckets ?? []).flatMap((b) =>
        b.step === null || b.ms === null ? [] : [{ step: b.step, ms: b.ms }],
      );
      const here = (now.steps ?? []).find((s) => s.step === game.step);
      // The run's slowest steps are the whole run's, read over it when a window shows.
      const slowest = (act ? act.worst : whole.worst) ?? [];
      const actSteps = (act?.buckets ?? []).flatMap((b) =>
        b.step === null || b.ms === null ? [] : [{ step: b.step, ms: b.ms }],
      );
      useStepCost.setState({
        engine: "answers",
        steps,
        act: actSteps,
        here: here ? { step: here.step, ms: here.ms } : null,
        worst: keepWorst(useStepCost.getState().worst, slowest, reach),
        ...(profiling
          ? profiled(game.step, (detail?.steps ?? []).find((s) => s.step === game.step) as StepDetail | undefined)
          : null),
        ...(profiling ? shared(whole.totals) : null),
      });
      return;
    } catch (e) {
      if (mine !== generation) return;
      const said = errorText(e);
      if (/^E0412/.test(said)) {
        useStepCost.setState({ engine: "older", steps: [], here: null });
        return;
      }
      // An engine that does not sum spans: E0413, no parameter "totals"; asked again without.
      if (/^E0413/.test(said) && said.includes("totals")) {
        sums = "no";
        again = true;
        return;
      }
      // An engine that lists the steps and does not cut them: E0413, no parameter "buckets".
      if (!/^E0413/.test(said) || !said.includes("buckets")) return;
      cuts = "no";
    }
  }
  await readList();
}

/** The steps taken since the last read; all of them when the game went back since. */
async function readList(): Promise<void> {
  const game = useStudio.getState();
  const before = useStepCost.getState();
  const last = before.steps.at(-1)?.step;
  // The last step held is asked again: it may have run again since.
  const whole = last === undefined || last > game.step;
  const mine = generation;
  try {
    const said = await read(whole ? { worst: 0 } : { from: last, worst: 0 });
    if (mine !== generation) return;
    const got = (said.steps ?? []).map(({ step, ms }) => ({ step, ms }));
    const steps = whole ? got : [...before.steps.filter((s) => s.step < last), ...got];
    useStepCost.setState({ engine: "answers", steps, here: steps.find((s) => s.step === game.step) ?? null });
    if (profiling) {
      const [now, slowest] = await Promise.all([
        read({ from: game.step, to: game.step, spans: true, worst: 0 }),
        read({ worst: WORST_ASKED }),
      ]);
      if (mine !== generation) return;
      const here = (now.steps as StepDetail[] | null)?.find((s) => s.step === game.step);
      useStepCost.setState({
        ...profiled(game.step, here),
        worst: keepWorst(useStepCost.getState().worst, slowest.worst ?? [], reach),
      });
    }
  } catch (e) {
    if (mine === generation && /^E0412/.test(errorText(e))) {
      useStepCost.setState({ engine: "older", steps: [], here: null });
    }
  }
}

/** Each script's share of the scripts' time over the run, from the engine's sums; none from an engine without them. */
function shared(totals: { from: number; spans: StepSpan[] } | null | undefined): Partial<CostState> {
  if (!totals) return { shares: null, sharesFrom: 0 };
  sums = "yes";
  // A script runs in more than one place of the tree (its step(), and handlers of a later
  // stage): one share a script, of all the scripts' time wherever it ran.
  const byScript = new Map<string, number>();
  for (const span of totals.spans) {
    if (!span.name.startsWith("script ") || span.ms <= 0) continue;
    const script = span.name.slice("script ".length);
    byScript.set(script, (byScript.get(script) ?? 0) + span.ms);
  }
  const all = [...byScript.values()].reduce((sum, ms) => sum + ms, 0);
  const shares = [...byScript]
    .map(([script, ms]) => ({ script, share: all > 0 ? ms / all : 0 }))
    .sort((a, b) => b.share - a.share);
  return { shares, sharesFrom: totals.from };
}

/** The engine's slowest steps asked for, of which the Profiler lists the ones apart. */
const WORST_ASKED = 16;

/**
 * The worst steps as they are held across reads: the time a step took as it ran stands over
 * the time the engine took to play it again on the way to it (a press on a row seeks there,
 * which plays it again), and a row held is kept while the run reaches it, so it never goes
 * from under the pointer that pressed it.
 */
export function keepWorst(held: readonly WorstStep[], fresh: readonly StepDetail[], reach: number): WorstStep[] {
  const byStep = new Map<number, WorstStep>();
  for (const w of held) if (w.step <= reach) byStep.set(w.step, w);
  for (const w of worstSteps(fresh)) {
    const was = byStep.get(w.step);
    // A played measure is not replaced by one of a replay.
    if (was && w.replayed && !was.replayed) continue;
    byStep.set(w.step, w);
  }
  const all = [...byStep.values()].sort((a, b) => b.ms - a.ms || a.step - b.step);
  const out: WorstStep[] = [];
  for (const w of all) {
    if (out.some((o) => Math.abs(o.step - w.step) < APART)) continue;
    out.push(w);
    if (out.length === WORST_SHOWN) break;
  }
  return out;
}

/** What the Profiler shows of the step the game stands at, and the run's worst steps. */
function profiled(step: number, here: StepDetail | undefined): Partial<CostState> {
  return {
    shown: here && Array.isArray(here.spans) ? here : here ? { ...here, spans: null, counters: null } : null,
    shownProblem: here || step === 0 ? null : `The engine keeps no time of step ${step}.`,
  };
}

/**
 * The step drawn in each of `columns` columns: the slowest of the steps whose place
 * (`at(step)`, in columns from the left) falls in it, so a spike is never averaged away.
 */
export function costColumns(
  steps: readonly StepCost[],
  columns: number,
  at: (step: number) => number,
): (StepCost | null)[] {
  const out: (StepCost | null)[] = Array.from({ length: Math.max(0, columns) }, () => null);
  for (const s of steps) {
    const column = Math.floor(at(s.step));
    if (column < 0 || column >= columns) continue;
    const held = out[column];
    if (!held || s.ms > held.ms) out[column] = s;
  }
  return out;
}

/** Keeps the steps read as the game goes, and forgets them when the game starts again. */
export function installStepCost(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const forget = () => {
    generation++;
    running = null;
    again = false;
    reach = 0;
    cuts = "unknown";
    sums = "unknown";
    useStepCost.setState(empty(), true);
  };
  const off = useStudio.subscribe((s, prev) => {
    if (s.project !== prev.project || (s.phase !== prev.phase && s.phase !== "ready")) {
      forget();
      return;
    }
    // The run reaches the furthest step the game stood at; played or stepped on from before
    // that, it goes another way from there. Going back and forth along it (seeking) keeps it.
    const moved = s.step > prev.step && !s.seeking && !prev.seeking;
    if (moved && prev.step < reach) reach = s.step;
    else if (s.step < prev.step && s.step === 0 && !s.seeking && !prev.seeking) reach = 0;
    reach = Math.max(reach, s.step);
    if (s.playing !== prev.playing) {
      if (timer !== null) clearInterval(timer);
      timer = s.playing ? setInterval(() => void refreshCosts(), COST_READ_MS) : null;
    }
    // A game that stands still is read once where it stands.
    if (!s.playing && s.phase === "ready" && (s.step !== prev.step || s.phase !== prev.phase || prev.playing)) {
      void refreshCosts();
    }
  });
  if (useStudio.getState().phase === "ready") void refreshCosts();
  return () => {
    off();
    if (timer !== null) clearInterval(timer);
    forget();
  };
}
