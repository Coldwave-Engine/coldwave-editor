/**
 * An agent's balloon in a game window ("Waiting for your answer · Open"). Upstream's agents
 * feature puts it up, sticky, when a task needs the person, and takes it down only when it is
 * closed (features/agents/store.ts, notifyAttention). In a game window it goes when what it
 * said stops being so: the question answered or the turn over. And it is not drawn at all
 * over the column that shows that conversation, whose head already says "Needs you" and whose
 * card asks the question, beside the composer the balloon would lie on.
 */
import { useAgents } from "@/features/agents/store";
import { toolWindowService } from "@/workbench/contributions";
import { expireNotification, useNotifications } from "@/workbench/notificationStore";
import { useStudioLayout } from "./layout";
import { AGENTS_WINDOW } from "./model";

/** The key upstream gives a task's balloon, and the words of the one that waits for an answer. */
const KEY = "agent:";
const WAITS = "Waiting for your answer";

function look(): void {
  if (useStudioLayout.getState().layout === null) return;
  const { tasks, docked, homeOpen } = useAgents.getState();
  const balloons = useNotifications.getState().items.filter((n) => n.balloon && n.key?.startsWith(KEY));
  for (const { key, body } of balloons) {
    const id = key!.slice(KEY.length);
    const inColumn = !homeOpen && docked === id && toolWindowService().isVisible(AGENTS_WINDOW);
    const answered = body === WAITS && tasks.get(id)?.status !== "needsInput";
    if (inColumn || answered) expireNotification(key!);
  }
}

/** Keeps agents' balloons in a game window to what is still so. Returns the way to stop. */
export function installAgentBalloons(): () => void {
  const off = [useNotifications.subscribe(look), useAgents.subscribe(look), useStudioLayout.subscribe(look)];
  return () => off.forEach((stop) => stop());
}
