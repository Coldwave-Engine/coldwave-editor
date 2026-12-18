/**
 * The game's frames as the engine's profiler measured them, for the Profiler's Frames view:
 * the summary of the frames kept (`profile.summary`: its sentences, what bounds a frame, the
 * processor's and the graphics card's share), the spikes it caught with their causes
 * (`profile.spikes`), the frames kept in stretches for the strip (`profile.frames {from, to}`),
 * each pass's time on the graphics card (`profile.frames`' passes, `render.passes`' draws), and
 * the counters of the last frame drawn (`profile.frame`). An engine without `profile.summary`
 * answers E0412 and is said to be older. Every number is the engine's; one it does not give
 * is null, never 0. Time is no part of the game: it differs from run to run.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";

/** What the profiler says bounds a frame. */
export type Bound = "cpu" | "gpu" | "present";

export interface FrameSummary {
  from: number;
  to: number;
  frames: number;
  /** The engine's own sentences. */
  text: string;
  bound: Bound | null;
  medianMs: number | null;
  p99Ms: number | null;
  maxMs: number | null;
  cpuMs: number | null;
  /** Null where the graphics card is not timed; `gpuUnavailable` says why. */
  gpuMs: number | null;
  presentMs: number | null;
  /** The display's refresh, the frame's budget. */
  periodMs: number | null;
  missed: number;
  spikes: number;
  gpuUnavailable: string | null;
  /** How busy the machine was as the frames were measured, as the engine read it; null from one that does not say. */
  load: { average: number; cores: number } | null;
  /** The engine's sentence that the machine is busy, taken out of `text`; null when it says none. */
  busy: string | null;
  /** The window the frames were drawn into; null with none, or from an engine that does not say. */
  window: FrameWindow | null;
  /** Whether a pass on the card began before the ones before it ended; null when the engine does not say. */
  gpuOverlapped: boolean | null;
}

/** The window as the engine says it (`profile.summary` window): the pixels drawn, its size in points, pixels to a point, and whether it waits for the display. */
export interface FrameWindow {
  pixels: [number, number];
  points: [number, number];
  scale: number;
  vsync: boolean;
}

/** The window of a summary, when the engine says all of it. */
function windowOf(said: unknown): FrameWindow | null {
  const w = rec(said);
  const pair = (v: unknown): [number, number] | null => {
    const [a, b] = Array.isArray(v) ? v.map(num) : [];
    return a != null && b != null ? [a, b] : null;
  };
  const [pixels, points, scale] = [pair(w.pixels), pair(w.points), num(w.scale)];
  if (!pixels || !points || scale === null || typeof w.vsync !== "boolean") return null;
  return { pixels, points, scale, vsync: w.vsync };
}

/** A stretch of frames on the strip: its longest and median frame, and the card's median. */
export interface FrameStretch {
  from: number;
  to: number;
  maxMs: number;
  medianMs: number;
  gpuMs: number | null;
  missed: number;
}

/** Why the profiler says a spike came. */
export type SpikeCause = "game_work" | "gpu" | "one_off" | "cpu" | "present" | "outside";

export interface Spike {
  frame: number;
  /** The step the frame drew, else the last it ran; null when it says neither. */
  step: number | null;
  cause: SpikeCause | string;
  totalMs: number;
  medianMs: number | null;
  gpuMs: number | null;
  missed: number;
  why: string;
  /** Its longest spans and passes, each with its median (the engine keeps three of each). */
  spans: SpikePart[];
  passes: SpikePart[];
  /** The engine's own record of it, as it answered: what the agent is given when asked about it. */
  record: unknown;
}

export interface SpikePart {
  name: string;
  ms: number;
  medianMs: number | null;
  /** The script's line it was at (FILE:LINE), when it is in one. */
  at: string | null;
}

/** One pass of the frame: its median on the graphics card, and its draws in the last picture. */
export interface PassTime {
  name: string;
  gpuMs: number | null;
  draws: number | null;
}

/** The last picture's work, as counted. */
export interface FrameCounters {
  draws: number | null;
  triangles: number | null;
  lightsUsed: number | null;
  lightsLeftOut: number | null;
  /** What the engine asked of the card for textures, buffers and targets together. */
  gpuBytes: number | null;
}

export interface FrameProfile {
  summary: FrameSummary;
  stretches: FrameStretch[];
  spikes: Spike[];
  passes: PassTime[];
  counters: FrameCounters;
  /** Why the last frame says nothing (`profile.frame`'s `why`): none ended yet, say; null otherwise. */
  why: string | null;
}

type Said = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);
const rec = (v: unknown): Said => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Said) : {});
const list = (v: unknown): Said[] => (Array.isArray(v) ? v.map(rec) : []);

function parsed(answer: string): Said | null {
  try {
    const said: unknown = JSON.parse(answer);
    return typeof said === "object" && said !== null ? (said as Said) : null;
  } catch {
    return null;
  }
}

const BOUNDS: readonly string[] = ["cpu", "gpu", "present"];

/** The engine's word for a frame that waits for the display (`"vsync"`), as the Profiler says it. */
const boundOf = (said: string | null): Bound | null => {
  const word = said === "vsync" ? "present" : said;
  return word && BOUNDS.includes(word) ? (word as Bound) : null;
};

/** `profile.summary`'s answer, as the view reads it; null for one that is not. */
/** The engine's sentence that the machine is busy, as it writes it in its text. */
const BUSY = /The machine is busy.*?\.(?=\s|$)/;

/** The busy machine's sentence of a text, and the text without it. */
export function busyOf(said: string): { busy: string | null; rest: string } {
  const found = said.match(BUSY);
  if (!found) return { busy: null, rest: said };
  return {
    busy: found[0],
    rest: said
      .replace(found[0], "")
      .replace(/\s{2,}/g, " ")
      .trim(),
  };
}

export function summaryOf(answer: string): FrameSummary | null {
  const said = parsed(answer);
  if (!said || typeof said.text !== "string") return null;
  const frame = rec(said.frame);
  const bound = text(said.bound);
  const load = rec(said.load);
  const [average, cores] = [num(load.average), num(load.cores)];
  const note = text(said.note);
  const { busy, rest } = busyOf(said.text);
  return {
    from: num(said.from) ?? 0,
    to: num(said.to) ?? 0,
    frames: num(said.frames) ?? 0,
    text: rest,
    bound: boundOf(bound),
    medianMs: num(frame.median_ms),
    p99Ms: num(frame.p99_ms),
    maxMs: num(frame.max_ms),
    cpuMs: num(frame.cpu_ms),
    gpuMs: num(frame.gpu_ms),
    presentMs: num(frame.present_ms),
    periodMs: num(frame.period_ms),
    missed: num(frame.missed) ?? 0,
    spikes: num(said.spikes) ?? 0,
    gpuUnavailable: text(said.gpu_unavailable),
    load: average !== null && cores !== null ? { average, cores } : null,
    busy: note ?? busy,
    window: windowOf(said.window),
    gpuOverlapped: typeof said.gpu_overlapped === "boolean" ? said.gpu_overlapped : null,
  };
}

/** One stretch of `profile.frames {from, to}`; null for an answer with no frame in it. */
export function stretchOf(answer: string): FrameStretch | null {
  const said = parsed(answer);
  const maxMs = num(said?.max_ms);
  const medianMs = num(said?.median_ms);
  if (!said || maxMs === null || medianMs === null) return null;
  return {
    from: num(said.from) ?? 0,
    to: num(said.to) ?? 0,
    maxMs,
    medianMs,
    gpuMs: num(rec(said.gpu).median_ms),
    missed: num(said.missed) ?? 0,
  };
}

function partsOf(said: unknown): SpikePart[] {
  return list(said).flatMap((p) => {
    const name = text(p.name);
    const ms = num(p.ms);
    return name && ms !== null ? [{ name, ms, medianMs: num(p.median_ms), at: text(p.at) }] : [];
  });
}

/** `profile.spikes`' answer, the most severe first, as the engine keeps them. */
export function spikesOf(answer: string): Spike[] {
  return list(parsed(answer)?.spikes).flatMap((s) => {
    const frame = num(s.frame);
    const totalMs = num(s.total_ms);
    if (frame === null || totalMs === null) return [];
    const ran = Array.isArray(s.steps) ? s.steps.map(num).filter((n): n is number => n !== null) : [];
    return [
      {
        frame,
        step: num(s.drew) ?? ran.at(-1) ?? null,
        cause: text(s.cause) ?? "outside",
        totalMs,
        medianMs: num(s.median_ms),
        gpuMs: num(s.gpu_ms),
        missed: num(s.missed) ?? 0,
        why: text(s.why) ?? "",
        spans: partsOf(s.spans),
        passes: partsOf(s.passes),
        record: s,
      },
    ];
  });
}

/**
 * Each pass in the order `render.passes` runs them, with its median on the card over the frames
 * kept (`profile.frames`' passes, else `render.passes`' `gpu_ms` of the last picture).
 */
export function passTimesOf(passesAnswer: string, framesAnswer: string | null): PassTime[] {
  const timed = new Map(
    list(framesAnswer ? parsed(framesAnswer)?.passes : null).map((p) => [text(p.name), num(p.median_ms)]),
  );
  return list(parsed(passesAnswer)?.passes).flatMap((p) => {
    const name = text(p.name);
    if (!name) return [];
    return [{ name, gpuMs: timed.get(name) ?? num(p.gpu_ms), draws: num(p.draw_calls) }];
  });
}

/** The counters of `profile.frame`'s last picture. */
export function countersOf(frameAnswer: string): FrameCounters {
  const counted = new Map(list(parsed(frameAnswer)?.counters).map((c) => [text(c.name), num(c.value)]));
  const got = (name: string) => counted.get(name) ?? null;
  const bytes = ["gpu.texture_bytes", "gpu.buffer_bytes", "gpu.target_bytes"].map(got);
  return {
    draws: got("draw_calls"),
    triangles: got("triangles"),
    lightsUsed: got("lights.used"),
    lightsLeftOut: got("lights.left_out"),
    gpuBytes: bytes.every((b) => b === null) ? null : bytes.reduce<number>((t, b) => t + (b ?? 0), 0),
  };
}

/** How many stretches the strip shows at most: the frames kept cut into stretches this many. */
export const STRETCHES = 40;
/** The frames an engine before r414 keeps, and a stretch of them: 600 over the strip's 40. */
const KEPT_BEFORE = 600;
const STRETCH_BEFORE = KEPT_BEFORE / STRETCHES;

/**
 * The frames in a stretch: 15 while 600 frames or fewer are kept, the same at every read. An
 * engine that keeps more (3,600 from r414, and how many is a setting there) fills over a minute
 * of play: the size then grows by whole fifteens (30 to 1,200 frames, 45 to 1,800, ... 90 to
 * 3,600), so it changes five times on the way and not at every read, and the stretches read
 * whole before are still the ones asked for.
 */
export const stretchSize = (kept: number) => STRETCH_BEFORE * Math.max(1, Math.ceil(kept / KEPT_BEFORE));

/**
 * The frames kept, cut at whole multiples of `size` (frame 0, 15, 30, ...), oldest first: a
 * stretch keeps its frames from one read to the next, so a whole one already read is never
 * asked again. The first and last are cut to the frames kept.
 */
export function stretches(from: number, to: number, size: number): [number, number][] {
  if (to < from) return [];
  const cut: [number, number][] = [];
  for (let k = Math.floor(from / size); k <= Math.floor(to / size); k++)
    cut.push([Math.max(from, k * size), Math.min(to, k * size + size - 1)]);
  return cut;
}

/** The whole stretches read, by "from:to": a frame that ended never changes, so neither does one of them. */
const known = new Map<string, FrameStretch | null>();

interface FrameProfileState {
  engine: "unknown" | "answers" | "older";
  profile: FrameProfile | null;
  problem: string | null;
  /** The spike picked on the strip, by its frame. */
  picked: number | null;
}

export const useFrameProfile = create<FrameProfileState>(() => ({
  engine: "unknown",
  profile: null,
  problem: null,
  picked: null,
}));

const read = (method: string, params: object = {}) => call(commands.engineRead(method, JSON.stringify(params)));
const isOlder = (e: unknown) => /^E0412/.test(errorText(e));

let generation = 0;

/** Reads the frames kept again, and says the engine is older when it has no profiler. */
export async function readFrameProfile(): Promise<void> {
  const mine = ++generation;
  let summaryText: string;
  try {
    summaryText = await read("profile.summary");
  } catch (e) {
    if (mine !== generation) return;
    useFrameProfile.setState(
      isOlder(e) ? { engine: "older", profile: null, problem: null } : { problem: errorText(e) },
    );
    return;
  }
  const summary = summaryOf(summaryText);
  if (!summary) return;
  const quiet = (p: Promise<string>) => p.catch(() => null);
  const [spikes, frames, frame, passes] = await Promise.all([
    // Every spike kept for the strip's marks: the engine answers its worst three when not asked.
    quiet(read("profile.spikes", { worst: 32 })),
    quiet(read("profile.frames")),
    quiet(read("profile.frame")),
    quiet(read("render.passes")),
  ]);
  const kept = frames ? parsed(frames) : null;
  const [first, last] = [num(kept?.from) ?? summary.from, num(kept?.to) ?? summary.to];
  const size = stretchSize(last - first + 1);
  // Only the stretches not read whole before are asked: at sixty frames a second, eight or nine
  // every two seconds of playing, where every stretch was asked again before.
  for (const key of known.keys()) if (Number(key.split(":")[1]) < first) known.delete(key);
  const strip = await Promise.all(
    stretches(first, last, size).map(async ([from, to]) => {
      const key = `${from}:${to}`;
      if (known.has(key)) return known.get(key)!;
      const said = await quiet(read("profile.frames", { from, to }));
      const stretch = said ? stretchOf(said) : null;
      // Whole, and ended before the last frame kept: it is what it will always be.
      if (to - from + 1 === size && to < last) known.set(key, stretch);
      return stretch;
    }),
  );
  if (mine !== generation) return;
  useFrameProfile.setState({
    engine: "answers",
    problem: null,
    profile: {
      summary,
      stretches: strip.flatMap((s) => (s ? [s] : [])),
      spikes: spikes ? spikesOf(spikes) : [],
      passes: passes ? passTimesOf(passes, frames) : [],
      counters: frame ? countersOf(frame) : countersOf("{}"),
      why: frame ? text(parsed(frame)?.why) : null,
    },
  });
}

/** Another game: nothing of the last one's frames is shown, and its engine is asked afresh. */
export function forgetFrameProfile(): void {
  generation++;
  known.clear();
  useFrameProfile.setState({ engine: "unknown", profile: null, problem: null, picked: null });
}

/** What a step's own frame says of its time (`profile.frame {step}`'s `note`): a replayed step's is not wall time. */
export async function readStepNote(step: number): Promise<string | null> {
  try {
    return text(parsed(await read("profile.frame", { step }))?.note);
  } catch {
    return null;
  }
}

/** What the Profiler shows: the step on the rail, the frames kept, or where the steps' work and time went. */
export type ProfilerMode = "step" | "frames" | "flame";

export const useProfilerMode = create<{ mode: ProfilerMode }>(() => ({ mode: "step" }));

export function showProfilerMode(mode: ProfilerMode): void {
  useProfilerMode.setState({ mode });
}
