/**
 * While you were away: what the agents did on a game since the person last looked at it, from
 * what the agents' store holds of their conversations on it (agents frame 6's words): its state
 * now, what it was asked, what it changed, an ask that waits for the person, how long its turn
 * took and what its context holds. "Since" is the later of when the person left the game (the
 * moment kept) and when they last marked it seen here; an item dismissed stays dismissed until
 * the conversation moves again. Nothing that is not in a record is said.
 */
import type { AgentEntry, AgentStatus, AgentTask } from "@/bindings";
import type { GameNotes, GameRecord } from "@/platform/gameNotes";
import { onGame, waitingAsk } from "./SessionAgents";

export type AwayKind = "needsYou" | "failed" | "stopped" | "done" | "working";

export interface AwayItem {
  /** The conversation and the moment it last moved: what a dismissal is kept against. */
  key: string;
  task: string;
  provider: string;
  kind: AwayKind;
  /** The first line of what it was last asked. */
  asked: string | null;
  /** What it asks of the person, or why it stopped. */
  says: string | null;
  /** The files it changed since, relative to the game's folder, newest last. */
  changed: string[];
  /** How long its last turn took, in seconds; null while it runs or when not kept. */
  seconds: number | null;
  /** Tokens in its context, as it last reported them. */
  tokens: number | null;
  /** What its session has cost, as it reported it ("0.42 USD"). */
  cost: string | null;
  at: number;
}

/** What waits for the person first, then what went wrong, then what was done. */
const ORDER: readonly AwayKind[] = ["needsYou", "failed", "stopped", "done", "working"];

export function kindOf(status: AgentStatus): AwayKind | null {
  if (status === "needsInput") return "needsYou";
  if (status === "failed") return "failed";
  if (status === "limited") return "stopped";
  if (status === "ready") return "done";
  if (status === "running" || status === "starting") return "working";
  return null;
}

const slashes = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");

/** `path` as the game's folder has it, when it is inside it; else as it is. */
export function inGame(path: string, folder: string): string {
  const game = `${slashes(folder)}/`;
  const at = slashes(path);
  return at.startsWith(game) ? at.slice(game.length) : at;
}

/** The newest moment a conversation moved: its own record, else its newest entry's time. */
function movedAt(task: AgentTask, entries: readonly AgentEntry[]): number {
  let at = task.updatedMs ?? 0;
  for (const e of entries) {
    if (e.type === "user") at = Math.max(at, e.doneMs ?? e.sentMs ?? 0);
    if (e.type === "tool") at = Math.max(at, e.endedMs ?? e.startedMs ?? 0);
  }
  return at;
}

export function awayItems(
  tasks: Iterable<AgentTask>,
  entries: ReadonlyMap<string, readonly AgentEntry[]>,
  folder: string,
  since: number,
  dismissed: ReadonlySet<string>,
): AwayItem[] {
  const items: AwayItem[] = [];
  for (const task of tasks) {
    const kind = kindOf(task.status);
    if (!kind || !onGame(task, folder)) continue;
    const said = entries.get(task.id) ?? [];
    const at = movedAt(task, said);
    if (at <= since) continue;
    const key = `${task.id}@${at}`;
    if (dismissed.has(key)) continue;
    const asked = said.findLast((e) => e.type === "user");
    const changed: string[] = [];
    for (const e of said) {
      if (e.type !== "tool" || e.status !== "completed" || (e.endedMs ?? e.startedMs ?? 0) <= since) continue;
      for (const d of e.diffs) {
        const file = inGame(d.path, folder);
        if (!changed.includes(file)) changed.push(file);
      }
    }
    const seconds =
      asked?.type === "user" && asked.sentMs != null && asked.doneMs != null
        ? Math.max(0, Math.round((asked.doneMs - asked.sentMs) / 1000))
        : null;
    const cost =
      task.usage?.cost?.amount != null ? `${task.usage.cost.amount.toFixed(2)} ${task.usage.cost.currency}` : null;
    items.push({
      key,
      task: task.id,
      provider: task.provider,
      kind,
      asked: asked?.type === "user" ? asked.text.split("\n")[0]?.trim() || null : null,
      says: kind === "needsYou" ? waitingAsk(said) : kind === "failed" ? task.error : null,
      changed,
      seconds,
      tokens: task.usage?.used ?? null,
      cost,
      at,
    });
  }
  return items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.at - a.at);
}

/** When the person last marked the game's news seen here, and the items they dismissed. */
const SEEN = "coldwave.start.seen:";
const DISMISSED = "coldwave.start.dismissed:";

export function seenAt(folder: string): number {
  try {
    const at = Number(localStorage.getItem(SEEN + folder));
    return Number.isFinite(at) ? at : 0;
  } catch {
    return 0;
  }
}

export function markSeen(folder: string, at = Date.now()): void {
  try {
    localStorage.setItem(SEEN + folder, String(at));
    localStorage.removeItem(DISMISSED + folder);
  } catch {
    // Not kept: shown again next time.
  }
}

export function dismissedOf(folder: string): Set<string> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(DISMISSED + folder) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

export function dismiss(folder: string, key: string): void {
  try {
    const kept = [...dismissedOf(folder), key].slice(-64);
    localStorage.setItem(DISMISSED + folder, JSON.stringify(kept));
  } catch {
    // Not kept: shown again next time.
  }
}

/** One of the engine's records of the game, as a line of the digest. */
export interface RecordItem {
  key: string;
  record: GameRecord;
  at: number;
}

/** What the engine recorded of the game since `since`, the newest first (gameNotes, or #238's answer). */
export function recordItems(notes: GameNotes | null, since: number, dismissed: ReadonlySet<string>): RecordItem[] {
  if (!notes) return [];
  const items: RecordItem[] = [];
  for (const record of notes.records) {
    const at = record.at ?? notes.at;
    if (at <= since) continue;
    const key = `record:${record.kind}:${record.copy ?? ""}:${record.n ?? ""}:${at}`;
    if (!dismissed.has(key)) items.push({ key, record, at });
  }
  return items.sort((a, b) => b.at - a.at);
}
