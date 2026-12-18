/**
 * Who the editor's agent is in a game: the name it goes by (the engine's settings, `agentName`,
 * `AGENT_NAME` until the person writes another in the project's settings), and beside it, always,
 * what runs underneath: the harness and the model, or that the model was not said. A name never
 * stands for its model. Two conversations at once are told apart by a number, in the order they
 * were started ("Frost", "Frost 2"); the engine is told the same name (`frost mcp --who`), so what
 * the hand writes in the game carries it too.
 */
import type { AgentTask } from "@/bindings";
import { providerName } from "@/features/agents/session/shared";
import { tx } from "@/platform/i18n";

/** Each conversation's name, by its id: `name`, numbered from the second one still kept. */
export function conversationNames(tasks: Iterable<AgentTask>, name: string): Map<string, string> {
  const all = [...tasks];
  const kept = all
    .filter((t) => t.status !== "archived")
    .sort((a, b) => (a.createdMs ?? 0) - (b.createdMs ?? 0) || a.id.localeCompare(b.id));
  const names = new Map<string, string>();
  kept.forEach((t, i) => names.set(t.id, i === 0 ? name : `${name} ${i + 1}`));
  // An archived conversation keeps the plain name: it is not at work beside the others.
  for (const t of all) if (!names.has(t.id)) names.set(t.id, name);
  return names;
}

/** The model a conversation runs on, by the agent's own name for it; null when it has not said. */
export function modelOf(task: Pick<AgentTask, "config" | "model">): string | null {
  const option = (task.config ?? []).find((o) => o.category === "model");
  const current = option?.current ?? task.model;
  return option?.values.find((v) => v.value === current)?.name ?? task.model ?? null;
}

/** What runs under the name: "Claude Code · Opus 5.5", or "Codex · model not said". */
export function runsOn(harness: string, model: string | null): string {
  return `${harness} · ${model ?? tx("model not said")}`;
}

/** A conversation's harness by the editor's name for its agent; "Agent" while it has none. */
export function taskHarness(task: Pick<AgentTask, "provider">): string {
  const harness = providerName(task.provider);
  return harness === task.provider ? tx("Agent") : harness;
}

/** What runs under a conversation's name, the harness by the editor's name for its agent. */
export function taskRunsOn(task: Pick<AgentTask, "provider" | "config" | "model">): string {
  return runsOn(taskHarness(task), modelOf(task));
}
