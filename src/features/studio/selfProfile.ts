/**
 * The editor's own speed, counted here: every part of a playing game's picture on its way to
 * the screen (the engine's step, draw, read back, encode and text, the pipe to the door, the
 * channel to this window, the wait, the bytes, the decode and the paint), this window's own
 * frames and its long tasks. The backend's calls, React's commits and the pictures' counts are
 * the app's one count (`selfCount.ts`). Outside React: a picture is noted, never rendered.
 */

/** Every part of one picture's time this window knows, in milliseconds; null: not timed. */
export interface PictureParts {
  /** When it was drawn, by `performance.now()`. */
  at: number;
  step: number;
  /** The picture's PNG, in kilobytes. */
  kilobytes: number;
  /** The step asked of the engine, as the door timed it. */
  stepped: number | null;
  /** The engine's own parts of the capture: drawn, read back from the graphics card, encoded, made text. */
  draw: number | null;
  read: number | null;
  encode: number | null;
  text: number | null;
  /** The capture's answer from the engine to the door: what the engine did not time. */
  pipe: number | null;
  /** The engine's side whole, as the door timed it. */
  engine: number;
  /** From the door to this window (the channel). */
  sent: number;
  /** Waiting for the picture before it to be shown. */
  waiting: number;
  /** Its base64 made bytes, decoded as a picture, and painted on the canvas. */
  bytes: number | null;
  decode: number | null;
  paint: number;
}

/** The stages of a picture as "The editor's own speed" lists them, in the order it goes through them. */
export const STAGES = [
  "stepped",
  "draw",
  "read",
  "encode",
  "text",
  "pipe",
  "sent",
  "waiting",
  "bytes",
  "decode",
  "paint",
] as const;
export type Stage = (typeof STAGES)[number];

/** How long what is counted is kept. */
export const KEPT_MS = 10_000;
/** A task of the window's own this long or longer is a long one, as browsers count them. */
export const LONG_TASK_MS = 50;

export interface Spread {
  median: number;
  p95: number;
  worst: number;
}

export interface SelfProfile {
  /** Over how long, in seconds. */
  seconds: number;
  pictures: number;
  /** Pictures a second. */
  rate: number;
  stages: Partial<Record<Stage, Spread>>;
  kilobytes: Spread | null;
  /** The window's own frames: their time, and how many missed a refresh (over 1.5 of 16.7 ms). */
  frames: { count: number; ms: Spread; missed: number } | null;
  longTasks: { count: number; worst: number; counted: "browser" | "frames" };
}

const pictures: PictureParts[] = [];
/** The window's frames: when each began and how long since the one before. */
const frames: { at: number; ms: number }[] = [];
const longTasks: { at: number; ms: number }[] = [];
/** The browser counts long tasks itself (not every engine does); else they are frames this long. */
let browserCounts = false;

function trim<T extends { at: number }>(list: T[], now: number, most = 4000) {
  while (list.length && (list[0]!.at < now - KEPT_MS || list.length > most)) list.shift();
}

/** A picture was shown, with every part of its time. */
export function notePicture(parts: PictureParts) {
  pictures.push(parts);
  trim(pictures, parts.at);
}

/** Median, 95th percentile and worst of `values`; null when there are none. */
export function spread(values: readonly number[]): Spread | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
  return { median: at(0.5), p95: at(0.95), worst: sorted.at(-1)! };
}

/** What the editor's own speed was over the last `KEPT_MS`, from what was counted. */
export function profileOf(
  shown: readonly PictureParts[],
  frameGaps: readonly { at: number; ms: number }[],
  long: readonly { at: number; ms: number }[],
  counted: "browser" | "frames",
): SelfProfile {
  const span = shown.length > 1 ? (shown.at(-1)!.at - shown[0]!.at) / 1000 : 0;
  const stages: Partial<Record<Stage, Spread>> = {};
  for (const stage of STAGES) {
    const values = shown.map((p) => p[stage]).filter((v): v is number => v !== null);
    const s = spread(values);
    if (s) stages[stage] = s;
  }
  const gaps = frameGaps.map((f) => f.ms);
  const ms = spread(gaps);
  const tasks = counted === "browser" ? long : frameGaps.filter((f) => f.ms >= LONG_TASK_MS);
  return {
    seconds: span,
    pictures: shown.length,
    rate: span > 0 ? (shown.length - 1) / span : 0,
    stages,
    kilobytes: spread(shown.map((p) => p.kilobytes)),
    frames: ms ? { count: gaps.length, ms, missed: gaps.filter((g) => g > 25).length } : null,
    longTasks: { count: tasks.length, worst: Math.max(0, ...tasks.map((t) => t.ms)), counted },
  };
}

/** The editor's own speed now. */
export function selfProfile(now = performance.now()): SelfProfile {
  for (const list of [pictures, frames, longTasks] as { at: number }[][]) trim(list, now);
  return profileOf(pictures, frames, longTasks, browserCounts ? "browser" : "frames");
}

/** Forgets what was counted: another game, or a count started again. */
export function resetSelfProfile() {
  pictures.length = frames.length = longTasks.length = 0;
}

/**
 * Counts the window's own frames while `wanted()` says so (the game plays, or the panel is
 * open) and its long tasks always (the browser's own count where it keeps one). Returns the stop.
 */
export function installSelfProfile(wanted: () => boolean): () => void {
  let raf = 0;
  let last = 0;
  const frame = (now: number) => {
    if (last) {
      frames.push({ at: now, ms: now - last });
      trim(frames, now);
    }
    last = now;
    raf = wanted() ? requestAnimationFrame(frame) : 0;
    if (!raf) last = 0;
  };
  const wake = setInterval(() => {
    if (!raf && wanted()) raf = requestAnimationFrame(frame);
  }, 250);
  let observer: PerformanceObserver | null = null;
  try {
    if (PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
      observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) longTasks.push({ at: e.startTime + e.duration, ms: e.duration });
        trim(longTasks, performance.now());
      });
      observer.observe({ type: "longtask" });
      browserCounts = true;
    }
  } catch {
    observer = null;
  }
  return () => {
    clearInterval(wake);
    if (raf) cancelAnimationFrame(raf);
    observer?.disconnect();
  };
}
