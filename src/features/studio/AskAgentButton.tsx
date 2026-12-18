/**
 * "Ask the agent" beside a detection's own tools: one quiet button, the same everywhere, that
 * puts the ask and what it is about in the conversation's composer (askAgent.ts). It is the
 * second of two equal paths: the manual tools beside it solve the same thing by hand.
 */
import clsx from "clsx";
import { useAgents } from "@/features/agents/store";
import { providerName } from "@/features/agents/session/shared";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import type { AskAbout } from "./askAgent";

/** `className` replaces the kit's quiet button, to sit among a card's own buttons in their look. */
export function AskAgentButton({ about, className }: { about: AskAbout; className?: string }) {
  const tx = useTx();
  // Named for the agent of the open conversation, as its head names it; "the agent" with none.
  const who = useAgents((s) => {
    const task = s.docked ? s.tasks.get(s.docked) : undefined;
    return task ? providerName(task.provider) : null;
  });
  return (
    <button
      type="button"
      className={className ?? clsx(kit.btn, kit.quiet)}
      title={tx("Puts this in the conversation's composer, with what it is about; nothing is sent until you send it")}
      onClick={() => void executeAction("studio.agent.ask", about)}
    >
      {who ? tx`Ask ${who}` : tx("Ask the agent")}
    </button>
  );
}
