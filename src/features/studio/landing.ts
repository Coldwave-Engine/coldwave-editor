/**
 * The Landing panel's reading of the engine (agents frame 7): the seven cells of a change's test,
 * the head's "r 41 · 3 today", a row's files, and the word at a row's end. Pure, so each is
 * held to the engine's own answers (r198) in landing.test.ts.
 *
 * The engine answers loads, plays, said, pictures, put back and saved tests, then the editor
 * leaves Within budget empty. Older engines answer five stages; their missing tests stage
 * stays empty. A log without stages predates saved tests: a landed entry proves only the
 * first five passed. Held entries show only the stages the engine actually answered.
 */
import type { EngineCopy, EngineCopyFile, EngineLanding, EngineLines, EngineTestStage } from "@/bindings";
import { tx } from "@/platform/i18n";
import { entryWords } from "./copyWords";

/** The engine's stages, in the order it answers them, and the cell no engine fills yet. */
export const STAGES = ["loads", "plays", "said", "pictures", "put_back", "tests"] as const;
export const BUDGET = "budget";

/** One cell: passed, failed, under way, or not run (empty). */
export interface Cell {
  name: string;
  state: "ok" | "no" | "run" | "none";
  /** The stage's own line, for the cell's title; none when it did not run. */
  line: string | null;
}

/** The stages' names as a person reads them, for the cells' titles and the card. */
export function stageName(name: string): string {
  switch (name) {
    case "loads":
      return tx("Loads");
    case "plays":
      return tx("Plays the recording");
    case "said":
      return tx("Differs only where it said");
    case "pictures":
      return tx("Pictures");
    case "put_back":
      return tx("Put back");
    case "tests":
      return tx("Saved tests");
    case BUDGET:
      return tx("Within budget");
    default:
      return name;
  }
}

const budget = (): Cell => ({ name: BUDGET, state: "none", line: null });

/** The seven cells of a test the engine answered: each stage as it said, then Within budget. */
export function cellsOf(stages: readonly EngineTestStage[] | null | undefined): Cell[] {
  const byName = new Map((stages ?? []).map((s) => [s.name, s]));
  const cells: Cell[] = STAGES.map((name) => {
    const stage = byName.get(name);
    const state = stage?.passes === true ? "ok" : stage?.passes === false ? "no" : "none";
    return { name, state, line: state === "none" ? null : (stage?.line ?? null) };
  });
  return [...cells, budget()];
}

/** The cells of a change being landed now: the first under way, the rest not yet run. */
export function runningCells(): Cell[] {
  return [...STAGES.map((name, i): Cell => ({ name, state: i === 0 ? "run" : "none", line: null })), budget()];
}

/**
 * The cells of an entry of the log: the stages this editor heard for it, when it landed it;
 * else, for a landing that stood, every stage passed (the engine lands nothing else); else none.
 */
export function entryCells(entry: EngineLanding, heard: readonly EngineTestStage[] | undefined): Cell[] {
  // An engine that keeps them in its log (after r198) says them itself.
  if (entry.stages) return cellsOf(entry.stages);
  if (heard) return cellsOf(heard);
  if (entry.verdict === "landed")
    return cellsOf(STAGES.filter((name) => name !== "tests").map((name) => ({ name, passes: true, line: null })));
  return cellsOf([]);
}

/** Whether a time (seconds since 1970) is today, where the person is. */
export function isToday(at: number | null | undefined, now: Date = new Date()): boolean {
  if (at === null || at === undefined) return false;
  const day = new Date(at * 1000);
  return (
    day.getFullYear() === now.getFullYear() && day.getMonth() === now.getMonth() && day.getDate() === now.getDate()
  );
}

/** The log's entries of today, newest first. */
export function todaysEntries(entries: readonly EngineLanding[], now: Date = new Date()): EngineLanding[] {
  return entries.filter((e) => isToday(e.at, now)).sort((a, b) => b.n - a.n);
}

/** The head's right end: the last landing and how many landed or were held today. */
export function headWords(landing: number, today: number): string {
  return tx`r ${landing} · ${today} today`;
}

/** A log entry's files as the frame writes them: the file and its line, the lines it spans, and its counts when the log has them. */
export function linesWords(files: readonly EngineLines[] | null | undefined): string {
  return (files ?? [])
    .map((f) => {
      const at =
        f.from == null
          ? f.path
          : f.to != null && f.to !== f.from
            ? `${f.path}:${f.from}–${f.to}`
            : `${f.path}:${f.from}`;
      // The lines added and taken out, where the engine's log counts them (after r198).
      return `${at}${f.added ? ` +${f.added}` : ""}${f.removed ? ` −${f.removed}` : ""}`;
    })
    .join(", ");
}

/** A copy's changed files as the frame writes them: "ball.luau:14 +2 −1". */
export function changedWords(files: readonly EngineCopyFile[] | null | undefined): string {
  return (files ?? [])
    .map((f) => {
      const at = f.line != null ? `${f.path}:${f.line}` : f.path;
      const added = f.added ? ` +${f.added}` : "";
      const removed = f.removed ? ` −${f.removed}` : "";
      return `${at}${added}${removed}`;
    })
    .join(", ");
}

/** The word at an entry's end: who landed it, or why it was held, or that it was taken back. */
export function verdictWords(entry: EngineLanding): { word: string; state: "landed" | "held" | "undone" } {
  if (entry.undone) return { word: tx("taken back"), state: "undone" };
  if (entry.verdict === "landed") {
    // A landing of an earlier session: the log keeps it, this session's undo does not.
    if (entry.change === null && entry.undone === null)
      return { word: tx("landed in an earlier session"), state: "landed" };
    if (entry.by === "itself") return { word: tx("landed by itself"), state: "landed" };
    if (entry.by === "the folder") return { word: tx("landed from its folder"), state: "landed" };
    return { word: tx("landed: you kept it"), state: "landed" };
  }
  const short = entryWords(entry).short;
  return { word: short ? tx`held: ${short}` : tx("held"), state: "held" };
}

/** How many copies have a change not landed: the tab's count. */
export function waitingOf(copies: readonly EngineCopy[] | null | undefined): number {
  return (copies ?? []).filter((c) => (c.files ?? []).length > 0).length;
}
