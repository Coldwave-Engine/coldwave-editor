import { useEffect, useRef } from "react";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { Button, EmptyState } from "@/ui";
import { useEditorShown } from "@/workbench/contributions";
import type { AgentSessionReplacementProps } from "@/workbench/agentSessionReplacements";
import type { AgentConversationTarget } from "@/workbench/agentConversations";
import { crewOrigin } from "./chatProtocol";

export function legacyCrewPath(target?: AgentConversationTarget): string | undefined {
  if (target?.providerId !== "coldwave.crew" || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,179}$/.test(target.id)) return;
  if (target.origin && target.origin !== crewOrigin()) return;
  return `/${target.kind === "member" ? "crew" : "tasks"}/${encodeURIComponent(target.id)}`;
}
export function LegacyCrewSession({ input, target }: AgentSessionReplacementProps) {
  const shown = useEditorShown();
  const opened = useRef(false);
  const path = legacyCrewPath(target);
  useEffect(() => {
    if (!shown || !path || opened.current) return;
    opened.current = true;
    void executeAction("crew.open", path).catch(() => {
      opened.current = false;
    });
  }, [shown, path, input.key]);
  return (
    <EmptyState
      title="Continue in Crew"
      actions={<Button onClick={() => void executeAction("crew.open", path)}>{tx("Open Crew")}</Button>}
    >
      {tx("This saved Crew conversation is kept here. Continue your work in Crew.")}
    </EmptyState>
  );
}
