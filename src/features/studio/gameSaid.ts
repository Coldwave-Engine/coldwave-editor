/**
 * The game itself, for the Inspector with nothing picked: what the engine says of the loaded
 * game (`game.info`: its scenes and scripts, its window, its input, and every number of
 * `[tuning]` as it runs), where a script reads a tuning number
 * (`graph.uses`), and what the project file writes of the tables the engine does not answer
 * for (`[physics]`, `[clips]`, `[ui]`). Nothing here is worked out: a table the file does not
 * have is not said.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";

/** One number of `[tuning]`, as `game.info` lists it; what the project file writes is the door's to say (tuning.ts). */
export interface Tuned {
  name: string;
  /** As the game runs now. */
  value: number;
  /** What the game was loaded with. */
  default: number;
  min: number | null;
  max: number | null;
  step: number | null;
}

/** The loaded game, as `game.info` answers. */
export interface GameSaid {
  step: number;
  scenes: string[];
  scripts: string[];
  tuning: Tuned[];
  actions: string[];
  players: number;
  width: number | null;
  height: number | null;
  filter: string | null;
}

/** A place a tuning number is named: a line of a script that reads it, or the project file's own. */
export interface TuningUse {
  file: string;
  /** From 1. */
  line: number;
  /** "tuning": a script reads it there; "project": the project file declares it there. */
  how: string;
}

const list = (said: unknown): string[] =>
  Array.isArray(said) ? said.filter((s): s is string => typeof s === "string") : [];
const number = (said: unknown): number | null => (typeof said === "number" && Number.isFinite(said) ? said : null);

/** `game.info` as the card reads it; what an older engine leaves out is empty or null. */
export function gameSaid(said: unknown): GameSaid {
  const info = (typeof said === "object" && said !== null ? said : {}) as Record<string, unknown>;
  const tuning = (Array.isArray(info.tuning) ? info.tuning : []).flatMap((entry): Tuned[] => {
    const t = entry as Record<string, unknown> | null;
    const value = number(t?.value);
    if (typeof t?.name !== "string" || value === null) return [];
    return [
      {
        name: t.name,
        value,
        default: number(t.default) ?? value,
        min: number(t.min),
        max: number(t.max),
        step: number(t.step),
      },
    ];
  });
  return {
    step: number(info.step) ?? 0,
    scenes: list(info.scenes),
    scripts: list(info.scripts),
    tuning,
    actions: list(info.actions),
    players: number(info.players) ?? 1,
    width: number(info.width),
    height: number(info.height),
    filter: typeof info.filter === "string" ? info.filter : null,
  };
}

/** A number as a person reads it: a real minus, and no more places than it has. */
export function numberText(value: number): string {
  const text = String(Number(value.toFixed(6)));
  return text.replace("-", "−");
}

/** A clip of `[clips]`, as its line of the project file writes it; what the line leaves out is null. */
export interface Clip {
  name: string;
  image: string | null;
  count: number | null;
  /** Frames a second. */
  fps: number | null;
  /** False only where the line says `loop = false`: it plays once and stays on its last frame. */
  loop: boolean;
  /** From 1. */
  line: number;
}

/** What the project file writes of its tables: each one's line, and the few values the card says. */
export interface GameTables {
  /** The line each table starts at, from 1: `window`, `input`, `tuning`, `physics`, `clips`, `ui`. */
  lines: Record<string, number>;
  /** The line each number of `[tuning]` is written on, from 1. */
  tuning: Record<string, number>;
  /** Written distance fades; omitted values stay engine-owned. */
  sound: { near: string | null; far: string | null } | null;
  physics: { gravity: string | null; substeps: string | null } | null;
  /** The clips as written: each one's name, the picture it names (null: the sprite's own), and what it says of its frames. */
  clips: Clip[] | null;
  /**
   * The actions that drive the interface, by what each does (`y`, `accept`), and the focus colour
   * as written; `keys` each action by its key (`x`, `y`, `accept`, `back`), and `theme` the
   * colours of `[ui.theme]` in the order written.
   */
  ui: {
    actions: string[];
    focus: string | null;
    keys: Record<string, string>;
    theme: [string, string][];
  } | null;
  /** `[lods]` as written (r289): the sizes a model drops a level at, the band either side, the far cut. */
  lods: { sizes: string | null; band: string | null; far: string | null } | null;
  /** `[poses]` as written: each model clip's name, its length, and whether it goes round (left out: it does). */
  poses: { name: string; seconds: string | null; loop: boolean; line: number }[] | null;
}

const value = (line: string) =>
  line
    .replace(/^[^=]*=\s*/, "")
    .replace(/\s+#.*$/, "")
    .trim();
const quoted = (text: string) => /^"(.*)"$/.exec(text)?.[1] ?? null;

/** Reads the project file's tables line by line: text is truth, and a comment is none of it. */
export function tablesOf(project: string): GameTables {
  const tables: GameTables = {
    lines: {},
    tuning: {},
    physics: null,
    clips: null,
    ui: null,
    sound: null,
    lods: null,
    poses: null,
  };
  let table = "";
  const ui: Record<string, string> = {};
  let focus: string | null = null;
  const theme: [string, string][] = [];
  project.split("\n").forEach((raw, at) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const head = /^\[([\w.-]+)\]/.exec(line);
    if (head) {
      table = head[1]!;
      if (!(table in tables.lines)) tables.lines[table] = at + 1;
      if (table === "sound") tables.sound = { near: null, far: null };
      if (table === "physics") tables.physics = { gravity: null, substeps: null };
      if (table === "clips") tables.clips = [];
      if (table === "ui") tables.ui = { actions: [], focus: null, keys: {}, theme: [] };
      if (table === "lods") tables.lods = { sizes: null, band: null, far: null };
      if (table === "poses") tables.poses = [];
      return;
    }
    const key = /^([\w-]+)\s*=/.exec(line)?.[1];
    if (!key) return;
    const said = value(line);
    if (table === "sound" && tables.sound && (key === "near" || key === "far")) tables.sound[key] = said;
    if (table === "tuning") tables.tuning[key] = at + 1;
    if (table === "physics" && tables.physics) {
      if (key === "gravity") tables.physics.gravity = said.replace(/^\[\s*|\s*\]$/g, "").replace(/-/g, "−");
      if (key === "substeps") tables.physics.substeps = said;
    }
    if (table === "lods" && tables.lods && (key === "sizes" || key === "band" || key === "far"))
      tables.lods[key] = said;
    if (table === "poses" && tables.poses)
      tables.poses.push({
        name: key,
        seconds: /\bseconds\s*=\s*([\d.]+)/.exec(said)?.[1] ?? null,
        loop: !/\bloop\s*=\s*false\b/.test(said),
        line: at + 1,
      });
    if (table === "clips" && tables.clips) {
      const whole = (name: string) => {
        const found = new RegExp(`\\b${name}\\s*=\\s*(\\d+)`).exec(said)?.[1];
        return found === undefined ? null : Number(found);
      };
      tables.clips.push({
        name: key,
        image: /\bimage\s*=\s*"([^"]*)"/.exec(said)?.[1] ?? null,
        count: whole("count"),
        fps: whole("fps"),
        loop: !/\bloop\s*=\s*false\b/.test(said),
        line: at + 1,
      });
    }
    if (table === "ui") {
      const action = quoted(said);
      if (action !== null) ui[key] = action;
    }
    if (table === "ui.theme") {
      if (key === "focus") focus = said;
      theme.push([key, said]);
    }
  });
  if (tables.ui) {
    // The axes first, then what uses the node with the focus, as the frame names them.
    tables.ui.actions = ["x", "y", "accept"].flatMap((key) => (ui[key] ? [ui[key]!] : []));
    tables.ui.focus = focus;
    tables.ui.keys = ui;
    tables.ui.theme = theme;
  }
  return tables;
}

interface GameState {
  said: GameSaid | null;
  /** The engine's refusal of the last read, in its words. */
  problem: string | null;
  tables: GameTables | null;
  /** The number "Why?" was asked of, with where it is named once the engine has answered. */
  why: { name: string; uses: TuningUse[] | null; problem: string | null } | null;
  /** The sections open in the card; Tuning is at rest. */
  open: Record<string, boolean>;
}

export const useGame = create<GameState>(() => ({
  said: null,
  problem: null,
  tables: null,
  why: null,
  open: { tuning: true },
}));

/** Asks the engine for the game as it is now. */
export async function readGame(): Promise<void> {
  try {
    const said = gameSaid(JSON.parse(await call(commands.engineRead("game.info", "{}"))));
    useGame.setState({ said, problem: null });
  } catch (e) {
    useGame.setState({ problem: errorText(e) });
  }
}

/** Reads the project file's tables from its text as it is on disk. */
export async function readTables(project: string): Promise<void> {
  const text = await call(commands.fsReadText(project)).catch(() => null);
  useGame.setState({ tables: text === null ? null : tablesOf(text) });
}

/** Each question has a number: an answer to an older one is let go. */
let asked = 0;

/** Why a number of `[tuning]` is what it is: asks the engine for every place it is named. */
export async function whyTuning(name: string): Promise<void> {
  const mine = ++asked;
  useGame.setState({ why: { name, uses: null, problem: null } });
  try {
    const said = JSON.parse(
      await call(commands.engineRead("graph.uses", JSON.stringify({ kind: "tuning", name }))),
    ) as { uses?: TuningUse[] };
    if (mine === asked) useGame.setState({ why: { name, uses: said.uses ?? [], problem: null } });
  } catch (e) {
    if (mine === asked) useGame.setState({ why: { name, uses: [], problem: errorText(e) } });
  }
}

export function closeWhyTuning(): void {
  asked += 1;
  useGame.setState({ why: null });
}

/** Opens a section of the card, or folds it. */
export function showSection(name: string, open: boolean): void {
  useGame.setState((s) => ({ open: { ...s.open, [name]: open } }));
}
