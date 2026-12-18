/**
 * Party in the left column (agents frame 6): everyone on the game in two groups, People and
 * Agents, each row its name, its state in a word, what it was asked, and a mono line of where it
 * last wrote, what its conversation holds and how long it has worked; and the foot's Today, what
 * the editor's conversations have spent. Only what the engine (r198) and the editor measure.
 */
import { create } from "zustand";
import type { Hand, PartyRow, PartyState } from "./party";

/** How many are on the game as the column lists them (people and agents), for its head. */
export const usePartyCount = create<{ count: number | null }>(() => ({ count: null }));

/** The state words as frame 6 writes them in the column: capitalised, in the row's top line. */
export const COLUMN_STATE_WORDS: Record<PartyState, string> = {
  here: "Here",
  needsYou: "Needs you",
  working: "Working",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  idle: "Idle",
};

/** Tokens as the frame writes them: 96k, 141k, 1.1 M. */
export function tokenWords(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")} M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

/** A length of time as the frame's foot writes it: "1 h 59 m", "11 min". */
export function lengthWords(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} m`;
}

/** Where a hand last wrote, as file:line; null when its last change is to no file (a thing's value). */
export function wroteAt(hand: Hand | null | undefined): string | null {
  const change = hand?.last_change;
  if (!change || !/\.\w+$/.test(change.name)) return null;
  return change.line ? `${change.name}:${change.line}` : change.name;
}

/**
 * A row's third line: for an agent where it last wrote, the tokens its conversation holds and
 * its minutes at work; for a person where they last wrote and where they are. Parts not known
 * are left out, never guessed.
 */
export function thirdLine(row: PartyRow, hand: Hand | null | undefined, where: string): string {
  const parts: string[] = [];
  const at = wroteAt(hand);
  if (at) parts.push(at);
  if (row.kind === "person") {
    parts.push(where);
  } else {
    if (row.tokens != null) parts.push(tokenWords(row.tokens));
    if (row.minutes != null) parts.push(`${row.minutes} min`);
  }
  return parts.join(" · ");
}

/** The two groups, people first, each in Party's order. */
export function partyGroups(rows: readonly PartyRow[]): { people: PartyRow[]; agents: PartyRow[] } {
  return { people: rows.filter((r) => r.kind === "person"), agents: rows.filter((r) => r.kind === "agent") };
}

/** Today in the foot: the tokens of every conversation, and the minutes they worked, together. */
export function todayOf(rows: readonly PartyRow[]): { tokens: number; minutes: number } | null {
  const agents = rows.filter((r) => r.kind === "agent");
  if (agents.length === 0) return null;
  return {
    tokens: agents.reduce((sum, r) => sum + (r.tokens ?? 0), 0),
    minutes: agents.reduce((sum, r) => sum + (r.minutes ?? 0), 0),
  };
}

/** One entry of the engine's landing log (`copy.landed`), as far as the foot reads it. */
export interface LogEntry {
  n: number;
  copy: string;
  verdict?: string;
  undone?: boolean | null;
}

/**
 * The foot's Landed and First time, from the engine's landing log (oldest first): changes that
 * landed and stand, those landed and then sent back (taken back by an undo), and those held; and
 * of those that stand, how many landed the first time their copy asked, with nothing held before.
 */
export function landedOf(log: readonly LogEntry[]): {
  landed: number;
  sentBack: number;
  held: number;
  firstTime: number;
} | null {
  if (log.length === 0) return null;
  const heldBefore = new Set<string>();
  let landed = 0;
  let sentBack = 0;
  let held = 0;
  let firstTime = 0;
  for (const entry of [...log].sort((a, b) => a.n - b.n)) {
    if (entry.verdict === "landed") {
      if (entry.undone) sentBack++;
      else {
        landed++;
        if (!heldBefore.has(entry.copy)) firstTime++;
      }
    } else {
      held++;
      heldBefore.add(entry.copy);
    }
  }
  return { landed, sentBack, held, firstTime };
}

/** The most copies shown at once: twelve, four across and three down; past it, "and N more". */
export const MOST_SHOWN = 12;

/**
 * How many columns the copies stand in, so each is wide enough to read at the stage's 852: up
 * to four side by side; five or six in three columns of two rows; seven and eight in four of
 * two; nine to twelve in four of three.
 */
export function columnsFor(count: number): number {
  if (count <= 4) return Math.max(1, count);
  if (count <= 6) return 3;
  return 4;
}
