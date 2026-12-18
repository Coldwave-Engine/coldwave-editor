import { agentConversationId, type AgentConversationTarget } from "@/workbench/agentConversations";
import { tx } from "@/platform/i18n";
import { CrewChatError, denied, identifier, invalid, row, type ChatBackend } from "./chatProtocol";

export async function sendMemberMessage(
  backend: ChatBackend,
  target: AgentConversationTarget,
  value: string,
  signal: AbortSignal,
  requestId: string = crypto.randomUUID(),
) {
  if (!target.account || !identifier(target.id) || !identifier(requestId)) throw denied();
  const scope = { root: target.root, account: target.account },
    key = agentConversationId(target);
  signal.throwIfAborted();
  if (!backend.valid(scope)) throw denied();
  if (!value.trim() || new TextEncoder().encode(value).length > 16000)
    throw new Error(tx("Crew messages must contain 1 to 16000 UTF-8 bytes."));
  const previous = backend.attempt(key);
  if (previous && previous.text !== value)
    throw new Error(tx("Retry the original Crew message before sending edited text; its delivery is uncertain."));
  const attempt = previous ?? { text: value, clientId: requestId };
  // A closed or reloaded tab must retry the same idempotent inbox item.
  backend.saveAttempt(key, attempt);
  try {
    const receipt = row(await backend.request(scope, { kind: "send", memberId: target.id, ...attempt }, signal));
    signal.throwIfAborted();
    if (!backend.valid(scope)) throw denied();
    if (
      receipt.ok !== true ||
      !Number.isSafeInteger(receipt.item_id) ||
      Number(receipt.item_id) < 1 ||
      typeof receipt.duplicate !== "boolean"
    )
      throw invalid();
    backend.saveAttempt(key);
  } catch (failure) {
    if (!previous && failure instanceof CrewChatError && [400, 401, 403, 404, 413, 422].includes(failure.status))
      backend.saveAttempt(key);
    throw new Error(
      backend.attempt(key)
        ? tx("Crew did not confirm delivery. Retry the same message safely.")
        : failure instanceof Error
          ? failure.message
          : tx("Crew returned an invalid response."),
      { cause: failure },
    );
  }
}
