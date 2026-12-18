export type { CrewTaskDraft } from "@/bindings";
import { tx } from "@/platform/i18n";
import { commands, call, nextRequestId } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { crewSurface } from "./store";
import { CrewChatError, identifier, row, type Attempt, type ChatBackend, type ChatSelection } from "./chatProtocol";

async function cancellable<T>(signal: AbortSignal, invoke: (request: number) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const request = nextRequestId();
  const cancel = () => {
    void commands.cancelRequest(request).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const value = await invoke(request);
    signal.throwIfAborted();
    return value;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
const attemptKey = (key: string) => `crew.chat.pending:${key}`;
export const nativeCrewChat: ChatBackend = {
  async request(scope, operation, signal) {
    const response = await cancellable(signal, (request) => call(commands.crewChatRequest(scope, operation, request)));
    if (response.status !== 200) throw new CrewChatError(response.status);
    return response.body;
  },
  valid(scope) {
    const project = useProject.getState().project,
      status = crewSurface.state.getState().status;
    return (
      !!project?.trusted &&
      project.root === scope.root &&
      !useRemote.getState().session &&
      status.state === "ready" &&
      status.account === scope.account
    );
  },
  owner: () => useProject.getState().project,
  subscribe(listener) {
    const stop = [crewSurface.state.subscribe(listener), useProject.subscribe(listener), useRemote.subscribe(listener)];
    return () => stop.forEach((off) => off());
  },
  attempt(key) {
    const value = localStorage.getItem(attemptKey(key));
    if (!value) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error(tx("The saved Crew message could not be recovered."));
    }
    const attempt = row(parsed);
    if (
      typeof attempt.text !== "string" ||
      new TextEncoder().encode(attempt.text).length > 16000 ||
      !identifier(attempt.clientId)
    )
      throw new Error(tx("The saved Crew message could not be recovered."));
    return attempt as Attempt;
  },
  saveAttempt(key, attempt) {
    if (attempt) localStorage.setItem(attemptKey(key), JSON.stringify(attempt));
    else localStorage.removeItem(attemptKey(key));
  },
};
export async function crewChatSelection(pending: boolean, signal: AbortSignal): Promise<ChatSelection | null> {
  const value = await cancellable(signal, (request) => call(commands.crewChatSelection(pending, request)));
  if (!value) return null;
  if (
    !nativeCrewChat.valid(value) ||
    (value.kind === "member"
      ? !identifier(value.memberId)
      : !identifier(value.handoffId) || (value.kind === "task" && !identifier(value.taskId)))
  )
    throw new CrewChatError(401);
  return value;
}
