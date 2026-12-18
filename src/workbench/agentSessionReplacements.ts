import type { ComponentType } from "react";
import { create } from "zustand";
import type { EditorInput } from "./contributions";
import type { AgentConversationTarget } from "./agentConversations";

export interface AgentSessionReplacementProps {
  input: EditorInput;
  target?: AgentConversationTarget;
}
interface Replacement {
  id: string;
  matches(provider: string, target?: AgentConversationTarget): boolean;
  component: ComponentType<AgentSessionReplacementProps>;
}
const useReplacements = create<{ entries: Replacement[] }>(() => ({ entries: [] }));
export function registerAgentSessionReplacement(entry: Replacement) {
  useReplacements.setState((s) => ({ entries: [...s.entries.filter((e) => e.id !== entry.id), entry] }));
  return () => useReplacements.setState((s) => ({ entries: s.entries.filter((e) => e !== entry) }));
}
export function useAgentSessionReplacement(provider: string, target?: AgentConversationTarget) {
  return useReplacements((s) => s.entries.find((e) => e.matches(provider, target))?.component);
}
