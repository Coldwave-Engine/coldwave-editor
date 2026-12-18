import { useEffect, useSyncExternalStore } from "react";
import { create } from "zustand";
import { tx } from "@/platform/i18n";

export type AgentSessionAccessState = {
  status: "checking" | "allowed" | "denied";
  message?: string;
  identity?: string;
};
export interface AgentSessionAccessProvider {
  id: string;
  matches(provider: string): boolean;
  getSnapshot(): AgentSessionAccessState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<AgentSessionAccessState>;
  connect?(): Promise<void>;
}
const allowed: AgentSessionAccessState = { status: "allowed" };
const idleSubscribe = () => () => {};
const allowedSnapshot = () => allowed;
const useAccessProviders = create<{ providers: ReadonlyMap<string, AgentSessionAccessProvider> }>(() => ({
  providers: new Map(),
}));
export function registerAgentSessionAccessProvider(provider: AgentSessionAccessProvider): () => void {
  useAccessProviders.setState((s) => ({ providers: new Map(s.providers).set(provider.id, provider) }));
  return () =>
    useAccessProviders.setState((s) => {
      if (s.providers.get(provider.id) !== provider) return s;
      const providers = new Map(s.providers);
      providers.delete(provider.id);
      return { providers };
    });
}
export function getAgentSessionAccessProvider(provider: string): AgentSessionAccessProvider | undefined {
  return [...useAccessProviders.getState().providers.values()].find((access) => access.matches(provider));
}
export function useAgentSessionAccess(provider: string) {
  const access = useAccessProviders((s) => [...s.providers.values()].find((access) => access.matches(provider)));
  const state = useSyncExternalStore(access?.subscribe ?? idleSubscribe, access?.getSnapshot ?? allowedSnapshot);
  useEffect(() => {
    if (access) void access.refresh();
  }, [access, provider]);
  return { ...state, access };
}
export async function requireAgentSessionAccess(provider: string): Promise<void> {
  const access = getAgentSessionAccessProvider(provider);
  if (!access) return;
  const state = await access.refresh();
  if (getAgentSessionAccessProvider(provider) !== access || state.status !== "allowed") {
    throw new Error(state.message || tx("Connect your account before opening or sending in this chat."));
  }
}
