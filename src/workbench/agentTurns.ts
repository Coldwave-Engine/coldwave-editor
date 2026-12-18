/**
 * What other features may know about agents at work, and one place they may show something
 * in the conversation: under its latest entry, above the composer. The agents feature
 * reports and renders; nobody imports it for this.
 */
import { createElement, type ComponentType } from "react";
import { create } from "zustand";

interface AgentTurns {
  /** Tasks an agent is working on now. */
  working: ReadonlySet<string>;
  /** Counts turns that ended, so a subscriber sees each one. */
  ended: number;
  /** When the latest turn began and when the latest one ended, by the clock on the wall. */
  began: number | null;
  endedMs: number | null;
  foot: ComponentType | null;
}

export const useAgentTurns = create<AgentTurns>(() => ({
  working: new Set(),
  ended: 0,
  began: null,
  endedMs: null,
  foot: null,
}));

/** Called by the agents feature whenever a task's status is known. */
export function noteAgentTask(id: string, busy: boolean) {
  const { working, ended } = useAgentTurns.getState();
  if (working.has(id) === busy) return;
  const next = new Set(working);
  if (busy) next.add(id);
  else next.delete(id);
  useAgentTurns.setState(
    busy ? { working: next, began: Date.now() } : { working: next, ended: ended + 1, endedMs: Date.now() },
  );
}

/** One component at the foot of every conversation. */
export function provideConversationFoot(component: ComponentType): () => void {
  useAgentTurns.setState({ foot: component });
  return () => {
    if (useAgentTurns.getState().foot === component) useAgentTurns.setState({ foot: null });
  };
}

export function ConversationFoot() {
  const foot = useAgentTurns((s) => s.foot);
  return foot ? createElement(foot) : null;
}
