/**
 * The editor's own speed as "The editor's own speed" shows it, read from the one count the
 * app puts in the page before anything else (`window.__coldwaveCount`, src-tauri/src/measure_probe.js),
 * the same count `pnpm measure:speed` reads. Here: the count's shape, what a second of it
 * comes to, the memory of the editor's processes with a short history, the startup's steps,
 * and the report a person copies into an issue. Nothing here keeps a call's contents, a path
 * or a name of a person's game: only counts, command names, sizes and times.
 */
import { call, commands, isTauri, type AppMetrics } from "@/platform/ipc";
import { selfProfile } from "./selfProfile";

export interface CallRow {
  calls: number;
  answered: number;
  sent: number;
  got: number;
  /** When it was first asked and first answered, by the page's clock. */
  first: number;
  firstAnswer?: number;
  last: number;
}

export interface CountedPicture {
  step: number;
  bytes: number;
  width: number;
  height: number;
  same: boolean;
  /** When the door sent it (wall clock, ms) and how long the engine took. */
  sentAt: number;
  ms: number;
  /** When it came, on the wall clock. */
  came: number;
}

/** What `window.__coldwaveCount.read()` answers. */
export interface Counted {
  since: number;
  now: number;
  timeOrigin: number;
  watching: boolean;
  watchedSince: number | null;
  commits: number;
  ownCommits: number;
  rendered: number;
  lastCommit: number;
  commitsAfter: Record<string, number>;
  tops: Record<string, number>;
  /** The parts drawn under each place drawn again from its top. */
  topParts?: Record<string, number>;
  /** Redraws in which every part drew nothing on the page (while watched). */
  blankCommits?: number;
  calls: Record<string, CallRow>;
  came: number;
  cameBytes: number;
  drawnCount: number;
  pictures: CountedPicture[];
  drawn: { step: number; at: number; area: number }[];
  beats: number[];
  usable: { firstCommit: number | null; landing: number | null; canvas: number | null };
}

export interface Count {
  reset(): void;
  watch(on: boolean): void;
  watching(): boolean;
  picture(step: number, bytes: number, sentAt: number, ms: number, width: number, height: number, same: boolean): void;
  drew(step: number, area: number): void;
  read(lists?: boolean | number): Counted;
}

/** The count, when the app put it in the page (not in a plain browser's development page). */
export const theCount = (): Count | null =>
  (globalThis as unknown as { __coldwaveCount?: Count }).__coldwaveCount ?? null;

export interface Ranked {
  name: string;
  /** A second. */
  rate: number;
}

export interface CallRate {
  command: string;
  calls: number;
  /** Kilobytes a second, sent and read back. */
  sentKb: number;
  gotKb: number;
}

/** One second (or however long) of the count: the difference of two reads. */
export interface Rates {
  seconds: number;
  commits: number;
  /** Null when parts were not counted over the span (not watching). */
  rendered: number | null;
  /** Redraws a second that drew nothing on the page; null when not counted. */
  blank: number | null;
  calls: number;
  /** Kilobytes a second across the bridge, read back and sent, by every command. */
  gotKb: number;
  sentKb: number;
  came: number;
  drawn: number;
  /** Megabytes of pictures a second, and a picture's size in megabytes. */
  pictureMb: number;
  eachMb: number | null;
  places: Ranked[];
  causes: Ranked[];
  topCalls: CallRate[];
}

const top = (record: Record<string, number>, before: Record<string, number>, seconds: number, n: number): Ranked[] =>
  Object.entries(record)
    .map(([name, count]) => ({ name, rate: (count - (before[name] ?? 0)) / seconds }))
    .filter((r) => r.rate > 0)
    .sort((a, b) => b.rate - a.rate)
    .slice(0, n);

/** What happened between two reads, a second. `n`: how many places, causes and calls are named. */
export function ratesOf(before: Counted | null, after: Counted, n = 5): Rates {
  // No read before, or a count started again since it: everything since the count's start.
  const from = before && before.since === after.since ? before : null;
  const seconds = Math.max(0.001, (after.now - (from?.now ?? after.since)) / 1000);
  const callsOf = (c: Counted | null, command: string) => c?.calls[command];
  const allRates = Object.entries(after.calls)
    .map(([command, row]) => {
      const was = callsOf(from, command);
      return {
        command,
        calls: (row.calls - (was?.calls ?? 0)) / seconds,
        sentKb: (row.sent - (was?.sent ?? 0)) / 1024 / seconds,
        gotKb: (row.got - (was?.got ?? 0)) / 1024 / seconds,
      };
    })
    .filter((r) => r.calls > 0 || r.gotKb > 0);
  const topCalls = [...allRates].sort((a, b) => b.calls - a.calls || b.gotKb - a.gotKb).slice(0, n);
  const sum = (of: (r: CallRate) => number) => allRates.reduce((total, r) => total + of(r), 0);
  const came = after.came - (from?.came ?? 0);
  const cameBytes = after.cameBytes - (from?.cameBytes ?? 0);
  const watchedAlong = after.watching && (from === null || (from.watching && from.watchedSince === after.watchedSince));
  return {
    seconds,
    commits: (after.commits - (from?.commits ?? 0)) / seconds,
    rendered: watchedAlong ? (after.rendered - (from?.rendered ?? 0)) / seconds : null,
    blank:
      watchedAlong && after.blankCommits !== undefined
        ? (after.blankCommits - (from?.blankCommits ?? 0)) / seconds
        : null,
    calls: sum((r) => r.calls),
    gotKb: sum((r) => r.gotKb),
    sentKb: sum((r) => r.sentKb),
    came: came / seconds,
    drawn: (after.drawnCount - (from?.drawnCount ?? 0)) / seconds,
    pictureMb: cameBytes / 1048576 / seconds,
    eachMb: came > 0 ? cameBytes / came / 1048576 : null,
    // Where the parts were drawn, by how many parts a second (an older count: by how many times).
    places: watchedAlong
      ? after.topParts
        ? top(after.topParts, from?.topParts ?? {}, seconds, n)
        : top(after.tops, from?.tops ?? {}, seconds, n)
      : [],
    causes: top(after.commitsAfter, from?.commitsAfter ?? {}, seconds, n),
    topCalls,
  };
}

export interface Spread {
  median: number;
  p95: number;
}

/** Median and 95th percentile; null when there is nothing. */
export function spreadOf(values: readonly number[]): Spread | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
  return { median: at(0.5), p95: at(0.95) };
}

/**
 * A picture's age, from the engine starting its step to its step drawn on the game's canvas
 * (the largest drawn), in milliseconds: the same reckoning as the speed script's.
 */
export function agesOf(counted: Pick<Counted, "pictures" | "drawn">, since = 0): Spread | null {
  const largest = Math.max(0, ...counted.drawn.map((d) => d.area));
  const came = new Map(counted.pictures.map((p) => [p.step, p]));
  const ages = counted.drawn.flatMap((d) => {
    const p = d.area === largest && d.at >= since ? came.get(d.step) : undefined;
    return p?.sentAt ? [d.at - (p.sentAt - p.ms)] : [];
  });
  return spreadOf(ages);
}

/** The editor's processes, in megabytes: the app itself, its page's web view and the engine. */
export interface MemorySample {
  /** By the page's clock, ms. */
  at: number;
  app: number | null;
  page: number | null;
  engine: number | null;
  /** Language servers, runs, terminals and the rest. */
  other: number | null;
}

const MB = 1048576;

/** The rows of upstream's process breakdown, summed into the three the panel names. */
export function sampleOf(metrics: Pick<AppMetrics, "memory">, at: number): MemorySample {
  const sums: Record<"app" | "page" | "engine" | "other", number | null> = {
    app: null,
    page: null,
    engine: null,
    other: null,
  };
  const add = (key: keyof typeof sums, bytes: number | null) => {
    if (bytes === null) return;
    sums[key] = (sums[key] ?? 0) + bytes / MB;
  };
  for (const row of metrics.memory) {
    if (row.category === "app") add(row.label === "Backend" ? "app" : "page", row.bytes);
    else if (/frost/i.test(row.label)) add("engine", row.bytes);
    else add("other", row.bytes);
  }
  return { at, ...sums };
}

/** How many memory samples are kept: an hour of one a minute, or more often while the panel is open. */
export const MEMORY_KEPT = 180;
const memory: MemorySample[] = [];
let lastMetrics: { metrics: AppMetrics; at: number } | null = null;

/** Notes one sample, keeping the last `MEMORY_KEPT`. */
export function noteMemory(sample: MemorySample) {
  memory.push(sample);
  if (memory.length > MEMORY_KEPT) memory.splice(0, memory.length - MEMORY_KEPT);
}

export const memorySamples = (): readonly MemorySample[] => memory;

/** Asks upstream's process breakdown for the editor's memory now; nothing outside the app. */
export async function sampleMemory(): Promise<MemorySample | null> {
  if (!isTauri()) return null;
  try {
    const metrics = await call(commands.appMetrics());
    const at = performance.now();
    lastMetrics = { metrics, at };
    const sample = sampleOf(metrics, at);
    noteMemory(sample);
    return sample;
  } catch {
    return null;
  }
}

/** A sample of memory every `every` ms (a minute), the first now. Returns the stop. */
export function installMemory(every: number): () => void {
  void sampleMemory();
  const timer = setInterval(() => void sampleMemory(), every);
  return () => clearInterval(timer);
}

/** A sample now: the panel opened, or asks every two seconds while open. */
export const sampleNow = () => void sampleMemory();

export interface Phase {
  name: string;
  /** From the process's start, ms; null when not known. */
  at: number | null;
}

/**
 * The startup's steps, from the process's start: what the backend says of its own (`app_metrics`)
 * and what the page counted (the page began, its first call answered, the engine looked for and
 * checked, the first commit, the start screen, the game's first picture).
 */
export function startupOf(
  metrics: Pick<AppMetrics, "startup" | "uptimeMs"> | null,
  measuredAt: number,
  counted: Pick<Counted, "usable" | "calls"> | null,
): Phase[] {
  const s = metrics?.startup;
  // The page's clock began this long after the process did (within a call's time).
  const page = metrics?.uptimeMs != null ? metrics.uptimeMs - measuredAt : null;
  const onPage = (t: number | null | undefined) => (page !== null && t != null ? page + t : null);
  const status = counted?.calls["engine_status"];
  const phases: Phase[] = [
    { name: "process to main", at: s?.processToMainMs ?? null },
    { name: "backend set up", at: s?.processToSetupMs != null ? s.processToSetupMs + (s.setupMs ?? 0) : null },
    { name: "page began", at: page },
    { name: "first call", at: s?.firstIpcMs ?? null },
    { name: "engine found and checked", at: onPage(status?.firstAnswer) },
    { name: "first commit", at: onPage(counted?.usable.firstCommit) },
    { name: "start screen", at: onPage(counted?.usable.landing) },
    { name: "game's first picture", at: onPage(counted?.usable.canvas) },
  ];
  return phases.filter((p) => p.at !== null);
}

/** The latest `app_metrics` answer and when it came, for the startup's steps. */
export const latestMetrics = () => lastMetrics;

export interface Seen {
  rates: Rates | null;
  age: Spread | null;
  memory: readonly MemorySample[];
  startup: Phase[];
  longTasks: { count: number; worst: number };
  /** Whether the window is hidden or not in front: rates and ages read low then. */
  hidden: boolean;
  focused: boolean;
  /** Seconds the parts have been counted (the panel open). */
  watchedFor: number | null;
}

const n1 = (v: number) => (v >= 100 ? Math.round(v).toString() : v.toFixed(1));

/**
 * The text a person pastes into an issue: counts, command names, sizes and times, the
 * page's state, the machine's cores. No path, no game's name, no person's name.
 */
export function reportOf(seen: Seen, version: string): string {
  const lines = [`The editor's own speed (${version}, ${navigator.hardwareConcurrency || "?"} cores)`];
  lines.push(
    seen.hidden || !seen.focused
      ? `Window ${seen.hidden ? "hidden" : "not in front"}: frames and timers are slowed, so rates and ages read low; counts and memory stand.`
      : "Window in front.",
  );
  const r = seen.rates;
  if (r) {
    lines.push(
      "",
      `Over the last ${n1(r.seconds)} s, a second:`,
      `  commits ${n1(r.commits)}, of them drawing nothing ${r.blank === null ? "not counted" : n1(r.blank)}, parts drawn ${r.rendered === null ? "not counted" : n1(r.rendered)}`,
      `  calls ${n1(r.calls)}`,
      `  pictures came ${n1(r.came)}, drawn ${n1(r.drawn)}, ${n1(r.pictureMb)} MB/s, ${r.eachMb === null ? "-" : r.eachMb.toFixed(2)} MB each`,
    );
    if (seen.age) lines.push(`  picture age ${n1(seen.age.median)} ms, slowest ${n1(seen.age.p95)} ms`);
    if (r.places.length) lines.push("Drawn again at:", ...r.places.map((p) => `  ${p.name}  ${n1(p.rate)}/s`));
    if (r.causes.length) lines.push("Commits after:", ...r.causes.map((p) => `  ${p.name}  ${n1(p.rate)}/s`));
    if (r.topCalls.length)
      lines.push(
        "Calls:",
        ...r.topCalls.map((c) => `  ${c.command}  ${n1(c.calls)}/s  in ${n1(c.gotKb)} KB/s  out ${n1(c.sentKb)} KB/s`),
      );
  }
  lines.push(`Long tasks: ${seen.longTasks.count}, the longest ${Math.round(seen.longTasks.worst)} ms`);
  const mem = seen.memory;
  if (mem.length) {
    const first = mem[0]!;
    const last = mem.at(-1)!;
    const mins = (last.at - first.at) / 60000;
    const row = (name: string, key: "app" | "page" | "engine" | "other") =>
      last[key] === null
        ? null
        : `  ${name} ${Math.round(last[key]!)} MB${first[key] !== null && mins > 0 ? ` (${last[key]! - first[key]! >= 0 ? "+" : ""}${Math.round(last[key]! - first[key]!)} over ${n1(mins)} min${mins >= 2 ? `, ${n1((last[key]! - first[key]!) / mins)} MB a minute` : ""})` : ""}`;
    lines.push(
      "Memory:",
      ...[row("app", "app"), row("page", "page"), row("engine", "engine"), row("other", "other")].filter(
        (l): l is string => l !== null,
      ),
    );
  }
  if (seen.startup.length)
    lines.push("Startup, from the process's start:", ...seen.startup.map((p) => `  ${p.name} ${Math.round(p.at!)} ms`));
  return lines.join("\n");
}

/** Rates are over the last few reads, so one busy second does not make the panel jump. */
const READS_KEPT = 5;
/** The pictures' and draws' tails read for a picture's age. */
export const AGE_TAIL = 240;
const reads: Counted[] = [];

/** Reads the count once more (the panel, once a second); a count started again forgets the reads before. */
export function readCount(): Counted | null {
  const read = theCount()?.read(AGE_TAIL) ?? null;
  if (!read) return null;
  if (reads.length && reads.at(-1)!.since !== read.since) reads.length = 0;
  reads.push(read);
  if (reads.length > READS_KEPT) reads.shift();
  return read;
}

/** Forgets the reads: the panel closed, so the next opening starts from its own. */
export const forgetReads = () => void (reads.length = 0);

/** What the panel shows now: over the last few reads, else since the count began. */
export function seenNow(): Seen {
  const last = reads.at(-1) ?? null;
  const first = reads.length > 1 ? reads[0]! : null;
  const metrics = latestMetrics();
  const { longTasks } = selfProfile();
  return {
    rates: last ? ratesOf(first, last) : null,
    age: last ? agesOf(last, first ? last.timeOrigin + first.now : 0) : null,
    memory: memorySamples(),
    startup: startupOf(metrics?.metrics ?? null, metrics?.at ?? 0, last),
    longTasks,
    hidden: typeof document !== "undefined" && document.visibilityState === "hidden",
    focused: typeof document !== "undefined" && document.hasFocus(),
    watchedFor: last?.watchedSince != null ? (last.now - last.watchedSince) / 1000 : null,
  };
}
