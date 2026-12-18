import { tx } from "@/platform/i18n";
import { agentConversationId, type AgentConversationTarget } from "@/workbench/agentConversations";
import { CrewChatError, denied, invalid, row, type ChatBackend, type ChatOperation } from "./chatProtocol";

export const uncertainTaskMessage = () =>
  tx("Crew did not confirm delivery. Check the task in Crew before sending again.");

/** Task messages have no idempotency key. Persist uncertainty across tab/app restarts. */
export async function writeTaskMessage(
  backend: ChatBackend,
  target: AgentConversationTarget,
  operation: ChatOperation,
  description: string,
  signal: AbortSignal,
) {
  const key = agentConversationId(target),
    scope = { root: target.root, account: target.account! };
  signal.throwIfAborted();
  if (!target.account || !backend.valid(scope)) throw denied();
  if (backend.attempt(key)) throw new Error(uncertainTaskMessage());
  if (!description.trim() || new TextEncoder().encode(description).length > 16000)
    throw new Error(tx("Crew messages must contain 1 to 16000 UTF-8 bytes."));
  backend.saveAttempt(key, { text: description, clientId: crypto.randomUUID() });
  let received = false;
  try {
    const receipt = row(await backend.request(scope, operation, signal));
    received = true;
    signal.throwIfAborted();
    if (!backend.valid(scope)) throw denied();
    if (receipt.ok !== true) throw invalid();
    backend.saveAttempt(key);
  } catch (failure) {
    if (!received && failure instanceof CrewChatError && [400, 401, 403, 404, 409, 413, 422].includes(failure.status))
      backend.saveAttempt(key);
    throw new Error(
      backend.attempt(key)
        ? uncertainTaskMessage()
        : failure instanceof Error
          ? failure.message
          : tx("Crew returned an invalid response."),
      { cause: failure },
    );
  }
}
