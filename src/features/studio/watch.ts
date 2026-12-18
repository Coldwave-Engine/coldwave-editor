/**
 * A value watched over the run the project records: one field of one thing gets its own lane
 * on the timeline, read from the engine (`world.series`), which plays the recorded run again
 * aside (not what was played here by hand) and gives the least,
 * the most and the last value of each stretch of it, one stretch a column. The game is not
 * touched. The run up to where the game stands is read whole when the watch starts, when the
 * lane's width or the rail's length changes and when the game went back or changed; as the
 * game goes on, only the steps it took since are read, and folded in. A thing with a name is
 * watched by its name, so one made again under it is followed; one without, by its id.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { useKept } from "./kept";
import { errorText } from "./model";
import { happened } from "./saying";
import { useStudio } from "./store";
import { grouped } from "./time";

/** What is watched: the thing as the engine finds it, the name a person reads, and the field. */
export interface Watched {
  entity: string;
  name: string;
  component: string;
  field: string;
}

/**
 * A stretch of the run: the least and the most of a number field in it, each with the first
 * step it was at, and the value after its last step (`last_step`), as the engine names them.
 */
export interface Stretch {
  from: number;
  to: number;
  min: number | null;
  max: number | null;
  last: unknown;
  min_step?: number | null;
  max_step?: number | null;
  last_step?: number | null;
}

interface WatchState {
  watched: Watched | null;
  /** Whether the engine reads a field over the run: unknown until it was asked. */
  engine: "unknown" | "answers" | "older";
  /** In step order, none past where the game stands. */
  stretches: Stretch[];
  /** The recorded run past where the game stands, to the rail's end: the lane is of the whole run. */
  ahead: Stretch[];
  /** Why the field could not be read. */
  problem: string | null;
  /**
   * The value in the game as it stands now (what the Inspector and the picture show): the
   * row draws the recorded run, which a game played by hand, or changed, has left. Undefined
   * until read; null where the thing is not there.
   */
  now: unknown;
}

const empty = { engine: "unknown" as const, stretches: [], ahead: [], problem: null, now: undefined };

export const useWatch = create<WatchState>(() => ({ watched: null, ...empty }));

export const WATCH_READ_MS = 500;
/** The most stretches the engine cuts a run into, and the most steps it gives one by one. */
const MOST_BUCKETS = 2000;
const MOST_VALUES = 3600;

let generation = 0;
let shape = { columns: 0, from: 0, end: 600 };
/** What is held is of the run as it was read: the game went back or changed since, and it is read whole. */
let stale = true;
let running: Promise<void> | null = null;
let again = false;
/** The dock said what the lane is, once for each watch. */
let told = false;
/** The stretch the run ahead was read for: read again when the game or the rail moved. */
let aheadRead = "";

/** Starts watching a field of a thing; what was watched before is let go. */
export function watchValue(watched: Watched): Promise<void> {
  generation++;
  told = false;
  aheadRead = "";
  // A read on its way is of what was watched before: this one does not wait on it.
  running = null;
  again = false;
  stale = true;
  useWatch.setState({ watched, ...empty });
  return refreshWatch();
}

export function stopWatching(): void {
  generation++;
  running = null;
  again = false;
  useWatch.setState({ watched: null, ...empty });
}

/** Says how wide the lane is drawn, and which stretch of the run (`from` to `end`): read whole again when it changed. */
export function setWatchShape(columns: number, end: number, from = 0): void {
  if (columns === shape.columns && end === shape.end && from === shape.from) return;
  shape = { columns, from, end };
  stale = true;
  void refreshWatch();
}

/** Reads what is new, and once more when the game moved while a read was on its way. */
export function refreshWatch(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  const mine = generation;
  const going: Promise<void> = (async () => {
    do {
      again = false;
      // oxlint-disable-next-line no-await-in-loop -- reads again while a newer ask came in during the read, one read at a time
      await readWatch();
    } while (again && mine === generation);
  })().finally(() => {
    if (running === going) running = null;
  });
  running = going;
  return going;
}

interface Series {
  values: { step: number; value: unknown }[] | null;
  buckets: Stretch[] | null;
}

async function series(watched: Watched, params: Record<string, number>): Promise<Series> {
  const { entity, component, field } = watched;
  const asked = JSON.stringify({ entity, component, field, ...params });
  return JSON.parse(await call(commands.engineRead("world.series", asked)));
}

/** One stretch a step, from the values the engine gives step by step. */
function stepStretches(values: Series["values"]): Stretch[] {
  return (values ?? []).map(({ step, value }) => {
    const number = typeof value === "number" ? value : null;
    const at = number === null ? null : step;
    return { from: step, to: step, min: number, max: number, last: value, min_step: at, max_step: at, last_step: step };
  });
}

/** The watched field in the game as it stands now. */
async function readNow(watched: Watched): Promise<void> {
  const mine = generation;
  const entity = useStudio.getState().entities.find((e) => e.name === watched.entity || e.id === watched.entity)?.id;
  let now: unknown = null;
  if (entity) {
    try {
      const said = JSON.parse(
        await call(commands.engineRead("world.get", JSON.stringify({ entity, component: watched.component }))),
      ) as { components?: Record<string, Record<string, unknown>> };
      now = said.components?.[watched.component]?.[watched.field] ?? null;
    } catch {
      now = null;
    }
  }
  if (mine === generation) useWatch.setState({ now });
}

async function readWatch(): Promise<void> {
  const { watched, engine, stretches } = useWatch.getState();
  const game = useStudio.getState();
  if (!watched || game.phase !== "ready" || engine === "older" || shape.columns === 0) return;
  // What the game holds now, beside the recorded run, while it is not playing.
  if (!game.playing) void readNow(watched);
  const mine = generation;
  const last = stretches.at(-1)?.to;
  const whole = stale || last === undefined || last > game.step;
  try {
    if (whole) {
      // One stretch a column of the rail up to where the game stands, in the stretch it shows.
      const to = Math.min(shape.end, game.step);
      const count = Math.max(
        1,
        Math.min(MOST_BUCKETS, Math.round((shape.columns * (to - shape.from + 1)) / (shape.end - shape.from))),
      );
      stale = false;
      aheadRead = "";
      const said = await series(watched, { from: shape.from, to: Math.max(shape.from, to), buckets: count });
      if (mine !== generation) return;
      useWatch.setState({ engine: "answers", stretches: said.buckets ?? [], problem: null });
    } else {
      // Nothing past the stretch shown is read.
      const upTo = Math.min(shape.end, game.step);
      if (last < upTo) {
        if (upTo - last > MOST_VALUES) {
          // Too far to read step by step: the run is read whole again, in stretches.
          stale = true;
          again = true;
          return;
        }
        const said = await series(watched, { from: last + 1, to: upTo });
        if (mine !== generation) return;
        const more = stepStretches(said.values);
        useWatch.setState({ engine: "answers", stretches: [...stretches, ...more], problem: null });
      }
    }
    if (!game.playing) await readAhead(watched, game.step, mine);
  } catch (e) {
    if (mine !== generation) return;
    const said = errorText(e);
    if (/^E0412/.test(said)) useWatch.setState({ ...empty, engine: "older" });
    // A script held at a line: the run is read once the step it is in has finished, not refused.
    else if (/E0441/.test(said)) useWatch.setState({ problem: tx("Waits for the step to finish") });
    else useWatch.setState({ problem: said });
  }
}

/**
 * The run kept past where the game stands (gone back to a moment, the run played on from it is
 * still there), to its end or the rail's, in stretches at the lane's scale: the lane is of the
 * whole run. Nothing past the run's end is read. Said once in the dock when the watch starts.
 */
async function readAhead(watched: Watched, step: number, mine: number): Promise<void> {
  const kept = useKept.getState();
  const reach = kept.to !== null && kept.step === step ? Math.max(step, kept.to) : step;
  const to = Math.min(shape.end, reach);
  const from = Math.max(shape.from, step + 1);
  const key = `${from}:${to}:${shape.columns}`;
  if (key === aheadRead) return;
  aheadRead = key;
  let ahead: Stretch[] = [];
  if (from <= to) {
    const count = Math.max(
      1,
      Math.min(MOST_BUCKETS, Math.round((shape.columns * (to - from + 1)) / (shape.end - shape.from))),
    );
    ahead = (await series(watched, { from, to, buckets: count })).buckets ?? [];
  }
  if (mine !== generation) return;
  useWatch.setState({ ahead });
  if (told) return;
  told = true;
  const name = `${watched.name}.${watched.field}`;
  const steps = grouped(Math.max(to, step) - shape.from);
  happened({
    key: `watch:${name}`,
    what: tx`${name} over ${steps} steps · min, max and last of each column, from the engine's series`,
    // Time frame 2 keeps the counts beside the lane's line.
    counts: true,
  });
}

/**
 * A column of the lane: the least and the most of the stretches whose middle falls in it, and
 * the last value, each with its step where the engine said it.
 */
export interface WatchColumn {
  min: number | null;
  max: number | null;
  last: unknown;
  minStep: number | null;
  maxStep: number | null;
  lastStep: number | null;
  /** The first and the last step of the column's stretches. */
  from: number;
  to: number;
}

/** A point of the lane: one of its column's least, most or last, with its step. */
export interface WatchPoint {
  value: number;
  step: number;
  which: "highest" | "lowest" | "last";
  /** The column's steps. */
  from: number;
  to: number;
}

/**
 * The point of a column nearest a height of the lane (`y` places a value): its most, its least
 * or its last, each where the engine named its step. None for a column that holds no number.
 */
export function pointNear(column: WatchColumn | null, at: number, y: (value: number) => number): WatchPoint | null {
  if (!column) return null;
  const { from, to } = column;
  const points: WatchPoint[] = [];
  if (typeof column.max === "number" && column.maxStep !== null)
    points.push({ value: column.max, step: column.maxStep, which: "highest", from, to });
  if (typeof column.min === "number" && column.minStep !== null)
    points.push({ value: column.min, step: column.minStep, which: "lowest", from, to });
  if (typeof column.last === "number" && column.lastStep !== null)
    points.push({ value: column.last, step: column.lastStep, which: "last", from, to });
  points.sort((a, b) => Math.abs(y(a.value) - at) - Math.abs(y(b.value) - at));
  return points[0] ?? null;
}

/** The lane's columns: what each column's stretches come to, placed by `at(step)` in columns. */
export function watchColumns(
  stretches: readonly Stretch[],
  columns: number,
  at: (step: number) => number,
): (WatchColumn | null)[] {
  const out: (WatchColumn | null)[] = Array.from({ length: Math.max(0, columns) }, () => null);
  for (const s of stretches) {
    const column = Math.floor(at((s.from + s.to) / 2));
    if (column < 0 || column >= columns) continue;
    const held = out[column];
    const ownMin = held?.min == null || (s.min != null && s.min < held.min);
    const ownMax = held?.max == null || (s.max != null && s.max > held.max);
    // The last value of the column is of its latest stretch that has one.
    const later = !held || s.to >= held.to;
    const ownLast = later && s.last !== null;
    out[column] = {
      min: ownMin ? s.min : held!.min,
      max: ownMax ? s.max : held!.max,
      minStep: ownMin ? (s.min_step ?? null) : held!.minStep,
      maxStep: ownMax ? (s.max_step ?? null) : held!.maxStep,
      last: ownLast ? s.last : (held?.last ?? s.last),
      lastStep: ownLast || !held ? (s.last_step ?? null) : held.lastStep,
      from: held ? Math.min(held.from, s.from) : s.from,
      to: later ? s.to : held!.to,
    };
  }
  return out;
}

/** The value after `step`: the last of the stretch that holds it, when that stretch ends there. */
export function valueAt(stretches: readonly Stretch[], step: number): unknown {
  const s = stretches.find((s) => s.from <= step && step <= s.to);
  return s && s.to === step ? s.last : undefined;
}

/** Keeps the watched value read as the game goes, and lets it go with another game. */
export function installWatch(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  let reloads = useStudio.getState().reloads.length;
  const off = useStudio.subscribe((s, prev) => {
    if (s.project !== prev.project) return stopWatching();
    if (s.phase !== prev.phase && s.phase !== "ready") {
      stale = true;
      return;
    }
    if (s.playing !== prev.playing) {
      if (timer !== null) clearInterval(timer);
      timer = s.playing ? setInterval(() => void refreshWatch(), WATCH_READ_MS) : null;
    }
    // A script changed, or the game went back: the run after is another one.
    const changed = s.reloads.length !== reloads || s.step < prev.step;
    reloads = s.reloads.length;
    if (changed) stale = true;
    if (
      s.phase === "ready" &&
      !s.playing &&
      (changed || s.step !== prev.step || s.phase !== prev.phase || prev.playing)
    ) {
      void refreshWatch();
    }
  });
  return () => {
    off();
    if (timer !== null) clearInterval(timer);
    stopWatching();
  };
}
