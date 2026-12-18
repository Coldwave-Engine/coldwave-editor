import { create } from "zustand";
import type { AgentEntry, AgentTask } from "@/bindings";

export interface AgentConversationTarget {
  providerId: string;
  kind: "task" | "member";
  id: string;
  root: string;
  origin?: string;
  account?: string;
}

export interface AgentConversationReviewField {
  id: string;
  label: string;
  kind: "text" | "multiline" | "select" | "multiselect";
  value: string | string[];
  options?: { value: string; label: string }[];
  readOnly?: boolean;
}

export interface AgentConversationReview {
  id: string;
  revision: number;
  title: string;
  status?: string;
  fields: AgentConversationReviewField[];
  actions: { id: string; label: string; primary?: boolean; disabled?: boolean }[];
  error?: string;
}

export interface AgentConversationReviewRequest {
  cardId: string;
  revision: number;
  /** Null only saves the edited review; named actions require a deliberate click. */
  action: string | null;
  values: Record<string, string | string[]>;
}

export interface AgentConversationSnapshot {
  task: AgentTask;
  entries: AgentEntry[];
  /** Validated inline PNG for the editor tab; never persisted with the task. */
  avatarDataUrl?: string;
  /** Current public context for the tab hover, such as a member's team and role. */
  subtitle?: string;
  entryPresentation?: Record<number, "activity" | "response" | "result" | "boundary">;
  entryLabels?: Record<number, string>;
  entryTimestamps?: Record<number, string>;
  statusText?: string;
  canSend: boolean;
  review?: AgentConversationReview;
  canLoadEarlier?: boolean;
  historyLoading?: boolean;
  questionPolicy?: Record<number, { custom: boolean[]; dismiss: boolean }>;
  error?: string;
}

export interface AgentConversationSession {
  send(text: string): Promise<void>;
  respond(permission: number, option: string | null): Promise<void>;
  reload(): Promise<void>;
  review?(request: AgentConversationReviewRequest): Promise<void>;
  loadEarlier?(): Promise<void>;
  close(): void;
}

export interface AgentConversationProvider {
  id: string;
  agentProviderId: string;
  label?: string;
  open(
    target: AgentConversationTarget,
    id: string,
    publish: (value: AgentConversationSnapshot) => void,
    signal: AbortSignal,
  ): Promise<AgentConversationSession>;
}

export const useAgentConversations = create<{
  providers: ReadonlyMap<string, AgentConversationProvider>;
}>(() => ({ providers: new Map() }));

export function registerAgentConversationProvider(provider: AgentConversationProvider): () => void {
  useAgentConversations.setState((s) => ({ providers: new Map(s.providers).set(provider.id, provider) }));
  return () =>
    useAgentConversations.setState((s) => {
      if (s.providers.get(provider.id) !== provider) return s;
      const providers = new Map(s.providers);
      providers.delete(provider.id);
      return { providers };
    });
}

export function isAgentConversationTarget(value: unknown): value is AgentConversationTarget {
  if (!value || typeof value !== "object") return false;
  const target = value as AgentConversationTarget;
  return (
    (target.kind === "task" || target.kind === "member") &&
    [target.providerId, target.id, target.root].every(
      (v) => typeof v === "string" && v.length > 0 && v.length <= 4096,
    ) &&
    [target.origin, target.account].every(
      (v) => v === undefined || (typeof v === "string" && v.length > 0 && v.length <= 4096),
    )
  );
}

export function agentConversationId(target: AgentConversationTarget): string {
  return (
    "conversation:" +
    [target.providerId, target.root, target.origin ?? "", target.account ?? "", target.kind, target.id]
      .map(encodeURIComponent)
      .join(":")
  );
}
