import type { AgentEntry } from "@/bindings";
import { type AgentConversationSnapshot } from "@/workbench/agentConversations";
import { type FoldedTurn } from "./turnFolds";

export type ToolEntryData = Extract<AgentEntry, { type: "tool" }>;

/** An entry and its index in the whole conversation (not in the painted tail). */
export type IndexedEntry = { index: number; entry: AgentEntry };

/** A row of the conversation: an entry, or a run of reasoning/tool calls folded together. */
export type ConversationRow =
  | { kind: "entry"; index: number; entry: AgentEntry }
  | { kind: "process"; index: number; entries: IndexedEntry[] }
  /** A finished turn's work before its reply, folded into one line under its message. */
  | { kind: "turn"; index: number; turn: FoldedTurn; rows: ConversationRow[] }
  /** A finished request, from the person's words to the end of the answer, as one line. */
  | {
      kind: "request";
      index: number;
      text: string;
      sentMs: number | null;
      untilMs: number | null;
      rows: ConversationRow[];
    }
  /** Finished requests older than the recent few, as one line. */
  | { kind: "earlier"; index: number; requests: RequestRow[] };

export type RequestRow = Extract<ConversationRow, { kind: "request" }>;

export type EntryRow = Extract<ConversationRow, { kind: "entry" }>;
export type ProcessRow = Extract<ConversationRow, { kind: "process" }>;
export type TurnRow = Extract<ConversationRow, { kind: "turn" }>;

export const liveTool = (entry: AgentEntry) =>
  entry.type === "tool" && (entry.status === "running" || entry.status === "pending");

/**
 * Reasoning and tool calls fold together, running calls included: the run keeps its place while
 * a call finishes, and its summary line says what is running. Direct `!` shell commands stay on
 * their own row so their output remains open.
 */
export const isProcessEntry = (entry: AgentEntry) =>
  entry.type === "thought" || (entry.type === "tool" && !entry.id.startsWith("shell-"));

/**
 * The conversation's rows from `from`: a run of reasoning and tool calls becomes one folded row
 * (the work behind a decision), so messages and decisions stay readable.
 */
export function conversationRows(
  entries: readonly AgentEntry[],
  from: number,
  group = true,
  presentation?: EntryPresentation,
): ConversationRow[] {
  if (!group && !presentation)
    return entries.slice(from).map((entry, i) => ({ kind: "entry", index: from + i, entry }));
  const rows: ConversationRow[] = [];
  let run: IndexedEntry[] = [];
  const flush = () => {
    if (run.length > 1 || (presentation && run.length))
      rows.push({ kind: "process", index: run[0]!.index, entries: run });
    else if (run.length === 1) rows.push({ kind: "entry", ...run[0]! });
    run = [];
  };
  entries.slice(from).forEach((entry, i) => {
    if (isActivityEntry(entry, from + i, presentation) && (group || entry.type === "agent"))
      run.push({ index: from + i, entry });
    else {
      flush();
      rows.push({ kind: "entry", index: from + i, entry });
    }
  });
  flush();
  return rows;
}

/** `rows` with the work of each turn in `turns` (keyed by its message) folded into one row. */
export function foldTurnRows(rows: ConversationRow[], turns: ReadonlyMap<number, FoldedTurn>): ConversationRow[] {
  if (!turns.size) return rows;
  const out: ConversationRow[] = [];
  let open: Extract<ConversationRow, { kind: "turn" }> | null = null;
  for (const row of rows) {
    if (open && row.index < open.turn.reply) {
      open.rows.push(row);
      continue;
    }
    open = null;
    out.push(row);
    const turn = row.kind === "entry" ? turns.get(row.index) : undefined;
    if (turn) {
      open = { kind: "turn", index: row.index + 1, turn, rows: [] };
      out.push(open);
    }
  }
  return out;
}

/** Finished requests kept as their own lines; the ones before them share one line. */
export const RECENT_REQUESTS = 5;

/**
 * `rows` with every request but the last folded to one line, and all but the recent few of
 * those under one line: a long conversation stays as short as its current request. What
 * comes before the first request stays as it is.
 */
export function foldRequestRows(rows: ConversationRow[], recent = RECENT_REQUESTS): ConversationRow[] {
  const starts = rows.flatMap((row, at) => (row.kind === "entry" && row.entry.type === "user" ? [at] : []));
  if (starts.length < 2) return rows;
  const requests: RequestRow[] = starts.slice(0, -1).map((at, n) => {
    const first = rows[at] as EntryRow;
    const next = rows[starts[n + 1]!] as EntryRow;
    const sent = (entry: AgentEntry) => (entry.type === "user" ? (entry.sentMs ?? null) : null);
    return {
      kind: "request",
      index: first.index,
      text: first.entry.type === "user" ? first.entry.text : "",
      sentMs: sent(first.entry),
      untilMs: sent(next.entry),
      rows: rows.slice(at, starts[n + 1]),
    };
  });
  const older = requests.slice(0, Math.max(0, requests.length - recent));
  return [
    ...rows.slice(0, starts[0]),
    ...(older.length > 1 ? [{ kind: "earlier" as const, index: older[0]!.index, requests: older }] : older),
    ...requests.slice(older.length),
    ...rows.slice(starts.at(-1)),
  ];
}

export type EntryPresentation = AgentConversationSnapshot["entryPresentation"];

export const isActivityEntry = (entry: AgentEntry, index: number, presentation: EntryPresentation) =>
  isProcessEntry(entry) || (entry.type === "agent" && presentation?.[index] === "activity");

/** Done steps a turn at work needs before they fold into one line. */
const FOLDED_STEPS = 2;

/**
 * The person's last turn while the agent works on it, as a fold of its finished steps: from
 * the message to the step at work (the first call still running, else the latest entry),
 * when at least two steps are done. What wants to be seen keeps the turn open: something the
 * person sent into it, an error, a question or a permission waiting.
 */
export function workingTurn(
  entries: readonly AgentEntry[],
  from: number,
  /** When a call was seen to finish: the fold's time is the turn's clock at its last step. */
  doneAt?: (call: string) => number | undefined,
): FoldedTurn | null {
  let user = -1;
  for (let i = entries.length - 1; i >= from; i--) {
    const e = entries[i]!;
    if (e.type === "user" && !e.steered) {
      user = i;
      break;
    }
  }
  if (user < 0) return null;
  let atWork = entries.length - 1;
  for (let i = user + 1; i < entries.length; i++) {
    if (liveTool(entries[i]!)) {
      atWork = i;
      break;
    }
  }
  const done = entries.slice(user + 1, atWork);
  if (done.filter((e) => e.type === "tool").length < FOLDED_STEPS) return null;
  const open = (e: AgentEntry) =>
    e.type === "user" ||
    e.type === "error" ||
    ((e.type === "permission" || e.type === "question") && e.chosen === null);
  if (done.some(open)) return null;
  const asked = entries[user] as Extract<AgentEntry, { type: "user" }>;
  const last = done.findLast((e) => e.type === "tool");
  const lastAt = last?.type === "tool" ? doneAt?.(last.id) : undefined;
  return { user, reply: atWork, sentMs: asked.sentMs ?? null, doneMs: lastAt ?? null };
}

/** `rows` with a run that holds both sides of `index` split there, so a fold can end at it. */
export function splitRowsAt(rows: ConversationRow[], index: number): ConversationRow[] {
  return rows.flatMap((row): ConversationRow[] => {
    if (row.kind !== "process" || row.index >= index) return [row];
    const before = row.entries.filter((e) => e.index < index);
    const after = row.entries.filter((e) => e.index >= index);
    if (!after.length) return [row];
    const part = (run: IndexedEntry[]): ConversationRow =>
      run.length > 1 ? { kind: "process", index: run[0]!.index, entries: run } : { kind: "entry", ...run[0]! };
    return [part(before), part(after)];
  });
}

/** The entries a row paints, in order. */
export function rowEntries(row: ConversationRow): AgentEntry[] {
  if (row.kind === "entry") return [row.entry];
  if (row.kind === "process") return row.entries.map(({ entry }) => entry);
  return row.kind === "earlier" ? row.requests.flatMap(rowEntries) : row.rows.flatMap(rowEntries);
}

/**
 * Whether two rows paint the same entries. Rows are rebuilt for every streamed chunk: a row's
 * identity says nothing, and only the one the chunk grew differs.
 */
export function sameRow(a: ConversationRow, b: ConversationRow): boolean {
  if (a === b) return true;
  if (a.index !== b.index) return false;
  switch (a.kind) {
    case "entry":
      return b.kind === "entry" && a.entry === b.entry;
    case "process":
      return (
        b.kind === "process" &&
        a.entries.length === b.entries.length &&
        a.entries.every(({ entry }, i) => entry === b.entries[i]!.entry)
      );
    case "turn":
      return (
        b.kind === "turn" &&
        a.turn.user === b.turn.user &&
        a.turn.reply === b.turn.reply &&
        a.turn.sentMs === b.turn.sentMs &&
        a.turn.doneMs === b.turn.doneMs &&
        a.rows.length === b.rows.length &&
        a.rows.every((row, i) => sameRow(row, b.rows[i]!))
      );
    case "request":
      return (
        b.kind === "request" &&
        a.text === b.text &&
        a.sentMs === b.sentMs &&
        a.untilMs === b.untilMs &&
        a.rows.length === b.rows.length &&
        a.rows.every((row, i) => sameRow(row, b.rows[i]!))
      );
    case "earlier":
      return (
        b.kind === "earlier" &&
        a.requests.length === b.requests.length &&
        a.requests.every((row, i) => sameRow(row, b.requests[i]!))
      );
  }
}
