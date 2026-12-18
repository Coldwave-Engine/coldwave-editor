/**
 * How a playing game keeps pace, counted here from the pictures that reach the window: steps a
 * second (from the steps the pictures show) and pictures a second, over the last ten seconds,
 * and where a picture's time went on its way. Pictures behind with every step made is one
 * thing (the window is slow); steps behind is another (the game is late), told apart because
 * a step is counted by its number, not by its picture.
 */
import { create } from "zustand";
import { currentEngineSettings } from "@/platform/engineSettings";
import { useDock } from "./dock";
import { recentPictures, type PictureTime } from "./frames";
import { installMemory } from "./selfCount";
import { installSelfProfile } from "./selfProfile";
import { useStudio } from "./store";

/** The parts of a picture's time, in the order it goes through them. */
export const PARTS = ["engine", "sent", "waiting", "decoded"] as const;
export type Part = (typeof PARTS)[number];

export interface Pace {
  /** Over how long it was counted, in seconds. */
  seconds: number;
  steps: number;
  /** The steps a second the game makes at its speed: sixty at 1×. */
  wanted: number;
  pictures: number;
  /** The pictures a second asked of the engine. */
  asked: number;
  /** Each part's median, in milliseconds, and their sum. */
  parts: Record<Part, number>;
  total: number;
  /** The slowest pictures: their step, their time and the part most of it went to. */
  slowest: { step: number; ms: number; most: Part }[];
}

/** Below this share of what is wanted, a count is behind. */
const BEHIND = 0.95;
/** Less than this counted says nothing yet. */
const LEAST_MS = 2000;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[sorted.length >> 1]! : 0;
};
const whole = (p: PictureTime) => p.engine + p.sent + p.waiting + p.decoded;

/** The pace of these pictures; null when they span too little time to say. */
export function paceOf(all: readonly PictureTime[], speed: number, asked: number): Pace | null {
  // A jump back (a lap of Loop, a going back while playing) starts the count again: steps are
  // counted as played since it, never as a difference across it.
  let from = 0;
  for (let i = 1; i < all.length; i++) if (all[i]!.step < all[i - 1]!.step) from = i;
  const pictures = all.slice(from);
  if (pictures.length < 3) return null;
  const first = pictures[0]!;
  const last = pictures.at(-1)!;
  const span = last.at - first.at;
  if (span < LEAST_MS) return null;
  const parts = Object.fromEntries(PARTS.map((part) => [part, median(pictures.map((p) => p[part]))])) as Record<
    Part,
    number
  >;
  const slowest = [...pictures]
    .sort((a, b) => whole(b) - whole(a))
    .slice(0, 3)
    .map((p) => ({
      step: p.step,
      ms: whole(p),
      most: PARTS.reduce((most, part) => (p[part] > p[most] ? part : most), "engine" as Part),
    }));
  return {
    seconds: span / 1000,
    steps: ((last.step - first.step) * 1000) / span,
    wanted: 60 * speed,
    pictures: ((pictures.length - 1) * 1000) / span,
    asked: Math.min(asked, 60 * speed),
    parts,
    total: PARTS.reduce((sum, part) => sum + parts[part], 0),
    slowest,
  };
}

/** The game makes fewer steps a second than it should: it is late. */
export const gameBehind = (pace: Pace) => pace.steps < pace.wanted * BEHIND;
/** Every step is made, and fewer pictures than asked reach the window. */
export const picturesBehind = (pace: Pace) => !gameBehind(pace) && pace.pictures < pace.asked * BEHIND;

export const usePace = create<{ pace: Pace | null }>(() => ({ pace: null }));

/**
 * Counts again once a second while the game plays; says nothing while it does not. The
 * editor's own speed is counted with it: this window's frames while the game plays or its
 * panel is open.
 */
export function installPace(): () => void {
  const unprofile = installSelfProfile(() => useStudio.getState().playing || useDock.getState().panel === "self");
  // The editor's memory, a sample a minute (its panel asks every two seconds while open).
  const unmemory = installMemory(60_000);
  // Only the pictures of this time of playing: before it the game stood, or was elsewhere.
  let since = performance.now();
  const count = () => {
    const { playing, speed } = useStudio.getState();
    const shown = recentPictures().filter((p) => p.at >= since);
    const pace = playing ? paceOf(shown, speed, currentEngineSettings().frameRate) : null;
    if (pace !== usePace.getState().pace) usePace.setState({ pace });
  };
  const timer = setInterval(count, 1000);
  const off = useStudio.subscribe((s, prev) => {
    if (s.playing !== prev.playing || s.speed !== prev.speed) {
      since = performance.now();
      count();
    }
  });
  return () => {
    clearInterval(timer);
    off();
    unprofile();
    unmemory();
    usePace.setState({ pace: null });
  };
}
