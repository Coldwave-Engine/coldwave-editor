/**
 * "Why?": what the engine says about who wrote a value, who made a thing and what is drawn
 * at a pixel, as one short chain a person reads. Nothing here knows the page.
 */
import type { EngineHit, EnginePlaced, EngineWriter } from "@/platform/ipc";

/** A place in the game's files, as the engine names it: the line is 1-based. */
export interface Where {
  file: string;
  line: number;
  function: string | null;
}

export function whereOf(writer: Pick<EngineWriter, "file" | "line" | "function">): Where | null {
  return writer.file && writer.line ? { file: writer.file, line: writer.line, function: writer.function } : null;
}

/** `pong.luau:112`, with only the file's own name. */
export const whereText = (where: Pick<Where, "file" | "line">) => `${where.file.split("/").pop()}:${where.line}`;

/**
 * The step a writer's line leads back to: where its run of writes began. Null for a value
 * nobody wrote, or one written before writes were kept.
 */
export function stepOf(writer: EngineWriter): number | null {
  return writer.kind === "default" || writer.kind === "unknown" ? null : writer.first;
}

/**
 * Who wrote a value, as the Why? card says it in the frame's order (who first, then the step):
 * a line of a script ("demo.luau:2 at step 120: walk", with the function it is in) or of a
 * scene file ("demo.toml:5 at step 0"); one of the engine's systems ("the engine's physics at
 * step 164"); a hand over the protocol: the person ("you at step 164"), an agent or another
 * tool by the name its connection gave ("Claude at step 164"), or, when it gave none, "the
 * editor"; the engine; nobody (the part's start value); or not known (written before writes
 * were kept). Only the engine's words: a value an agent set never reads as the person's.
 */
export type Writer =
  | { kind: "line"; file: string; line: number; step: number | null; fn: string | null }
  | { kind: "system"; name: string; step: number | null }
  | { kind: "you"; step: number | null }
  | { kind: "hand"; name: string; step: number | null }
  | { kind: "editor"; step: number | null }
  | { kind: "engine"; step: number | null }
  | { kind: "nothing" }
  | { kind: "unknown" };

export function writerOf(writer: EngineWriter): Writer {
  const step = writer.last ?? writer.first;
  const where = whereOf(writer);
  if ((writer.kind === "script" || writer.kind === "scene") && where)
    return {
      kind: "line",
      file: where.file,
      line: where.line,
      step,
      fn: writer.kind === "script" ? writer.function : null,
    };
  if (writer.kind === "system" && writer.system) return { kind: "system", name: writer.system, step };
  if (writer.kind === "client") {
    // The editor's own connection says it is "You"; an agent says its own name.
    if (writer.who === "You" && writer.agent !== true) return { kind: "you", step };
    if (writer.who && writer.who !== "a client") return { kind: "hand", name: writer.who, step };
    return { kind: "editor", step };
  }
  if (writer.kind === "default") return { kind: "nothing" };
  if (writer.kind === "unknown") return { kind: "unknown" };
  return { kind: "engine", step };
}

/** Whether a run wrote more than once: it is said as "since", one write as "at". */
export const ran = (writer: EngineWriter) => (writer.writes ?? 1) > 1;

/**
 * Of the values that put a drawn thing where it is, the one to explain: the one written
 * last, and of two written in the same step the one a script or a system wrote.
 */
export function placer(hit: Pick<EngineHit, "placed">): EnginePlaced | null {
  const weight = (p: EnginePlaced) => (p.writer.last ?? -1) * 2 + (p.writer.kind === "scene" ? 0 : 1);
  return hit.placed.reduce<EnginePlaced | null>((best, p) => (best && weight(best) >= weight(p) ? best : p), null);
}

/**
 * When a system or a hand wrote last, the line that wrote before it: what moves a thing
 * oddly is often a script's line, and the physics that took over after.
 */
export function earlier(writer: EngineWriter, history: readonly EngineWriter[]): EngineWriter | null {
  return whereOf(writer) ? null : (history.find((run) => whereOf(run)) ?? null);
}

const sameHand = (a: EngineWriter, b: EngineWriter) =>
  a.kind === "client" && b.kind === "client" && a.who === b.who && a.agent === b.agent;
const sameHeld = (a: EngineWriter["new"], b: EngineWriter["new"]) =>
  a !== null && b !== null && a.kind === b.kind && a.value === b.value;

/**
 * An answer without what a hand set and took back. The engine keeps an undo as one more
 * write by the same hand, over the value undone (r185): told as it is kept, a value that is
 * the file's again would read "written by you, before 140". A write that puts back exactly
 * what the same hand's write before it wrote over is left out with that write, and the
 * answer is the write that stands under them: the file's line, a script's, or the hand's own
 * earlier one. An answer whose history ends before that write is left as the engine gave it.
 */
export function standing<A extends { writer: EngineWriter; history: readonly EngineWriter[] }>(answer: A): A {
  let history = answer.history;
  while (history.length >= 2) {
    const [back, set] = history as [EngineWriter, EngineWriter];
    if (!sameHand(back, set) || !sameHeld(back.new, set.old) || !sameHeld(back.old, set.new)) break;
    // The pair was all the engine kept: what stood under it was written before it kept writes.
    if (history.length === 2) return { ...answer, writer: unknownUnder(back), history: [] };
    history = history.slice(2);
  }
  return history === answer.history ? answer : { ...answer, writer: history[0]!, history };
}

/**
 * Who wrote a value that stands as it was before a hand set it and took it back, when the
 * engine kept no write under the two: not known, and the value it holds the one it holds now.
 * Never the undone value as "before" ("Before 140.0" after ⌘Z, a value that no
 * longer stood anywhere).
 */
function unknownUnder(back: EngineWriter): EngineWriter {
  return {
    kind: "unknown",
    file: null,
    line: null,
    function: null,
    callers: [],
    system: null,
    who: null,
    agent: null,
    first: null,
    last: null,
    writes: null,
    old: null,
    new: back.new,
  };
}

/** The answer as words for the agent, in the shape a stopped script is told in. */
export function whyTask(chain: {
  label: string;
  what: string | null;
  writer: EngineWriter | null;
  history: readonly EngineWriter[];
  made: EngineWriter | null;
  step: number;
  since: number | null;
  whole: boolean;
}): string {
  const at = (writer: EngineWriter) => {
    const where = whereOf(writer);
    const who =
      writer.kind === "script"
        ? `${where ? `${where.file}, line ${where.line}` : "a script"}${writer.function ? ` (${writer.function})` : ""}`
        : writer.kind === "scene"
          ? where
            ? `the scene file ${where.file}, line ${where.line}`
            : "the scene file"
          : writer.kind === "system"
            ? `the engine's ${writer.system ?? "own"} system`
            : writer.kind === "client"
              ? "a tool, by hand"
              : writer.kind === "default"
                ? "nobody: it is what the component starts with"
                : writer.kind === "unknown"
                  ? "not known: written before writes were kept"
                  : "the engine";
    const when =
      writer.first === null
        ? ""
        : ran(writer)
          ? `, steps ${writer.first} to ${writer.last}, ${writer.writes} writes`
          : `, step ${writer.first}`;
    const was = writer.old && writer.kind !== "scene" ? `, was ${String(writer.old.value)}` : "";
    return `${who}${when}${was}`;
  };
  const callers = chain.writer?.callers ?? [];
  return [
    chain.what
      ? `Why ${chain.what} on ${chain.label}, at step ${chain.step} of the running game.`
      : `Why ${chain.label} is in the running game, at step ${chain.step}.`,
    chain.writer ? `Written last by: ${at(chain.writer)}` : null,
    callers.length
      ? `Called by:\n${callers.map((c) => `  ${c.function || c.file} (${c.file}, line ${c.line})`).join("\n")}`
      : null,
    chain.history.length ? `Written before that by:\n${chain.history.map((run) => `  ${at(run)}`).join("\n")}` : null,
    chain.made ? `Made by: ${at(chain.made)}` : null,
    chain.whole ? null : `Writes are known only since step ${chain.since ?? chain.step}.`,
  ]
    .filter(Boolean)
    .join("\n");
}
