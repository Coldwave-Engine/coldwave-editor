/**
 * Which agents a person is offered. Every agent the host reports is offered: there is
 * no list of allowed ones. Left out are only the agents that are reached another way:
 * Crew's coordinator, and an agent a plugin added to serve its own execution route.
 */
import type { AgentProvider } from "@/bindings";
import { useAgentContext } from "@/workbench/agentContext";

export const isCrewCoordinatorProvider = (provider: string) => /^coldwave-crew(?:-|$)/.test(provider);

/**
 * The agents to choose from for a conversation on this machine. `withRouteAgents` keeps
 * the agents that serve an execution route (the store needs them to tell whether a
 * route can run); without it they are left to their route. A built-in agent is always
 * listed, whatever routes exist.
 */
export function companyProviders(providers: readonly AgentProvider[], withRouteAgents = false): AgentProvider[] {
  const routed = new Set([...useAgentContext.getState().routes.values()].map((route) => route.providerId));
  return providers.filter(
    (p) => !isCrewCoordinatorProvider(p.id) && (withRouteAgents || p.source?.kind === "builtin" || !routed.has(p.id)),
  );
}

/**
 * The agent to start with: the current one while it is installed, else the first installed one.
 * With no agent listed nothing is known of the current one, so it stays: a project opened
 * only to read lists none, and the person's agent must not be replaced because of it.
 */
export function preferredCompanyProvider(providers: readonly AgentProvider[], current: string): string {
  if (providers.length === 0) return current;
  if (providers.some((p) => p.id === current && p.installed)) return current;
  return (
    providers.find((p) => p.installed)?.id ?? providers.find((p) => p.id === current)?.id ?? providers[0]?.id ?? ""
  );
}

/**
 * The agents the new-conversation picker lists: the installed ones. The others are behind
 * "More agents…", which opens the page where they are set up. The chosen agent stays listed
 * while it is not installed, so the picker can still say which one it is.
 */
export function pickerProviders(providers: readonly AgentProvider[], current?: string): AgentProvider[] {
  return providers.filter((p) => p.installed || p.id === current);
}
