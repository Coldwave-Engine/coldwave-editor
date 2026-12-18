/**
 * A script stopped at a line: a breakpoint, a step, or an error it raised. What the
 * engine says of it (where, the functions it is in, their values) as one thing to show.
 * A stop is part way through a step of the game: the game goes on from Continue.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import type { EngineDebugScope, EngineDebugState, EngineDebugValue } from "@/bindings";

/** One value as the engine writes it; a table has a `ref` to open it by. */
export interface PauseValue {
  name: string;
  /** As shown: a number at six digits that count. */
  value: string;
  /** As the engine wrote it. */
  full: string;
  ref: number | null;
  /** The entries of a table that was opened; null while it is shut. */
  entries: PauseValue[] | null;
  /** It was something else at the stop before this one, in the same function. */
  changed: boolean;
}

export interface PauseFrame {
  /** The function's name; empty for the script's own top level. */
  name: string;
  /** The file as an absolute path, and as the project names it. */
  file: string;
  script: string;
  /** 1-based, as the engine counts. */
  line: number;
  /** 1-based, when the engine says the column (none does yet). */
  column?: number | null;
}

/** The stop's place in the dock line, as the frame writes it: "18:9" with a column; none
 *  without one, where the line is said in words ("line 18"). */
export function stopPlace(frame: Pick<PauseFrame, "line" | "column">): string | null {
  return frame.column == null ? null : `${frame.line}:${frame.column}`;
}

export interface Pause {
  reason: "breakpoint" | "step" | "pause" | "error";
  /** What the script raised, when it stopped on an error, and the engine's code for it. */
  error: string | null;
  code: string | null;
  /** The innermost function first. */
  frames: PauseFrame[];
  /** The frame whose values are shown. */
  frame: number;
  values: PauseValue[];
  /** Saved scripts whose new code waits for the stopped step to end. */
  waiting: string[];
  /** The step of the game the script is stopped inside, as the engine counts it. */
  step: number;
  /** The thing the script was last running for in this step, as the engine names it. */
  entity: string | null;
}

/** The stop, and whether the Display, which shows it, is in view: out of view, Code shows it. */
export const usePause = create<{ pause: Pause | null; display: boolean; attached: boolean }>(() => ({
  pause: null,
  display: false,
  attached: false,
}));

/** The corner of the picture, or of the code, the card stands in. */
export type Corner = "top-start" | "top-end" | "bottom-start" | "bottom-end";
const CORNERS: readonly Corner[] = ["top-start", "top-end", "bottom-start", "bottom-end"];
const CORNER_KEY = "coldwave.studio.stopCorner.";

/** Where the card was last left over the game or over the code; a convenience of this browser. */
export function readCorner(where: "game" | "code"): Corner {
  try {
    const kept = localStorage.getItem(CORNER_KEY + where);
    const corner = CORNERS.find((c) => c === kept);
    if (corner) return corner;
  } catch {
    /* no storage: the usual corner */
  }
  // Code starts at the near side, so its far corner is the empty one.
  return where === "code" ? "top-end" : "top-start";
}

export function writeCorner(where: "game" | "code", corner: Corner) {
  try {
    localStorage.setItem(CORNER_KEY + where, corner);
  } catch {
    /* it stays for this stop only */
  }
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The corner of `around` nearest the middle of `card`. */
export function cornerAt(around: Box, card: Box): Corner {
  const x = card.left + card.width / 2 - around.left;
  const y = card.top + card.height / 2 - around.top;
  return `${y < around.height / 2 ? "top" : "bottom"}-${x < around.width / 2 ? "start" : "end"}`;
}

/** Marks the values that are not what they were in `before`, the same function's at the stop before. */
export function marked(values: PauseValue[], before: readonly PauseValue[]): PauseValue[] {
  const was = new Map(before.map((v) => [v.name, v.full]));
  return values.map((v) => ({ ...v, changed: was.has(v.name) && was.get(v.name) !== v.full }));
}

/** `main.luau:42`, the way a stop is named everywhere. */
export function place(frame: PauseFrame): string {
  return `${frame.script}:${frame.line}`;
}

/** A number at no more than four places after the point, and six digits that count: the rest is noise at a glance. */
export function short(number: string): string {
  const n = Number(number);
  return Number.isFinite(n) && number.trim() !== "" ? String(Number(Number(n.toPrecision(6)).toFixed(4))) : number;
}

const value = (of: EngineDebugValue): PauseValue => ({
  name: of.name,
  // A thing is said by its name, as the list says it; a number that is a thing's handle is that thing.
  value: of.entity
    ? (of.entityName ?? of.entity)
    : of.kind === "string"
      ? JSON.stringify(of.value)
      : of.kind === "number"
        ? short(of.value)
        : of.value,
  full: of.kind === "string" ? JSON.stringify(of.value) : of.value,
  ref: of.reference,
  entries: null,
  changed: false,
});

/**
 * What a function can see, as rows: its own values first, then those of the script around
 * it. The functions around it are left out: their names say nothing a stop is read for.
 */
export function rows(scope: EngineDebugScope): PauseValue[] {
  return [...scope.locals, ...scope.upvalues.filter((v) => v.kind !== "function")].map(value);
}

const REASONS = ["breakpoint", "step", "pause", "error"] as const;

/** Bumped by every read: a reply to an earlier one is dropped. */
let asked = 0;
/** The game was playing when it stopped, so Continue plays on. */
let playing = false;

/** Says that the stop about to be read came while the game was playing. */
export function stoppedWhilePlaying() {
  playing = true;
}

/** Whether Continue should play on; asked once. */
export function playsOn(): boolean {
  const was = playing;
  playing = false;
  return was;
}

async function show(state: EngineDebugState): Promise<Pause | null> {
  const mine = ++asked;
  if (!state.paused) {
    usePause.setState({ pause: null, attached: state.attached });
    return null;
  }
  const frames = (await call(commands.engineDebugStack())).map((f): PauseFrame => ({
    name: f.function,
    file: f.file,
    script: f.name,
    line: f.line,
  }));
  const scope = await call(commands.engineDebugScope(0));
  if (mine !== asked) return usePause.getState().pause;
  const reason = REASONS.find((r) => r === state.reason) ?? "pause";
  // The title names the place already.
  const error = state.error?.replace(/^(E\d+) \S+ line \d+: /, "$1: ") ?? null;
  // What changed is said against the stop before, while the script is in the same function.
  const before = usePause.getState().pause;
  const same = before && before.frame === 0 && before.frames[0]?.name === frames[0]?.name;
  const values = same && before.frames[0]?.file === frames[0]?.file ? marked(rows(scope), before.values) : rows(scope);
  const code = state.error?.match(/^E\d+/)?.[0] ?? null;
  const pause: Pause = {
    reason,
    error,
    code,
    frames,
    frame: 0,
    values,
    waiting: state.waiting,
    step: state.step,
    entity: state.entity,
  };
  usePause.setState({ pause, attached: state.attached });
  return pause;
}

/** Reads whether a script is stopped and shows it, or shows that none is. */
export async function readPause(): Promise<Pause | null> {
  try {
    return await show(await call(commands.engineDebugState()));
  } catch {
    // An engine with no debugger, or a game that is gone: nothing is stopped.
    asked++;
    usePause.setState({ pause: null, attached: false });
    return null;
  }
}

/** Nothing is stopped any more (the game was started or loaded again). */
export function forgetPause() {
  asked++;
  playing = false;
  usePause.setState({ pause: null });
}

export type Going = "continue" | "over" | "into" | "out";

/**
 * Lets the stopped script go: to its next line, or on until the step is over. Gives the
 * stop it reached, or null when the step finished. A step that ends in the script's error
 * throws it, as the step itself would have.
 */
export async function go(how: Going): Promise<Pause | null> {
  try {
    const state = await call(how === "continue" ? commands.engineDebugContinue() : commands.engineDebugStep(how));
    return await show(state);
  } catch (e) {
    await readPause();
    throw e;
  }
}

/** Shows the values of another of the functions the script is in. */
export async function showFrame(frame: number): Promise<void> {
  const mine = asked;
  const scope = await call(commands.engineDebugScope(frame));
  const pause = usePause.getState().pause;
  if (mine !== asked || !pause) return;
  usePause.setState({ pause: { ...pause, frame, values: rows(scope) } });
}

function withEntries(values: PauseValue[], ref: number, entries: PauseValue[] | null): PauseValue[] {
  return values.map((v) =>
    v.ref === ref ? { ...v, entries } : v.entries ? { ...v, entries: withEntries(v.entries, ref, entries) } : v,
  );
}

function find(values: PauseValue[], ref: number): PauseValue | null {
  for (const v of values) {
    if (v.ref === ref) return v;
    const inside = v.entries && find(v.entries, ref);
    if (inside) return inside;
  }
  return null;
}

/** Opens a table among the values, or shuts one that is open. */
export async function toggleValue(ref: number): Promise<void> {
  const mine = asked;
  const before = usePause.getState().pause;
  const open = before && find(before.values, ref);
  if (!open) return;
  const entries = open.entries ? null : (await call(commands.engineDebugExpand(ref))).map(value);
  const pause = usePause.getState().pause;
  if (mine !== asked || !pause) return;
  usePause.setState({ pause: { ...pause, values: withEntries(pause.values, ref, entries) } });
}

/** What a script raised, without the engine's code before it (`E0302: attempt…` says `attempt…`). */
export function errorWords(error: string): string {
  return error.replace(/^E\d+:?\s*/, "");
}

/** What the status says while a script is held where it raised an error: `E0302 main.luau:544`. */
export function errorStatus(pause: Pause | null): string | null {
  const top = pause?.frames[0];
  if (!pause || pause.reason !== "error" || !top) return null;
  return [pause.code, place(top)].filter(Boolean).join(" ");
}

/** The stop as words for an agent: where, why, in which functions and with what values. */
export function pauseTask(pause: Pause): string {
  const top = pause.frames[0];
  const flat = (values: PauseValue[], depth: number): string[] =>
    values.flatMap((v) => [`${"  ".repeat(depth + 1)}${v.name} = ${v.full}`, ...flat(v.entries ?? [], depth + 1)]);
  const shown = pause.frames[pause.frame];
  return [
    pause.reason === "error"
      ? "A script of the game stopped on an error."
      : "A script of the game is stopped at a line.",
    top ? `Where: ${top.script}, line ${top.line}` : null,
    pause.error ? `Engine message: ${pause.error}` : null,
    `Functions, the innermost first:\n${pause.frames.map((f) => `  ${f.name || f.script} (${place(f)})`).join("\n")}`,
    pause.values.length
      ? `Values in ${shown?.name || shown?.script || "it"}:\n${flat(pause.values, 0).join("\n")}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
}
