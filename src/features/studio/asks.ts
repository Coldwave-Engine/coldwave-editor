/**
 * What waits for the person in a conversation: the agent's questions and permission asks not
 * yet answered (agents frame 3). Read from the agents' store as it is.
 */
import type { AgentEntry } from "@/bindings";
import { useAgents } from "@/features/agents/store";

/** The asks of a conversation still waiting for an answer: its questions and permissions. */
export function openAsks(entries: readonly AgentEntry[] | undefined): number {
  return (entries ?? []).filter((e) => (e.type === "permission" || e.type === "question") && e.chosen === null).length;
}

/** The conversation open in the column waits on an answer from the person. */
export function openConversationAsks(): boolean {
  const { docked, homeOpen, entries } = useAgents.getState();
  return !homeOpen && !!docked && openAsks(entries.get(docked)) > 0;
}
