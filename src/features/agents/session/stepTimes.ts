/**
 * When the editor saw each call of a conversation finish: the store keeps no time per step, so
 * the time of a turn's last finished step is what this window measured, and only for calls it
 * saw running. A call first seen finished has no time, and nothing is made up for it.
 */
import type { AgentEntry } from "@/bindings";
import { liveTool } from "./conversationRows";

const running = new Set<string>();
const finished = new Map<string, number>();
const key = (task: string, call: string) => `${task}\u0000${call}`;

/** Notes the calls of `task` that were running and are not any more. */
export function noteSteps(task: string, entries: readonly AgentEntry[], now = Date.now()) {
  for (const entry of entries) {
    if (entry.type !== "tool") continue;
    const at = key(task, entry.id);
    if (liveTool(entry)) running.add(at);
    else if (running.delete(at)) finished.set(at, now);
  }
}

/** When the call `call` of `task` was seen to finish, if it was. */
export const stepDoneAt = (task: string, call: string): number | undefined => finished.get(key(task, call));

/** Test helper. */
export function resetStepTimes() {
  running.clear();
  finished.clear();
}
