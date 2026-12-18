/**
 * "Why?": the picked thing's card answers why a value is what it is, who made the thing,
 * or what is drawn at a pixel. The engine keeps who writes what only while asked to; the
 * first question turns that on and plays the game again to where it stands, so the answer
 * covers the whole game. The answer is for the step the game is at: after going back to a
 * write it is asked again.
 */
import { create } from "zustand";
import {
  call,
  commands,
  type EngineBlame,
  type EngineBlameEntity,
  type EngineBlameValue,
  type EngineHit,
  type EngineWriter,
} from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { errorText } from "./model";
import { replayHere } from "./scrub";
import { selectEntity, useStudio } from "./store";
import { forgetUnwritten, useTweaks, writeTweaks } from "./tweaks";
import { placer, standing } from "./whyModel";

export type Ask =
  | { kind: "value"; entity: string; component: string; field: string }
  | { kind: "thing"; entity: string }
  /** A pixel of the frame, x from the left and y from the top; `entity` once it is known what is in front. */
  | { kind: "pixel"; entity: string | null; x: number; y: number };

interface WhyState {
  ask: Ask | null;
  /** The game is played again so that every write is known; else the engine is being asked. */
  busy: "replaying" | "asking" | null;
  /** The replay has taken long enough to be said: a short one passes in silence. */
  slow: boolean;
  /**
   * The game was not played again, though only what came after is known: it holds values
   * set by hand that are in no file, and a replay would undo them. Asking changes nothing.
   */
  held: boolean;
  value: EngineBlameValue | null;
  /** The value the answer is about: the one asked for, or of a drawn thing's place the one written last. */
  field: { component: string; field: string } | null;
  made: EngineWriter | null;
  /** For a pixel: what is in front there, and how many things lie behind it. */
  hit: EngineHit | null;
  behind: number;
  /** The step the answer is for. */
  step: number;
  /** The first step whose writes are known, when that is not the game's start. */
  since: number | null;
  whole: boolean;
  problem: string | null;
}

const idle: WhyState = {
  ask: null,
  busy: null,
  slow: false,
  held: false,
  value: null,
  field: null,
  made: null,
  hit: null,
  behind: 0,
  step: 0,
  since: null,
  whole: true,
  problem: null,
};

export const useWhy = create<WhyState>(() => idle);
const set = useWhy.setState;

/** Each question has a number: an answer to an older one is let go. */
let asked = 0;

// Deep enough to reach the write under a few values set by hand and taken back.
const HISTORY = 8;
/** A replay shorter than this is not announced: the answer is simply there. */
const SAID_AFTER_MS = 300;

/**
 * Has the engine keep who writes what. A game it knows only from some step on is played again
 * to here, but only when the answer asked for lies before that (`unknown`): a write it saw
 * (the person's own, kept from before their first write) is never traded for the replay's,
 * which reads a value set by hand from its scene file as if the file had always said it.
 */
async function known(sure: boolean): Promise<{ kept: EngineBlame; held: boolean; replays: boolean }> {
  // A value set by hand a moment ago goes to its scene file first: a replay reads it there.
  await writeTweaks();
  const kept = await call(commands.engineBlame(true));
  const { step, playing } = useStudio.getState();
  // What was set by hand on a thing no file has (a script made it) lives in the game alone.
  const held = !kept.whole && step > 0 && !playing && !sure && useTweaks.getState().unwritten.length > 0;
  return { kept, held, replays: !kept.whole && step > 0 && !playing && !held };
}

/** Plays the game again to here so that everything is known; the engine's blame as it then is. */
async function replayToKnow(mine: number): Promise<EngineBlame> {
  if (mine === asked) set({ busy: "replaying" });
  const said = setTimeout(() => {
    if (mine === asked && useWhy.getState().busy === "replaying") set({ slow: true });
  }, SAID_AFTER_MS);
  try {
    await replayHere();
  } finally {
    clearTimeout(said);
  }
  const kept = await call(commands.engineBlame(true));
  if (mine === asked) set({ busy: "asking", slow: false });
  return kept;
}

/** Whether an answer reaches back before what the engine has seen. */
const unseen = (value: EngineBlameValue | null, made: EngineBlameEntity) =>
  value ? value.writer.kind === "unknown" : !made.made || made.made.kind === "unknown";

async function answer(ask: Ask, sure = false): Promise<void> {
  const mine = ++asked;
  set({ ask, busy: "asking", problem: null });
  try {
    const { kept: first, held, replays } = await known(sure);
    let kept = first;
    let entity = ask.entity;
    let hit: EngineHit | null = null;
    let behind = 0;
    if (ask.kind === "pixel") {
      const drawn = await call(commands.engineBlamePixel(ask.x, ask.y));
      hit = drawn.hits[0] ?? null;
      behind = Math.max(0, drawn.hits.length - 1);
      entity = hit?.entity ?? null;
      if (mine !== asked) return;
      if (!hit || !entity) {
        set({ ...idle, problem: tx("Nothing is drawn there") });
        return;
      }
      // The answer stands in the card of what is in front there.
      if (useStudio.getState().selection !== entity) selectEntity(entity);
      set({ ask: { ...ask, entity } });
    }
    if (!entity) return;
    const placed = hit && placer(hit);
    const field =
      ask.kind === "value"
        ? { component: ask.component, field: ask.field }
        : placed && { component: placed.component, field: placed.field };
    const read = (): Promise<[EngineBlameValue | null, EngineBlameEntity]> =>
      Promise.all([
        field ? call(commands.engineBlameValue(entity, field.component, field.field, HISTORY)) : null,
        call(commands.engineBlameEntity(entity)),
      ]);
    let [value, made] = await read();
    if (replays && unseen(value, made)) {
      kept = await replayToKnow(mine);
      [value, made] = await read();
    }
    // What a hand set and took back is not who wrote the value that stands.
    if (value) value = standing(value);
    if (mine !== asked) return;
    const { whole } = kept;
    const since = whole ? null : kept.since;
    set({ busy: null, value, field: field || null, made: made.made, hit, behind, step: made.step, since, whole, held });
  } catch (error) {
    if (mine === asked)
      set({ busy: null, slow: false, value: null, field: null, made: null, hit: null, problem: errorText(error) });
  }
}

/** Why a value of the picked thing is what it is. */
export function whyValue(component: string, field: string): Promise<void> {
  const entity = useStudio.getState().selection;
  return entity ? answer({ kind: "value", entity, component, field }) : Promise.resolve();
}

/** Who made the picked thing. */
export function whyThing(): Promise<void> {
  const entity = useStudio.getState().selection;
  return entity ? answer({ kind: "thing", entity }) : Promise.resolve();
}

/** What is drawn at a point of the frame (frame units, y up, as `studio.pickAt` takes them). */
export function whyPixel(x: number, y: number): Promise<void> {
  const picture = useStudio.getState().picture;
  if (!picture) return Promise.resolve();
  const px = Math.max(0, Math.min(picture.width - 1, Math.round(x)));
  const py = Math.max(0, Math.min(picture.height - 1, Math.round(picture.height - y)));
  return answer({ kind: "pixel", entity: null, x: px, y: py });
}

/** Plays the game again so that everything is known, though it undoes what was set by hand in the game alone. */
export function whyReplay(): Promise<void> {
  const { ask } = useWhy.getState();
  if (!ask) return Promise.resolve();
  forgetUnwritten();
  return answer(ask, true);
}

export function closeWhy() {
  asked += 1;
  set(idle);
}

/**
 * The answer follows the game: asked again when the game stands changed (a seek back to
 * the write, a script saved and the run replayed), gone when another thing is picked or
 * the game ends.
 */
export function installWhy(): () => void {
  return useStudio.subscribe((s, was) => {
    const { ask, busy } = useWhy.getState();
    if (!ask) return;
    if (s.phase !== "ready" || (ask.entity !== null && s.selection !== ask.entity)) return closeWhy();
    if (busy || s.playing || s.seeking) return;
    // The picked thing's values are read again whenever the game changed under them: a step,
    // a seek, a script saved and the run played again to the same step.
    const stood = (was.playing && !s.playing) || (was.seeking && !s.seeking);
    if (stood || s.step !== was.step || s.values !== was.values) void answer(ask);
  });
}

/** Test helper. */
export function resetWhy() {
  asked = 0;
  set(idle);
}
