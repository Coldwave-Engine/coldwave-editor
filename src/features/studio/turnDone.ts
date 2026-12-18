/**
 * What came of an agent's turn, as the card under it says it (agents frames 2 and 5): the
 * turn's steps and how many could not be done, how long it took, the moment of the game its
 * change first shows at, and the name of the one step of Undo that takes the turn back. Read
 * from what the agents' host keeps of the turn and what the engine's test says of the run.
 */
import type { AgentEntry } from "@/bindings";
import type { EngineTest } from "@/platform/ipc";
import { clock } from "./time";

export interface TurnDone {
  /** When the person's request that began the turn was sent, by the clock on the wall. */
  sentMs: number;
  /** The tool calls of the turn: its steps. */
  steps: number;
  /** Steps that ended failed: "1 could not". */
  couldNot: number;
  /** From the request to the turn's end; null while that is not known. */
  tookMs: number | null;
}

/** The conversation's latest turn, once it has ended; null with no request, or with no step in its turn. */
export function lastTurn(entries: readonly AgentEntry[]): TurnDone | null {
  const at = entries.findLastIndex((e) => e.type === "user");
  const asked = entries[at];
  if (!asked || asked.type !== "user" || asked.sentMs == null) return null;
  const tools = entries.slice(at + 1).filter((e) => e.type === "tool");
  if (tools.length === 0) return null;
  return {
    sentMs: asked.sentMs,
    steps: tools.length,
    couldNot: tools.filter((e) => e.type === "tool" && e.status === "failed").length,
    tookMs: asked.doneMs != null ? asked.doneMs - asked.sentMs : null,
  };
}

/**
 * The step the change first shows at: where the game's own run first differs with it, as the
 * test says. A run that passes, or a test not known, shows the change from the start: 0.
 */
export function firstShows(test: EngineTest | null): number {
  return test && test.own && !test.passed && test.step !== null ? test.step : 0;
}

/** The scene's name as a person reads it: `scenes/room1.toml` is "room1". */
export const sceneName = (scene: string | null) => (scene ?? "").replace(/^.*[\\/]/, "").replace(/\.toml$/, "");

/** "12 steps · 1:48 · 1 could not": the parts said, each only when known. */
export function turnCounts(
  turn: TurnDone,
  tookText: string | null,
  tx: (strings: TemplateStringsArray, ...values: unknown[]) => string,
): string {
  const count = turn.steps;
  const parts = [turn.steps === 1 ? tx`1 step` : tx`${count} steps`];
  if (tookText) parts.push(tookText);
  const failed = turn.couldNot;
  if (failed > 0) parts.push(tx`${failed} could not`);
  return parts.join(" · ");
}

/** "room1, playable from 0:06.4". */
export function turnTitle(
  scene: string,
  step: number,
  tx: (strings: TemplateStringsArray, ...values: unknown[]) => string,
): string {
  const at = clock(step);
  return scene ? tx`${scene}, playable from ${at}` : tx`Playable from ${at}`;
}

/** What one step of Undo takes back of the turn, named by its files: "Undo: change demo.luau". */
export function turnUndoWords(
  files: readonly string[],
  tx: (strings: TemplateStringsArray, ...values: unknown[]) => string,
): string {
  const first = files[0] ?? "";
  const count = files.length;
  return count === 1 ? tx`Undo: change ${first}` : tx`Undo: change ${count} files`;
}
