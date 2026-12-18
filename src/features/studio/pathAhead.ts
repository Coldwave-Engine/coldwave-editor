/**
 * Tuning's path ahead (rest frame 4): while a [tuning] number is scrubbed, where the hero will be
 * over the next two seconds, at the new value and at the old one. Both are the engine's own: the
 * stretch from the game's step on is played again aside (`world.series`, which loads the game as
 * game.seek does, with the number as it is set now) and the hero's x and y read at every step.
 * The old path is read once, before the first new value is set; the new one after each value
 * the engine took, the newest last. The game itself is not moved.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { cameraView } from "./model";
import { useStudio } from "./store";
import type { View } from "./tiles";

/** Two seconds at the engine's sixty steps a second. */
export const AHEAD_STEPS = 120;

/** A point of the world, in its units, y up. */
export interface Point {
  x: number;
  y: number;
}

export const usePathAhead = create<{
  /** The number being scrubbed, and the thing whose path is drawn. */
  name: string | null;
  hero: string | null;
  /** The step the paths start at. */
  from: number;
  /** The value the old path is at. */
  was: number | null;
  /** The camera as it stands at that step, to draw world points on the picture by. */
  view: View | null;
  old: Point[] | null;
  now: Point[] | null;
  /** Why no path is drawn, when none can be: no hero to follow, the game plays, or it was not read. */
  none: "no hero" | "playing" | "unread" | null;
}>(() => ({ name: null, hero: null, from: 0, was: null, view: null, old: null, now: null, none: null }));

/** The thing picked before the game's card was shown: the hero the person was looking at. */
let lastPicked: string | null = null;
useStudio.subscribe((s, was) => {
  if (s.selection && s.selection !== was.selection) lastPicked = s.selection;
  // The game moved, or another game: the paths were of a moment that has gone.
  if (s.step !== was.step || s.project !== was.project) {
    if (usePathAhead.getState().name) usePathAhead.setState({ name: null, old: null, now: null, none: null });
  }
});

/**
 * Whose path is drawn: the picked thing, else the one picked last, else a thing named as a
 * hero is ("hero", "player"). By its name, which world.series follows step to step.
 */
export function heroOf(): string | null {
  const { selection, entities } = useStudio.getState();
  const named = (id: string | null) => (id ? (entities.find((e) => e.id === id)?.name ?? null) : null);
  return (
    named(selection) ?? named(lastPicked) ?? entities.find((e) => /^(hero|player)$/i.test(e.name ?? ""))?.name ?? null
  );
}

/** Pairs the x and y the engine read at each step into points; a step with either missing is left out. */
export function pointsOf(
  xs: readonly { step: number; value: unknown }[],
  ys: readonly { step: number; value: unknown }[],
) {
  const at = new Map(ys.map((v) => [v.step, v.value]));
  const out: Point[] = [];
  for (const { step, value } of xs) {
    const y = at.get(step);
    if (typeof value === "number" && typeof y === "number") out.push({ x: value, y });
  }
  return out;
}

/** The camera as it stands: the thing with a Camera part (one named "camera" asked first). */
async function cameraNow(): Promise<View | null> {
  const { entities } = useStudio.getState();
  const order = [...entities.filter((e) => e.name === "camera"), ...entities.filter((e) => e.name !== "camera")];
  for (const one of order.slice(0, 64)) {
    // oxlint-disable-next-line no-await-in-loop -- asks the engine for one thing at a time and stops at the first camera
    const values = await call(commands.engineEntity(one.id)).catch(() => null);
    const view = values ? cameraView(values) : null;
    if (view) return view;
  }
  return null;
}

/** The hero's path from the game's step, as the engine plays it aside. */
async function readPath(hero: string, from: number): Promise<Point[]> {
  const series = (field: string) =>
    call(
      commands.engineRead(
        "world.series",
        JSON.stringify({ entity: hero, component: "Transform", field, from, to: from + AHEAD_STEPS }),
      ),
    ).then((said) => (JSON.parse(said) as { values: { step: number; value: unknown }[] }).values ?? []);
  const [xs, ys] = await Promise.all([series("x"), series("y")]);
  return pointsOf(xs, ys);
}

/**
 * Before the first value of a scrub of `name` is set: the hero's path at the value as it runs
 * now, the old one. Nothing is read again for the same number at the same step.
 */
export async function pathBefore(name: string, was: number | null): Promise<void> {
  const { step, playing } = useStudio.getState();
  const state = usePathAhead.getState();
  if (state.name === name && state.from === step) return;
  // A path ahead is of a moment: while the game plays there is none to stand on.
  if (playing) {
    usePathAhead.setState({ name, hero: null, from: step, old: null, now: null, none: "playing" });
    return;
  }
  const hero = heroOf();
  if (!hero) {
    usePathAhead.setState({ name, hero: null, from: step, old: null, now: null, none: "no hero" });
    return;
  }
  usePathAhead.setState({ name, hero, from: step, was, view: null, old: null, now: null, none: null });
  try {
    const [old, view] = await Promise.all([readPath(hero, step), cameraNow()]);
    if (usePathAhead.getState().name === name) usePathAhead.setState({ old, view });
  } catch {
    usePathAhead.setState({ none: "unread" });
  }
}

let reading = false;
let again = false;

/** After the engine took a new value: the hero's path at it, the newest value last. */
export async function pathNow(): Promise<void> {
  if (reading) {
    again = true;
    return;
  }
  reading = true;
  try {
    do {
      again = false;
      const { hero, from, name } = usePathAhead.getState();
      if (!hero || !name) break;
      // oxlint-disable-next-line no-await-in-loop -- reads again while a newer ask came in during the read, one read at a time
      const now = await readPath(hero, from).catch(() => null);
      if (usePathAhead.getState().name === name && now) usePathAhead.setState({ now });
    } while (again);
  } finally {
    reading = false;
  }
}
