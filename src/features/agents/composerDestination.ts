import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import {
  agentAcceptsLocalAttachments,
  agentExecutionRouteAvailable,
  resolveAgentContext,
  useAgentContext,
  type AgentContextReference,
} from "@/workbench/agentContext";
import { companyProviders, preferredCompanyProvider } from "./providerPolicy";
import { composerDraft, HOME, openHome, restoreComposerScope, updateComposer, updateDraft, useAgents } from "./store";

function compatibleRecipient(reference: AgentContextReference, routeId?: string): boolean {
  if (reference.kind !== "recipient") return true;
  const provider = useAgentContext.getState().providers.get(reference.providerId);
  // Preserve unresolved recipients so Send fails closed instead of becoming a model prompt.
  return !provider?.executionRouteId || provider.executionRouteId === routeId;
}

export function selectDraftExecutionRoute(id: string) {
  const { draft, providers } = useAgents.getState();
  const route = useAgentContext.getState().routes.get(id);
  if (id !== "__local__" && (!route || !agentExecutionRouteAvailable(route, providers)))
    throw new Error(tx("Execution route is unavailable"));
  const references = composerDraft(HOME).references?.filter((reference) => compatibleRecipient(reference, route?.id));
  updateDraft({
    routeId: route?.id ?? null,
    localProvider: !draft.routeId ? draft.provider : draft.localProvider,
    provider:
      route?.providerId ?? preferredCompanyProvider(companyProviders(providers), draft.localProvider ?? draft.provider),
    config: {},
    optionsContext: undefined,
  });
  updateComposer(HOME, { routeId: route?.id, references });
}

/** A destination change prepares a new draft; an existing conversation never changes scope. */
export async function openTaskWithComposerContext(taskId: string, routeId: string, projectRoot: string) {
  const project = useProject.getState().project;
  const remote = useRemote.getState().session;
  restoreComposerScope();
  const state = useAgents.getState();
  const target = state.conversationTargets.get(taskId);
  const task = state.tasks.get(taskId);
  if (!project || !task || (target && target.root !== project.root))
    throw new Error(tx("Context belongs to another project"));
  const roots = project.workspace?.projects ?? [project.root];
  if (!roots.includes(projectRoot)) throw new Error(tx("Context belongs to another project"));
  const route = useAgentContext.getState().routes.get(routeId);
  if (routeId !== "__local__" && (!route || !agentExecutionRouteAvailable(route, state.providers)))
    throw new Error(tx("Execution route is unavailable"));
  const source = composerDraft(taskId);
  const home = composerDraft(HOME);
  const contextRoot = route?.start ? project.root : projectRoot;
  const references = [
    ...new Map(
      [...(home.references ?? []), ...(source.references ?? [])].map((reference) => [
        JSON.stringify([reference.providerId, reference.id]),
        reference,
      ]),
    ).values(),
  ];
  const files = [...new Map([...home.files, ...source.files].map((file) => [file.path, file])).values()];
  const images = [...home.images, ...source.images.filter((image) => !home.images.includes(image))];
  const provider =
    route?.providerId ??
    preferredCompanyProvider(companyProviders(state.providers), state.draft.localProvider ?? state.draft.provider);
  if ((files.length || images.length) && !agentAcceptsLocalAttachments(provider, route?.id))
    throw new Error(tx("This destination does not accept local attachments. Your drafts are unchanged."));
  const text =
    !source.text || home.text.endsWith(source.text) ? home.text : [home.text, source.text].filter(Boolean).join("\n\n");
  if (text.length > 65536 || references.length > 16)
    throw new Error(tx("The combined draft is too large. Your drafts are unchanged."));
  const controller = new AbortController();
  const compatible = references.filter((reference) => compatibleRecipient(reference, route?.id));
  const resolved = await Promise.all(
    compatible.map((reference) =>
      reference.root === contextRoot
        ? reference
        : resolveAgentContext(reference, { root: contextRoot, routeId: route?.id, signal: controller.signal }),
    ),
  );
  if (
    useProject.getState().project !== project ||
    useRemote.getState().session !== remote ||
    useAgents.getState().composers.get(taskId) !== state.composers.get(taskId) ||
    useAgents.getState().composers.get(HOME) !== state.composers.get(HOME) ||
    useAgents.getState().tasks.get(taskId) !== task
  )
    throw new Error(tx("The draft changed. Try choosing the destination again."));
  if (resolved.some((reference) => reference.root !== contextRoot))
    throw new Error(tx("Context belongs to another project"));
  if (resolved.filter((reference) => reference.kind === "recipient").length > 1)
    throw new Error(tx("Choose one recipient"));
  if (
    route &&
    (useAgentContext.getState().routes.get(route.id) !== route ||
      !agentExecutionRouteAvailable(route, useAgents.getState().providers))
  )
    throw new Error(tx("Execution route is unavailable"));
  openHome();
  selectDraftExecutionRoute(routeId);
  updateDraft({ projectRoot, base: null });
  updateComposer(HOME, { text, files, images, references: resolved, routeId: route?.id, contextPending: false });
}
