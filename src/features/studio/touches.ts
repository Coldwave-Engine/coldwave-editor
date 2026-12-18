/**
 * What a file of the game touches, read from its own text (text is truth): for a script, the
 * player's actions and the tuning numbers it reads, the parts' fields it reads and writes, the
 * sounds it plays and what it keeps between steps in `state`; for a scene, its things. Each
 * with the line it is first written at, from 1. Only what is written out is found: a name
 * built at run time is not, and nothing here says which things a script runs for (the engine
 * does not say). Nothing here knows the page or the engine.
 */

export interface Touch {
  /** What is touched, as the pane says it: "move", "tuning.speed", "Mover.vx", "jump.ogg", "coyote". */
  name: string;
  /** Where it is first written, from 1. */
  line: number;
  /** How many places write it. */
  times: number;
}

export interface ScriptTouches {
  kind: "script";
  lines: number;
  /** The player's actions it asks for (`input.get(0, "move")`). */
  actions: Touch[];
  /** The numbers of the project's `[tuning]` it reads, by their names there. */
  tuning: Touch[];
  /** The parts' fields it reads (`get(x, "Mover", "vy")`), as "Mover.vy". */
  reads: Touch[];
  /** The parts' fields it writes (`set(x, "Mover", "vx", …)`), as "Mover.vx". */
  writes: Touch[];
  /** The sounds and music it plays, by their files. */
  plays: Touch[];
  /** The keys of `state` it uses: what it keeps between steps. */
  keeps: Touch[];
}

export interface SceneTouches {
  kind: "scene";
  lines: number;
  /** Its things, in the order written. */
  things: Touch[];
}

export type Touches = ScriptTouches | SceneTouches;

/** How many lines a text has: a last line without its end counts, an end alone adds none. */
export function lineCount(text: string): number {
  if (text === "") return 0;
  const ends = text.split("\n").length;
  return text.endsWith("\n") ? ends - 1 : ends;
}

/**
 * A line of Luau without its comment, its strings kept: `--` outside a string ends the line.
 * A long comment or a long string over several lines is not followed (a name inside one is
 * read as written, which a script's own text seldom has).
 */
function code(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "-" && line[i + 1] === "-") return line.slice(0, i);
  }
  return line;
}

/** Adds a touch to a list kept in the order first written. */
function note(into: Map<string, Touch>, name: string, line: number) {
  const had = into.get(name);
  if (had) had.times++;
  else into.set(name, { name, line, times: 1 });
}

const ACTION = /\binput\s*\.\s*\w+\s*\(\s*[^,()]+,\s*["']([^"']+)["']/g;
const TUNING = /\btuning\s*\.\s*([A-Za-z_]\w*)/g;
const FIELD = /(?:^|[^\w.])(get|set)\s*\(\s*[^,()]+,\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']/g;
const PLAYS = /\b(?:sound|music)\s*\.\s*play\s*\(\s*["']([^"']+)["']/g;
const KEEPS = /(?:^|[^\w.])state\s*\.\s*([A-Za-z_]\w*)/g;

/** What a script's text touches. */
export function scriptTouches(text: string): ScriptTouches {
  const found = {
    actions: new Map<string, Touch>(),
    tuning: new Map<string, Touch>(),
    reads: new Map<string, Touch>(),
    writes: new Map<string, Touch>(),
    plays: new Map<string, Touch>(),
    keeps: new Map<string, Touch>(),
  };
  text.split("\n").forEach((whole, i) => {
    const line = code(whole);
    for (const m of line.matchAll(ACTION)) note(found.actions, m[1]!, i + 1);
    for (const m of line.matchAll(TUNING)) note(found.tuning, m[1]!, i + 1);
    for (const m of line.matchAll(FIELD)) note(m[1] === "set" ? found.writes : found.reads, `${m[2]}.${m[3]}`, i + 1);
    for (const m of line.matchAll(PLAYS)) note(found.plays, m[1]!, i + 1);
    for (const m of line.matchAll(KEEPS)) note(found.keeps, m[1]!, i + 1);
  });
  const list = (of: Map<string, Touch>) => [...of.values()];
  return {
    kind: "script",
    lines: lineCount(text),
    actions: list(found.actions),
    tuning: list(found.tuning),
    reads: list(found.reads),
    writes: list(found.writes),
    plays: list(found.plays),
    keeps: list(found.keeps),
  };
}

/** A scene's things: its tables `[name]`, not a thing's parts `[name.Part]`. */
export function sceneTouches(text: string): SceneTouches {
  const things: Touch[] = [];
  text.split("\n").forEach((line, i) => {
    const m = /^\s*\[([^\].]+)\]\s*(#.*)?$/.exec(line);
    if (m) things.push({ name: m[1]!.trim(), line: i + 1, times: 1 });
  });
  return { kind: "scene", lines: lineCount(text), things };
}

/** What the file at `path` touches; null for a file that is neither a script nor a scene's text. */
export function touchesOf(path: string, text: string): Touches | null {
  if (/\.luau$/.test(path)) return scriptTouches(text);
  if (/\.toml$/.test(path)) return sceneTouches(text);
  return null;
}

/**
 * A script's kept state in a line, as the game pane says it folded: each key and its value,
 * "coyote 6 · buffer 0 · held false"; a table by how many it holds, "slimes 2". Numbers are
 * said as the engine gave them, to at most three places.
 */
export function stateLine(state: Readonly<Record<string, unknown>>): string {
  return Object.entries(state)
    .map(([key, value]) => `${key} ${stateValue(value)}`)
    .join(" · ");
}

/** One kept value as words: a number, true or false, text in quotes, a table by its size. */
export function stateValue(value: unknown): string {
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
  if (typeof value === "boolean") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (value === null || value === undefined) return "nil";
  if (Array.isArray(value)) return `[${value.length}]`;
  return `{${Object.keys(value as object).length}}`;
}
