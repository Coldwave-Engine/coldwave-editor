import { tx } from "@/platform/i18n";
import { agentContextText, type AgentExecutionRoute } from "@/workbench/agentContext";
import type { AgentConversationTarget } from "@/workbench/agentConversations";
import {
  CREW_AGENT,
  CREW_CHAT,
  crewOrigin,
  denied,
  identifier,
  invalid,
  row,
  text,
  type ChatBackend,
  type ChatScope,
} from "./chatProtocol";
import { sendMemberMessage } from "./memberMessage";
const context = (scope: ChatScope) => JSON.stringify([crewOrigin(), scope.root, scope.account]);

export function createCrewRoute(backend: ChatBackend, currentScope: () => ChatScope | undefined): AgentExecutionRoute {
  const authority = (root: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    const scope = currentScope();
    if (!scope || scope.root !== root || !backend.valid(scope)) throw denied();
    return scope;
  };
  return {
    id: "coldwave.crew.member",
    providerId: CREW_AGENT,
    label: tx("Local Crew"),
    conversation: { providerId: CREW_CHAT, kind: "member" },
    replaces: ["coldwave.crew.local"],
    supportsWorktree: false,
    supportsLocalAttachments: false,
    supportsLocalChanges: false,
    async configure(request) {
      const scope = authority(request.root, request.signal);
      const result = row(await backend.request(scope, { kind: "members", query: "" }, request.signal));
      const latest = authority(request.root, request.signal);
      if (context(latest) !== context(scope) || !Array.isArray(result.members) || result.members.length > 500)
        throw invalid();
      const members = result.members
        .map(row)
        .filter((member) => identifier(member.id) && member.can_message === true && member.status !== "archived");
      const changed = !!request.context && request.context !== context(scope);
      const selected =
        !changed && members.some((member) => member.id === request.values.memberId) ? request.values.memberId! : "";
      return {
        context: context(scope),
        values: { memberId: selected },
        ready: !!selected,
        fields: [
          {
            id: "memberId",
            label: tx("Crew member"),
            value: selected,
            options: [
              { value: "", label: tx("Choose a Crew member") },
              ...members.map((member) => ({
                value: String(member.id),
                label: text(member.name, 256) || text(member.handle, 256) || String(member.id),
              })),
            ],
          },
        ],
        notice: changed
          ? tx("Choose the Crew member again for your current account.")
          : tx("Messages join the selected member's shared inbox."),
      };
    },
    async start(request) {
      const scope = authority(request.root, request.signal),
        memberId = request.options?.memberId;
      if (request.optionsContext !== context(scope) || !identifier(memberId))
        throw new Error(tx("Choose the Crew member again for your current account."));
      if (request.references.some((reference) => reference.kind === "recipient"))
        throw new Error(tx("Choose one Crew member before sending."));
      const member = row(await backend.request(scope, { kind: "member", memberId }, request.signal));
      if (member.id !== memberId || member.can_message !== true || member.status === "archived") throw denied();
      if (context(authority(request.root, request.signal)) !== context(scope)) throw denied();
      const target: AgentConversationTarget = {
        providerId: CREW_CHAT,
        kind: "member",
        id: memberId,
        root: scope.root,
        account: scope.account,
        origin: crewOrigin(),
      };
      const message =
        request.text.trim() + agentContextText(request.references, request.requestId, "coldwave.crew.member");
      if (!message.trim() || new TextEncoder().encode(message).length > 16000)
        throw new Error(tx("Crew messages must contain 1 to 16000 UTF-8 bytes."));
      await request.onPending?.(target);
      authority(request.root, request.signal);
      await sendMemberMessage(backend, target, message, request.signal, request.requestId);
      return target;
    },
  };
}
