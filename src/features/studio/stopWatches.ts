/**
 * Watches at a stop: texts of Luau the person keeps, run by the engine where the stopped
 * script stands (`debug.evaluate`), in the function whose values are shown, at every stop
 * and as the stop moves to another function. The texts stay for the game while it is open;
 * what they gave is only of the stop it was asked at. A text that fails says the engine's
 * words in its place. Running one may change the game, as a script can.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";
import { short, usePause } from "./pause";
import { selectEntity, useStudio } from "./store";
import { whyValue } from "./why";

/** What a watch gave at this stop. */
export interface WatchAnswer {
  /** As shown: a number at six digits that count; as the engine wrote it in `full`. */
  value: string;
  full: string;
  kind: string;
  /** The thing the value is the handle of, when it is one. */
  thing: string | null;
  /** The engine's words when the text failed. */
  error: string | null;
}

interface WatchesState {
  texts: string[];
  /** By text, for the stop now; missing while it is asked. */
  answers: Record<string, WatchAnswer>;
  /** A sentence the engine had for the person at this stop. */
  note: string | null;
}

export const usePauseWatches = create<WatchesState>(() => ({ texts: [], answers: {}, note: null }));

let asked = 0;

/** Keeps a text as a watch, and asks it at the stop now. */
export async function addWatch(text: string): Promise<void> {
  const trimmed = text.trim();
  const { texts } = usePauseWatches.getState();
  if (!trimmed || texts.includes(trimmed)) return;
  usePauseWatches.setState({ texts: [...texts, trimmed] });
  await askWatches([trimmed]);
}

/** Lets a watch go. */
export function removeWatch(text: string): void {
  const { texts, answers } = usePauseWatches.getState();
  const { [text]: _, ...rest } = answers;
  usePauseWatches.setState({ texts: texts.filter((t) => t !== text), answers: rest });
}

/** A watch that reads one field of one thing: `get(hero, "Transform", "x")`. */
export function watchedField(text: string): { handle: string; component: string; field: string } | null {
  const found = /^get\(\s*([^,]+?)\s*,\s*"(\w+)"\s*,\s*"(\w+)"\s*\)$/.exec(text.trim());
  return found ? { handle: found[1]!, component: found[2]!, field: found[3]! } : null;
}

/**
 * Why a watched field is what it is: the thing its handle names is picked, and Why? asked
 * of that field, as of a value of the Inspector.
 */
export async function whyWatch(text: string): Promise<boolean> {
  const read = watchedField(text);
  const pause = usePause.getState().pause;
  if (!read || !pause) return false;
  const said = await call(commands.engineDebugEvaluate(read.handle, pause.frame));
  if (!said.entity) return false;
  selectEntity(said.entity);
  await whyValue(read.component, read.field);
  return true;
}

/** Asks the engine for each watch (all, or `only`) where the script stands, in the function shown. */
export async function askWatches(only?: string[]): Promise<void> {
  const pause = usePause.getState().pause;
  const texts = only ?? usePauseWatches.getState().texts;
  if (!pause || texts.length === 0) return;
  const mine = ++asked;
  const frame = pause.frame;
  const answers: Record<string, WatchAnswer> = {};
  let note: string | null = null;
  for (const text of texts) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- the watches are evaluated one at a time in the paused frame, in the order listed
      const said = await call(commands.engineDebugEvaluate(text, frame));
      note ??= said.note;
      const full = said.value.value;
      answers[text] = { value: short(full), full, kind: said.value.kind, thing: said.thing, error: null };
    } catch (e) {
      answers[text] = { value: "", full: "", kind: "", thing: null, error: errorText(e) };
    }
  }
  if (mine !== asked && !only) return;
  usePauseWatches.setState((s) => ({ answers: { ...(only ? s.answers : {}), ...answers }, note: note ?? s.note }));
}

/** Asks the watches at every stop and as the stop shows another function; another game lets them go. */
export function installPauseWatches(): () => void {
  const offPause = usePause.subscribe((s, prev) => {
    const now = s.pause;
    const was = prev.pause;
    if (!now) {
      if (was) usePauseWatches.setState({ answers: {}, note: null });
      return;
    }
    // Every stop is read afresh (its frames are new); a table opened keeps them.
    const moved = !was || now.frames !== was.frames || now.frame !== was.frame;
    if (moved) void askWatches();
  });
  const offGame = useStudio.subscribe((s, prev) => {
    if (s.project !== prev.project) usePauseWatches.setState({ texts: [], answers: {}, note: null });
  });
  return () => {
    offPause();
    offGame();
  };
}
