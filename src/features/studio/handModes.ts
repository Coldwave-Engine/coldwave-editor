/**
 * Each agent's hand in the game holds the mode of its conversation. The host is told each
 * conversation's mode (`engineHandMode`): its agent's server joins by a token of its own hand,
 * and the host says the mode to the engine for that hand at once, so a planning one is refused
 * every write by the engine itself (E0447) on every connection that came by its token. The
 * editor also tells the engine (`session.mode`, which the engine takes from the editor alone)
 * whenever a hand it sees differs from its conversation, as a hand joins and as the person picks
 * another mode: with an engine from before a token per hand that is the only word the engine
 * gets, and such a planning hand joins by the engine's read-only file. A hand is its
 * conversation's by its tag, the conversation's id. The host is told each conversation's name
 * with its mode (agentWho.ts): its hand joins the game by it.
 */
import { engineMode, type EngineMode } from "@/features/agents/rowControls";
import { useAgents } from "@/features/agents/store";
import { currentEngineSettings } from "@/platform/engineSettings";
import { call, commands } from "@/platform/ipc";
import { conversationNames } from "./agentWho";
import { useParty, type Hand } from "./party";

/** The modes the engine should hold, by hand: each agent's hand that is a conversation's. */
export function wantedModes(
  hands: readonly Hand[],
  tasks: ReadonlyMap<string, { provider: string; config: Parameters<typeof engineMode>[1] }>,
): { hand: number; mode: EngineMode }[] {
  return hands.flatMap((h) => {
    if (h.kind !== "agent" || h.connected === false || !h.tag || h.mode === undefined) return [];
    const task = tasks.get(h.tag);
    if (!task) return [];
    const mode = engineMode(task.provider, task.config);
    return mode === h.mode ? [] : [{ hand: h.hand, mode }];
  });
}

/** Tells the engine the modes it should hold; returns the stop. Started with the studio. */
export function watchHandModes(): () => void {
  // What was asked of each hand, so one ask is made per change, not per read of the hands.
  const asked = new Map<number, EngineMode>();
  // What the host was told of each conversation, likewise.
  const said = new Map<string, string>();
  const tell = () => {
    const tasks = useAgents.getState().tasks;
    const names = conversationNames(tasks.values(), currentEngineSettings().agentName);
    for (const [id, task] of tasks) {
      const mode = engineMode(task.provider, task.config);
      const who = names.get(id) ?? null;
      if (said.get(id) === `${mode} ${who}`) continue;
      said.set(id, `${mode} ${who}`);
      void call(commands.engineHandMode(id, mode, who)).catch(() => said.delete(id));
    }
    const hands = useParty.getState().hands;
    if (!hands) return;
    for (const { hand, mode } of wantedModes(hands, useAgents.getState().tasks)) {
      if (asked.get(hand) === mode) continue;
      asked.set(hand, mode);
      void call(commands.engineRead("session.mode", JSON.stringify({ hand, mode }))).catch(() => asked.delete(hand));
    }
  };
  const offHands = useParty.subscribe((s, prev) => {
    if (s.hands !== prev.hands) tell();
  });
  const offTasks = useAgents.subscribe((s, prev) => {
    if (s.tasks !== prev.tasks) tell();
  });
  return () => {
    offHands();
    offTasks();
  };
}
