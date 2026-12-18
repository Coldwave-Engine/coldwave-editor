/**
 * The numbers the game is tuned by, as the engine's door answers them (`readTuning` of the
 * door): what a script reads now, what the project file writes, each one's range, and the step
 * it was last set at. One store for every screen that shows them. A number is set while the
 * game runs through the door (no file is written), and "Write it" writes the ones the file
 * does not have yet as one step of the undo stack.
 */
import { create } from "zustand";
import { keepsSame } from "./settled";
import { onIdeEvent, type EngineTuning } from "@/platform/ipc";
import { readTuning, setTuning, writeTuning } from "./door";
import { errorText } from "./model";
import { useStudio } from "./store";
import { pathBefore, pathNow } from "./pathAhead";

export interface Tuned {
  name: string;
  /** What a script reads now. */
  value: number;
  /** What the game was loaded with. */
  default: number;
  min: number | null;
  max: number | null;
  /** How far apart the values worth trying are, when the project file says. */
  step: number | null;
  /** What the project file writes now; null: it does not write this number. */
  file: number | null;
  /** The line of the project file that writes it, from 1. */
  line: number | null;
  /** The step it was last set at while the game ran; null: it is as the game was loaded. */
  setAt: number | null;
}

interface TuningState {
  of: string | null;
  /** Null: not read yet, or an engine that does not say. */
  values: Tuned[] | null;
  /** The engine's refusal of the last number set or written, in its words; `name` null: of "Write it". */
  refused: { name: string | null; text: string } | null;
  /** The numbers this hand set since the game was opened: "you", in "Why?". */
  mine: readonly string[];
  /** The numbers the last "Write it" wrote, until one is set again. */
  wrote: { file: string; names: string[] } | null;
  writing: boolean;
}

const empty: TuningState = { of: null, values: null, refused: null, mine: [], wrote: null, writing: false };

export const useTuning = create<TuningState>()(keepsSame(() => empty));

/**
 * The door's answer as the screens read it: a number with no value is left out, and the
 * numbers stand in the order the project file writes them (the engine lists them by name);
 * one the file does not write comes after, by name.
 */
export function tunedOf(list: readonly EngineTuning[]): Tuned[] {
  const out = list.flatMap((one): Tuned[] =>
    one.value === null ? [] : [{ ...one, value: one.value, default: one.default ?? one.value }],
  );
  return out.sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity) || a.name.localeCompare(b.name));
}

/** Whether a number runs at another value than the project file writes. */
export function isAhead(tuned: Pick<Tuned, "value" | "file">): boolean {
  return tuned.file !== tuned.value;
}

/** The numbers "Write it" would write: each that runs at another value than the file has. */
export function ahead(values: readonly Tuned[]): Tuned[] {
  return values.filter(isAhead);
}

/** How far one notch of a drag or an arrow key moves a number: the project file's step, else 1, or a hundredth for a number with places. */
export function notch(tuned: Pick<Tuned, "value" | "default" | "step" | "file">): number {
  if (tuned.step && tuned.step > 0) return tuned.step;
  const whole = [tuned.value, tuned.default, tuned.file].every((n) => n === null || Number.isInteger(n));
  return whole ? 1 : 0.01;
}

/** A number `notches` away from `from`, kept inside the range the project file gives it. */
export function moved(
  tuned: Pick<Tuned, "value" | "default" | "step" | "file" | "min" | "max">,
  from: number,
  notches: number,
): number {
  let to = from + notches * notch(tuned);
  if (tuned.min !== null) to = Math.max(tuned.min, to);
  if (tuned.max !== null) to = Math.min(tuned.max, to);
  return Number(to.toFixed(6));
}

/** A number's range as the project file gives it, for a person to read; null: it gives none. */
export function rangeText(tuned: Pick<Tuned, "min" | "max">, text: (n: number) => string): string | null {
  if (tuned.min !== null && tuned.max !== null) return `${text(tuned.min)} – ${text(tuned.max)}`;
  if (tuned.min !== null) return `≥ ${text(tuned.min)}`;
  if (tuned.max !== null) return `≤ ${text(tuned.max)}`;
  return null;
}

let asked = 0;

/** Reads the numbers again through the door. */
export async function refreshTuning(): Promise<void> {
  const { project, phase } = useStudio.getState();
  const mine = ++asked;
  if (!project || phase !== "ready") return useTuning.setState(empty);
  let values: Tuned[] | null = null;
  try {
    values = tunedOf(await readTuning());
  } catch {
    values = null;
  }
  if (mine !== asked || useStudio.getState().project !== project) return;
  useTuning.setState((s) => (s.of === project ? { values } : { ...empty, of: project, values }));
}

/** Whether the numbers as `game.info` just listed them are the ones held: when not, they are read again. */
export function sameValues(now: readonly { name: string; value: number }[]): boolean {
  const held = useTuning.getState().values;
  if (!held || held.length !== now.length) return false;
  return now.every((one) => held.find((t) => t.name === one.name)?.value === one.value);
}

const patch = (name: string, with_: Partial<Tuned>) =>
  useTuning.setState((s) => ({ values: s.values?.map((t) => (t.name === name ? { ...t, ...with_ } : t)) ?? null }));

/** The value each number is to be set to next, while an earlier one is on its way: the latest wins. */
const waiting = new Map<string, number>();
const sending = new Map<string, Promise<void>>();

/**
 * Sets a number in the running game, at once. Shown as asked while the engine answers; its
 * answer is what stands. A refusal (out of its range, no such number) is kept in the
 * engine's words and the number is read again as it is.
 */
export function setNumber(name: string, value: number): Promise<void> {
  if (!Number.isFinite(value)) return Promise.resolve();
  const was = sending.has(name) ? null : (useTuning.getState().values?.find((t) => t.name === name)?.value ?? null);
  waiting.set(name, value);
  patch(name, { value });
  useTuning.setState((s) => ({ refused: s.refused?.name === name || s.refused?.name === null ? null : s.refused }));
  const going = sending.get(name);
  if (going) return going;
  // The hero's path at the value as it runs, asked before the first new value is sent, so the
  // engine reads it first (pathAhead.ts).
  if (was !== null) void pathBefore(name, was);
  const send = (async () => {
    while (waiting.has(name)) {
      const next = waiting.get(name)!;
      waiting.delete(name);
      try {
        // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
        const said = await setTuning(name, next);
        if (!waiting.has(name)) patch(name, { value: said.value ?? next, setAt: said.step });
        useTuning.setState((s) => ({ mine: s.mine.includes(name) ? s.mine : [...s.mine, name], wrote: null }));
        void pathNow();
      } catch (e) {
        waiting.delete(name);
        useTuning.setState({ refused: { name, text: errorText(e) } });
        // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
        await refreshTuning();
      }
    }
    sending.delete(name);
  })();
  sending.set(name, send);
  return send;
}

/**
 * "Write it": the numbers that run at another value than the project file has, written there
 * as one step of the undo stack. Answers what was written; null when it was refused.
 */
export async function writeNumbers(): Promise<{ file: string; names: string[] } | null> {
  if (useTuning.getState().writing) return null;
  useTuning.setState({ writing: true, refused: null });
  try {
    await Promise.all(sending.values());
    const said = await writeTuning();
    const wrote = { file: said.file, names: said.wrote.map((one) => one.name) };
    for (const one of said.wrote) patch(one.name, { file: one.now, line: one.line });
    useTuning.setState({ wrote, writing: false });
    void refreshTuning();
    return wrote;
  } catch (e) {
    useTuning.setState({ refused: { name: null, text: errorText(e) }, writing: false });
    return null;
  }
}

export function installTuning(): () => void {
  const offGame = useStudio.subscribe((s, was) => {
    if (s.phase !== was.phase || s.project !== was.project || s.reloads !== was.reloads) void refreshTuning();
  });
  const offFiles = onIdeEvent("fsChanged", () => void refreshTuning());
  void refreshTuning();
  return () => {
    offGame();
    offFiles();
    asked++;
  };
}
