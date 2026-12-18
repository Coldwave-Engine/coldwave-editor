/**
 * Where the two runs part, while a change on trial is compared (frame F7): the game on disk and
 * the kept game, served side by side on the same recorded input. Each is asked where its things
 * stand now (`world.query` of `Transform`), the running game as always and the kept one through
 * `engine_trial_read`; a thing standing elsewhere in the kept game is drawn there, dashed, as
 * "ball before". For the thing that stands furthest apart, each run is asked for its place step by
 * step (`world.series`), and the first step the two differ is where the runs part: "The two runs
 * part at 0:06.0, where ball's x is 331.0 and was 306.4". All of it is the engine's answers; a
 * game that stands still is asked, one question at a time, the newest last.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import type { EntityBox } from "./model";
import { boxesOf, useStudio } from "./store";
import { useTrial } from "./trial";

/** Closer than this, in the world's units, two places are the same. */
const SAME = 0.01;
/** The most things drawn where they stood in the kept game. */
const MOST = 3;

/** A thing that stands elsewhere in the kept game: how far, in the world's units, from where it is now. */
export interface Ghost {
  id: string;
  name: string;
  dx: number;
  dy: number;
}

/** Where the runs part: the first step a thing's place differs, and its values there in each run. */
export interface Parting {
  step: number;
  thing: string;
  field: "x" | "y";
  now: number;
  was: number;
}

interface PartingState {
  /** The step these answers are for; null: nothing asked. */
  of: number | null;
  ghosts: Ghost[];
  /** Where those things are drawn on the frame now, as the game stands. */
  boxes: EntityBox[];
  parting: Parting | null;
  /** The two runs stand the same at `of`. */
  same: boolean;
}

export const useParting = create<PartingState>(() => ({ of: null, ghosts: [], boxes: [], parting: null, same: false }));

type Placed = Map<string, { name: string; x: number; y: number }>;

/** The things with a place, as `world.query` answers. */
export function placesOf(said: unknown): Placed {
  const out: Placed = new Map();
  const things = (said as { entities?: unknown[] } | null)?.entities ?? [];
  for (const one of things) {
    const t = one as { id?: string; name?: string | null; components?: { Transform?: { x?: unknown; y?: unknown } } };
    const x = Number(t.components?.Transform?.x);
    const y = Number(t.components?.Transform?.y);
    if (typeof t.id === "string" && Number.isFinite(x) && Number.isFinite(y))
      out.set(t.id, { name: t.name ?? t.id, x, y });
  }
  return out;
}

/** The things that stand elsewhere in the kept game, the furthest apart first. */
export function ghostsOf(now: Placed, kept: Placed, most = MOST): Ghost[] {
  const out: Ghost[] = [];
  for (const [id, at] of now) {
    const was = kept.get(id);
    if (!was) continue;
    const [dx, dy] = [was.x - at.x, was.y - at.y];
    if (Math.abs(dx) > SAME || Math.abs(dy) > SAME) out.push({ id, name: at.name, dx, dy });
  }
  return out.sort((a, b) => Math.hypot(b.dx, b.dy) - Math.hypot(a.dx, a.dy)).slice(0, most);
}

type Series = { step: number; value: unknown }[];

/** The first step two runs of one value differ at, with the values there; null when they never do. */
export function firstApart(now: Series, kept: Series): { step: number; now: number; was: number } | null {
  const was = new Map(kept.map((v) => [v.step, Number(v.value)]));
  for (const v of now) {
    const a = Number(v.value);
    const b = was.get(v.step);
    if (b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (Math.abs(a - b) > SAME) return { step: v.step, now: a, was: b };
  }
  return null;
}

let asked = 0;

const QUERY = JSON.stringify({ with: ["Transform"], fields: ["Transform.x", "Transform.y"] });
const series = async (read: (m: string, p: string) => Promise<string>, entity: string, field: string, to: number) =>
  ((
    JSON.parse(await read("world.series", JSON.stringify({ entity, component: "Transform", field, from: 0, to }))) as {
      values?: Series | null;
    }
  ).values ?? []) as Series;

/** Asks both runs where they stand at `step` and where they part. */
export async function readParting(step: number): Promise<void> {
  const mine = ++asked;
  const now = (m: string, p: string) => call(commands.engineRead(m, p));
  const kept = (m: string, p: string) => call(commands.engineTrialRead(m, p));
  try {
    const [a, b] = await Promise.all([now("world.query", QUERY), kept("world.query", QUERY)]);
    const ghosts = ghostsOf(placesOf(JSON.parse(a)), placesOf(JSON.parse(b)));
    let parting: Parting | null = null;
    const far = ghosts[0];
    if (far) {
      const fields = ["x", "y"] as const;
      const apart = await Promise.all(
        fields.map(async (field) => {
          const [mineNow, mineKept] = await Promise.all([
            series(now, far.id, field, step),
            series(kept, far.id, field, step),
          ]);
          return firstApart(mineNow, mineKept);
        }),
      );
      const firsts = apart
        .map((one, i) => (one ? { ...one, field: fields[i]! } : null))
        .filter((one) => one !== null)
        .sort((p, q) => p.step - q.step);
      const first = firsts[0];
      if (first) parting = { step: first.step, thing: far.name, field: first.field, now: first.now, was: first.was };
    }
    const boxes = ghosts.length ? await boxesOf(ghosts.map((g) => g.id)) : [];
    if (mine === asked) useParting.setState({ of: step, ghosts, boxes, parting, same: ghosts.length === 0 });
  } catch {
    if (mine === asked) useParting.setState({ of: null, ghosts: [], boxes: [], parting: null, same: false });
  }
}

export function forgetParting(): void {
  asked++;
  useParting.setState({ of: null, ghosts: [], boxes: [], parting: null, same: false });
}

/** Asked again while the two are compared and the game stands still: at each step it stands at. */
export function installParting(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const { playing, seeking, step } = useStudio.getState();
      if (!useTrial.getState().comparing) return forgetParting();
      if (playing || seeking) return;
      void readParting(step);
    }, 150);
  };
  const offTrial = useTrial.subscribe((s, was) => {
    if (s.comparing !== was.comparing) (s.comparing ? soon : forgetParting)();
  });
  const offStudio = useStudio.subscribe((s, was) => {
    if (!useTrial.getState().comparing) return;
    if (s.playing && !was.playing) return forgetParting();
    if (s.step !== was.step || s.playing !== was.playing || s.seeking !== was.seeking) soon();
  });
  return () => {
    offTrial();
    offStudio();
    if (timer) clearTimeout(timer);
    forgetParting();
  };
}
