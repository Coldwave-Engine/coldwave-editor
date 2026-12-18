import {
  registerAgentContextProvider,
  registerAgentExecutionRoute,
  type AgentContextCandidate,
  type AgentContextReference,
  type AgentContextRequest,
  type AgentReviewRequest,
  type AgentExecutionRoute,
} from "@/workbench/agentContext";
import { useI18n } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { executeAction } from "@/platform/actions";
import { useRemote } from "@/platform/remote";
import { isAgentConversationTarget, registerAgentConversationProvider } from "@/workbench/agentConversations";
import { createPluginConversationProvider } from "./pluginConversations";
import { pluginsBackend } from "./backend";
import { defineUiPoint } from "./projection";

interface ContextDecl {
  id: string;
  label: string;
  triggers: ("@" | "#")[];
  searchCommand: string;
  resolveCommand: string;
  submitCommand?: string;
  conversationCommand?: string;
}
const validRoot = (root: string) => {
  const project = useProject.getState().project;
  return !!project && (project.root === root || !!project.workspace?.projects.includes(root));
};
async function invoke<T>(pluginId: string, command: string, arg: unknown, request: AgentContextRequest): Promise<T> {
  request.signal.throwIfAborted();
  if (!validRoot(request.root)) throw new Error("Project changed");
  const result = await pluginsBackend().runCommand(
    pluginId,
    command,
    JSON.stringify({ ...(arg as object), root: request.root }),
    null,
    [],
    undefined,
    undefined,
    request.signal,
  );
  request.signal.throwIfAborted();
  if (!validRoot(request.root)) throw new Error("Project changed");
  if (result === null || result.length > 256 * 1024) throw new Error("Invalid context response");
  return JSON.parse(result) as T;
}
export function defineAgentContextPoints(): () => void {
  const dispose = [
    defineUiPoint<ContextDecl>("agentContextProviders", {
      project: ({ pluginId, decl }) => {
        const lifetime = new AbortController();
        const disposeConversation = decl.conversationCommand
          ? registerAgentConversationProvider(
              createPluginConversationProvider({
                pluginId,
                id: decl.id,
                label: decl.label,
                command: decl.conversationCommand,
                signal: lifetime.signal,
              }),
            )
          : () => {};
        const disposeContext = registerAgentContextProvider({
          id: decl.id,
          label: decl.label,
          triggers: decl.triggers,
          ...(decl.submitCommand
            ? {
                submit: async (request: AgentReviewRequest) => {
                  const remote = useRemote.getState().session;
                  lifetime.signal.throwIfAborted();
                  const result = await invoke<{ accepted: boolean; conversation?: unknown }>(
                    pluginId,
                    decl.submitCommand!,
                    {
                      id: request.id,
                      text: request.text,
                      requestId: request.requestId,
                      ...(decl.conversationCommand ? { locale: useI18n.getState().locale } : {}),
                    },
                    request,
                  );
                  if (result?.accepted !== true) throw new Error("Invalid context response");
                  lifetime.signal.throwIfAborted();
                  if (useRemote.getState().session !== remote) throw new Error("Project changed");
                  if (decl.conversationCommand) {
                    const target = result.conversation;
                    if (
                      !isAgentConversationTarget(target) ||
                      target.providerId !== decl.id ||
                      target.root !== request.root ||
                      target.kind !== "task" ||
                      target.id.length > 256 ||
                      target.origin ||
                      target.account
                    )
                      throw new Error("Invalid context response");
                    await executeAction("agents.openConversation", target);
                    request.signal.throwIfAborted();
                  }
                },
              }
            : {}),
          search: (query, request) => invoke<AgentContextCandidate[]>(pluginId, decl.searchCommand, { query }, request),
          resolve: (id, request) =>
            invoke<Omit<AgentContextReference, "providerId" | "root">>(pluginId, decl.resolveCommand, { id }, request),
        });
        return () => {
          lifetime.abort();
          disposeContext();
          disposeConversation();
        };
      },
    }),
    defineUiPoint<AgentExecutionRoute>("agentExecutionRoutes", {
      project: ({ decl }) => registerAgentExecutionRoute(decl),
    }),
  ];
  return () => dispose.forEach((off) => off());
}
