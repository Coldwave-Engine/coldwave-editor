/**
 * What the game's window knew of a game's agents when it last kept the game's moment, kept small
 * in this browser profile beside its picture (gamePictures.ts), so the start screen can say it
 * as the game was left: the change on trial (whose, which files, by how many lines) and the
 * things the agents' hands were on, where each was drawn in the picture. The game's window
 * writes them; the start screen reads them. Nothing here is guessed: what the window did not
 * know is not kept.
 */
const PREFIX = "coldwave.notes:";
const INDEX = "coldwave.notes";
/** Games remembered, as many as their pictures; the one written longest ago goes first. */
const KEPT = 12;

/** One file of the change on trial: its path in the game's folder, and by how many lines it differs. */
export interface KeptTrialFile {
  path: string;
  added: number | null;
  removed: number | null;
}

/** A thing an agent's hand was on: whose, which, and where it was drawn (percent of the picture). */
export interface KeptHold {
  who: string;
  /** The thing's name in its scene. */
  thing: string;
  /** "now": the agent was working on it; "changed": what it last changed. */
  mark: "now" | "changed";
  /** The agent's colour in the game's window. */
  tone: string;
  left: number;
  top: number;
}

/**
 * One of the engine's records of a game, in the shape `frost records <game> --since` will answer,
 * so the start screen reads either alike: a verdict on a copy's change (proved by
 * its test, held, rejected), a change landed, a re-baseline held for the person, a trade to
 * approve, a test that started failing.
 */
export interface GameRecord {
  kind: "verdict" | "landed" | "rebaseline" | "trade" | "failingSince";
  /** When it happened, in milliseconds; null when the record does not say. */
  at: number | null;
  /** The hand's name, as the engine says it. */
  who: string | null;
  /** The copy it is of. */
  copy: string | null;
  verdict?: "proved" | "held" | "rejected";
  /** The step to open the game at: where the test first differs. */
  step: number | null;
  /** The file it is about, in the game's folder. */
  file: string | null;
  /** The engine's own line. */
  says: string | null;
  /** The record's own number (a landing's, a change's), to tell it from another. */
  n: number | null;
}

export interface GameNotes {
  /** Whose the change on trial is, when the window knew it. */
  trialBy: string | null;
  trial: KeptTrialFile[];
  holds: KeptHold[];
  /** The engine's records of the game's copies, landings and test, as the window last heard them. */
  records: GameRecord[];
  /** When they were kept, in milliseconds. */
  at: number;
}

function index(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(INDEX) ?? "[]");
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Keeps `notes` for the game in folder `root`. */
export function keepGameNotes(root: string, notes: GameNotes): void {
  try {
    const kept = [...index().filter((path) => path !== root), root];
    for (const old of kept.splice(0, Math.max(0, kept.length - KEPT))) localStorage.removeItem(PREFIX + old);
    localStorage.setItem(PREFIX + root, JSON.stringify(notes));
    localStorage.setItem(INDEX, JSON.stringify(kept));
  } catch {
    // No room, or no storage: the start screen says only what the engine kept.
  }
}

/** The notes kept for the game in `root`; null when there are none. */
export function gameNotes(root: string): GameNotes | null {
  try {
    const read = JSON.parse(localStorage.getItem(PREFIX + root) ?? "null") as Partial<GameNotes> | null;
    if (!read || typeof read.at !== "number") return null;
    return {
      trialBy: typeof read.trialBy === "string" ? read.trialBy : null,
      trial: Array.isArray(read.trial) ? read.trial.filter((f) => f && typeof f.path === "string") : [],
      holds: Array.isArray(read.holds)
        ? read.holds.filter((h) => h && typeof h.who === "string" && typeof h.thing === "string")
        : [],
      records: Array.isArray(read.records) ? read.records.filter((r) => r && typeof r.kind === "string") : [],
      at: read.at,
    };
  } catch {
    return null;
  }
}
