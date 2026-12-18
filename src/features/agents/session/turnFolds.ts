/**
 * Which finished turns fold away, where a layout of ours folds the conversation (the chrome
 * filter's `foldSteps` and `foldRequests`). Upstream folds runs of tool calls instead and took
 * this out of its timeline; a game's conversation keeps a turn's work under one line. Pure: the
 * conversation renders the rows these describe.
 */
import type { AgentEntry } from "@/bindings";

/** A finished turn: the message that asked it at `user`, its work in `[user + 1, reply)`. */
export interface FoldedTurn {
  user: number;
  /** Index of the reply that stays in view; the turn's work comes before it. */
  reply: number;
  sentMs: number | null;
  doneMs: number | null;
}

/**
 * The finished turns whose work before their last reply folds into one line. A turn
 * folds when it has ended, ended with a reply, and did something before that reply (and
 * neither the user sent anything into it nor it ran into an error meanwhile); the
 * latest turn stays open while the agent works. Turns asked before `from` aren't shown
 * and so don't fold.
 */
export function foldedTurns(entries: readonly AgentEntry[], from: number, busy: boolean): Map<number, FoldedTurn> {
  const turns = new Map<number, FoldedTurn>();
  const starts: number[] = [];
  entries.forEach((e, i) => {
    if (e.type === "user" && !e.steered && i >= from) starts.push(i);
  });
  starts.forEach((user, k) => {
    const end = starts[k + 1] ?? entries.length;
    const last = k === starts.length - 1;
    if (last && busy) return;
    const asked = entries[user] as Extract<AgentEntry, { type: "user" }>;
    let reply = -1;
    for (let i = end - 1; i > user; i--) {
      const e = entries[i]!;
      if (e.type === "agent" && e.text.trim()) {
        reply = i;
        break;
      }
      // Something after the reply still wants to be seen (an error, an open question).
      if (e.type === "error" || ((e.type === "permission" || e.type === "question") && e.chosen === null)) return;
    }
    if (reply < 0 || reply === user + 1) return;
    // What the user sent into the turn, and an error it ran into, stay in view.
    if (
      entries
        .slice(user + 1, reply)
        .some((e) => e.type === "user" || e.type === "error" || (e.type === "question" && e.chosen === null))
    )
      return;
    turns.set(user, { user, reply, sentMs: asked.sentMs ?? null, doneMs: asked.doneMs ?? null });
  });
  return turns;
}
