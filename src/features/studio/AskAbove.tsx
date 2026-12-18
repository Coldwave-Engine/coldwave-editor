/**
 * The open conversation's permission ask, as the conversation's own card above the trial's rows
 * (agents frame 3): the frame draws every ask in the conversation, one after the other, and the
 * composer's tray holds nothing between the trial bar and the composer. A question is drawn in
 * the conversation already; a form, or an ask in a plain window, stays upstream's.
 */
import { AskCard, fitsAskCard } from "@/features/agents/session/AskCard";
import type { PermissionEntry } from "@/features/agents/permission";
import { useAgents } from "@/features/agents/store";

export function AskAbove() {
  const task = useAgents((s) => (s.homeOpen || !s.docked ? null : (s.tasks.get(s.docked) ?? null)));
  const ask = useAgents((s) =>
    task
      ? s.entries
          .get(task.id)
          ?.find((e): e is PermissionEntry => e.type === "permission" && !e.questions?.length && fitsAskCard(e))
      : undefined,
  );
  return task && ask ? <AskCard task={task} entry={ask} /> : null;
}
