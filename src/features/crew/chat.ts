import { executeActionOrThrow, registerAction } from "@/platform/actions";
import { tx, useI18n } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { notifications, toolWindowService } from "@/workbench/contributions";
import { registerAgentExecutionRoute } from "@/workbench/agentContext";
import { registerAgentConversationProvider } from "@/workbench/agentConversations";
import { registerAgentSessionAccessProvider, type AgentSessionAccessState } from "@/workbench/agentSessionAccess";
import { createCrewRoute } from "./chatRoute";
import { createCrewTaskRoute, crewTaskDraftContext, seedCrewTaskDraft } from "./taskRoute";
import { createCrewConversations } from "./conversations";
import { crewChatSelection, nativeCrewChat, type CrewTaskDraft } from "./nativeChat";
import { crewSurface } from "./store";
import { CREW_AGENT, CREW_CHAT, crewOrigin, notConnected } from "./chatProtocol";

function handoffText(draft: CrewTaskDraft): string {
  if (draft.prompt.trim()) return draft.prompt;
  const source = draft.source;
  if (source?.kind === "gitlab")
    return tx("Work on GitLab issue #{issue}.").replace("{issue}", String(source.issueIid));
  if (source?.kind === "jira") return tx("Work on Jira issue {key}.").replace("{key}", source.jiraKey);
  if (source?.kind === "mr") return tx("Continue merge request {url}.").replace("{url}", source.mrUrl);
  return draft.prompt;
}

export function startCrewChat(openCrew: () => Promise<void>) {
  const lifetime = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined,
    opening = false,
    stamp = "",
    openedHandoff = "",
    reportedFailure = "";
  let access: AgentSessionAccessState = { status: "denied", message: "Open Crew" };
  const listeners = new Set<() => void>();
  const scope = () => {
    const root = useProject.getState().project?.root,
      account = crewSurface.state.getState().status.account;
    return root && account && nativeCrewChat.valid({ root, account }) ? { root, account } : undefined;
  };
  const open = async (pending: boolean) => {
    if (opening || !scope()) return;
    opening = true;
    let selected: Awaited<ReturnType<typeof crewChatSelection>> = null;
    let handoffOpened = false;
    try {
      selected = await crewChatSelection(pending, lifetime.signal);
      if (!selected || lifetime.signal.aborted || !nativeCrewChat.valid(selected)) return;
      const handoff =
        selected.kind === "member" ? "" : JSON.stringify([selected.root, selected.account, selected.handoffId]);
      if (!handoff || openedHandoff !== handoff) {
        if (selected.kind === "newTask") {
          const rollback = seedCrewTaskDraft(selected, selected.draft, selected.handoffId);
          try {
            await executeActionOrThrow("agents.newTaskWithContext", {
              text: handoffText(selected.draft),
              routeId: "coldwave.crew.task",
              freshDraft: true,
              optionsContext: crewTaskDraftContext(selected, selected.handoffId),
              root: selected.root,
            });
          } catch (error) {
            rollback();
            throw error;
          }
        } else {
          const task = selected.kind === "task";
          if (task) toolWindowService().show("agents", false);
          await executeActionOrThrow("agents.openConversation", {
            target: {
              providerId: CREW_CHAT,
              kind: task ? "task" : "member",
              id: task ? selected.taskId : selected.memberId,
              root: selected.root,
              account: selected.account,
              origin: crewOrigin(),
            },
            draft: task ? "" : (selected.draft ?? ""),
          });
        }
        openedHandoff = handoff;
      }
      handoffOpened = true;
      if (selected.kind === "newTask") {
        await nativeCrewChat.request(
          selected,
          { kind: "newTaskHandoffComplete", handoffId: selected.handoffId },
          lifetime.signal,
        );
      } else if (selected.kind === "task") {
        await nativeCrewChat.request(
          selected,
          { kind: "taskHandoffComplete", taskId: selected.taskId, handoffId: selected.handoffId },
          lifetime.signal,
        );
      } else if (selected.draft) {
        await nativeCrewChat.request(
          selected,
          { kind: "handoffComplete", memberId: selected.memberId, draft: selected.draft },
          lifetime.signal,
        );
      }
      reportedFailure = "";
    } catch (error) {
      if (!lifetime.signal.aborted && !pending) throw error;
      if (pending && (!selected || handoffOpened)) return;
      const failure = String(error);
      if (!lifetime.signal.aborted && failure !== reportedFailure) {
        reportedFailure = failure;
        notifications().notify({ level: "error", title: tx("Crew chat could not open. Try again.") });
      }
    } finally {
      opening = false;
    }
  };
  const poll = () => {
    if (lifetime.signal.aborted) return;
    void (scope() ? open(true) : Promise.resolve()).finally(() => {
      timer = setTimeout(poll, 1000);
    });
  };
  const sync = () => {
    const status = crewSurface.state.getState().status;
    if (status.state !== "ready") stamp = "";
    const selected = scope();
    const next: AgentSessionAccessState = selected
      ? { status: "allowed", identity: `${selected.root}:${selected.account}` }
      : {
          status: "denied",
          message: crewOrigin() ? tx("Connect Crew to view this chat and continue the conversation.") : notConnected(),
        };
    if (JSON.stringify(next) !== JSON.stringify(access)) {
      access = next;
      listeners.forEach((listener) => listener());
    }
    const label = tx("Open in editor chat"),
      nextStamp = selected ? JSON.stringify([selected, label]) : "";
    if (stamp === nextStamp) return;
    stamp = nextStamp;
    if (selected)
      void nativeCrewChat.request(selected, { kind: "controls", enabled: true, label }, lifetime.signal).catch(() => {
        stamp = "";
      });
  };
  const dispose = [
    registerAgentConversationProvider(createCrewConversations(nativeCrewChat)),
    registerAgentExecutionRoute(createCrewRoute(nativeCrewChat, scope)),
    registerAgentExecutionRoute(createCrewTaskRoute(nativeCrewChat, scope)),
    registerAgentSessionAccessProvider({
      id: CREW_CHAT,
      matches: (provider) => provider === CREW_AGENT,
      getSnapshot: () => access,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      async refresh() {
        if (await crewSurface.server()) {
          await crewSurface.open();
          await crewSurface.refresh();
        }
        sync();
        return access;
      },
      connect: openCrew,
    }),
    registerAction({
      id: "crew.openMemberChat",
      title: "Open Crew member in editor chat",
      category: "Crew",
      enabled: () => !!scope(),
      run: () => open(false),
    }),
    crewSurface.state.subscribe(sync),
    useProject.subscribe(sync),
    useRemote.subscribe(sync),
    useI18n.subscribe(sync),
  ];
  sync();
  poll();
  return () => {
    const selected = scope();
    if (selected)
      void nativeCrewChat
        .request(
          selected,
          { kind: "controls", enabled: false, label: tx("Open in editor chat") },
          new AbortController().signal,
        )
        .catch(() => {});
    lifetime.abort();
    clearTimeout(timer);
    dispose.reverse().forEach((off) => off());
  };
}
