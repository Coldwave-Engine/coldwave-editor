import { tx } from "@/platform/i18n";
import type { TooltipDetails } from "@/ui/Tooltip";
import type { EditorInput } from "@/workbench/contributions";
import { statusLabel } from "./model";
import { useAgents } from "./store";

export function sessionTooltip(input: EditorInput): TooltipDetails | undefined {
  const data = input.data as { task: string; title?: string };
  const state = useAgents.getState();
  const target = state.conversationTargets.get(data.task);
  if (!target) return undefined;
  const task = state.tasks.get(data.task);
  const snapshot = state.conversationSnapshots.get(data.task);
  const member = target.kind === "member";
  return {
    title: task?.title || data.title || target.id,
    badge: member ? tx("Virtual member") : tx("Task"),
    description: member ? snapshot?.subtitle : task ? tx(statusLabel(task.status)) : undefined,
    image: member ? snapshot?.avatarDataUrl : undefined,
  };
}
