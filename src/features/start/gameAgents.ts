/**
 * The agents' conversations on the landing's games. The start screen has no project, so the
 * windows' own subscription (the agents' store) holds nothing for it; the host answers for the
 * games the landing keeps (`engine_game_agents`): live for a game open in a window, its events
 * coming here until the landing goes; as the agents' store kept them for one that is not open.
 * The landing reads them beside the store's own (SessionAgents.tsx, WhileAway.tsx).
 */
import { create } from "zustand";
import type { AgentEntry, AgentEvent, AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { Channel } from "@tauri-apps/api/core";
import { call, commands, isTauri } from "@/platform/ipc";

interface GameAgents {
  tasks: Map<string, AgentTask>;
  entries: Map<string, AgentEntry[]>;
}

export const useGameAgents = create<GameAgents>(() => ({ tasks: new Map(), entries: new Map() }));

/**
 * The conversations the landing knows of, and their entries: the agents' store's (a project's
 * own window) over the host's answer for the landing's games.
 */
export function useLandingAgents(): GameAgents {
  const tasks = useAgents((s) => s.tasks);
  const entries = useAgents((s) => s.entries);
  const games = useGameAgents();
  return {
    tasks: tasks.size ? new Map([...games.tasks, ...tasks]) : games.tasks,
    entries: entries.size ? new Map([...games.entries, ...entries]) : games.entries,
  };
}

/** One event of a live game's conversation, applied as the agents' store applies it. */
export function applyEvent(state: GameAgents, e: AgentEvent): GameAgents {
  if (e.type === "task") return { ...state, tasks: new Map(state.tasks).set(e.task.id, e.task as AgentTask) };
  if (e.type === "removed") {
    const tasks = new Map(state.tasks);
    tasks.delete(e.id);
    return { ...state, tasks };
  }
  if (e.type === "entry" && e.subagent === null) {
    const was = state.entries.get(e.task) ?? [];
    const next = [...was];
    next[e.index] = e.entry;
    return { ...state, entries: new Map(state.entries).set(e.task, next.filter(Boolean)) };
  }
  return state;
}

/** Asks for the conversations on `roots` (the landing's games); returns what stops their events. */
export function watchGameAgents(roots: readonly string[]): () => void {
  if (!isTauri() || !roots.length) return () => {};
  let live = true;
  let channel: Channel<AgentEvent>;
  try {
    channel = new Channel<AgentEvent>();
  } catch {
    // No host to hear from (a page without the app around it): nothing to watch.
    return () => {};
  }
  channel.onmessage = (e) => {
    if (live) useGameAgents.setState((s) => applyEvent(s, e));
  };
  void call(commands.engineGameAgents([...roots], channel))
    .then((games) => {
      if (!live) return;
      const tasks = new Map<string, AgentTask>();
      const entries = new Map<string, AgentEntry[]>();
      for (const game of games) {
        for (const task of game.tasks) tasks.set(task.id, task as AgentTask);
        for (const said of game.entries) entries.set(said.task, said.entries);
      }
      useGameAgents.setState({ tasks, entries });
    })
    .catch(() => {});
  return () => {
    live = false;
    void call(commands.engineGameAgentsOff()).catch(() => {});
  };
}
