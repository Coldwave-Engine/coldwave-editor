/**
 * Coding agents (Claude Code, Codex, Gemini CLI over ACP, run by `ide-agent`): the
 * Agents tool window lists tasks by what they need from the user, a task opens as an
 * editor tab (its changed files in a Changes tab beside it), and New Task is an editor page.
 */
import { executeAction, registerActions } from "@/platform/actions";
import { auxiliaryWindow } from "@/platform/auxWindow";
import { tx } from "@/platform/i18n";
import { clearContext, setContext } from "@/platform/context";
import { onWorkflowSettingsChange, workflowSettings } from "@/platform/workflowSettings";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { isVirtualUri } from "@/platform/virtualDocs";
import { lazyComponent, lazyWhen } from "@/ui";
import { registerAgentContextDraftAppender } from "@/workbench/agentContext";
import {
  maybeEditorService,
  registerAgentContextSource,
  registerEditorDropHandler,
  registerEditorKind,
  registerMenuGroup,
  registerMenuSlotItem,
  registerOverlay,
  registerStatusItem,
  registerToolWindow,
  toolWindowService,
} from "@/workbench/contributions";
import { createElement } from "react";
import { AgentsStatus } from "./AgentsStatus";
import { cycleFocusedEffort } from "./effortFocus";
import { clearAgentTabFontZoom } from "./fontZoom";
import { activateSettingsPages } from "./settingsPages";
import {
  CHANGES_KIND,
  HOME_KIND,
  MCP_PAGE,
  REGISTRY_PAGE,
  SESSION_KIND,
  TASK_DRAG,
  TOOL_WINDOW,
  providerIcon,
} from "./model";
import { sendPaths, sendSelection, trackEditorCopies } from "./references";
import { replyActions } from "./replyActions";
import { copyAgentReferenceActions, registerCopyAgentReference } from "./copyReference";
import { diagnoseTestFailure, isTestFailure } from "./testFailure";
import { focusedSession, inputSession } from "./sessionFocus";
import { sessionTooltip } from "./sessionTooltip";
import {
  closeActiveTask,
  closeAndNewTask,
  connect,
  disconnect,
  openConversation,
  openHomeWithContext,
  openNewTask,
  queueHomeWithContext,
  refreshModels,
  refreshProviders,
  refreshTaskModels,
  releaseClosedTaskCache,
  restorePreviousHomeDraft,
  trackPromptHistory,
  useAgents,
} from "./store";
import { taskActions, useAgentsHeaderMenu, useConversationTitleMenu } from "./taskActions";
import { TaskStatusMark } from "./TaskStatusMark";
import { copyImageAction } from "./imageActions";
import { activateTaskWindows, moveTaskToWindow, prepareTaskWindowInput, taskTabClosed } from "./taskWindows";

export { activateSettingsPages } from "./settingsPages";

function trackAgentButtonSetting(): () => void {
  setContext("commitAgentButton", workflowSettings().vcs.commit.agentButton);
  const stop = onWorkflowSettingsChange(
    (s) => s.vcs.commit.agentButton,
    (on) => setContext("commitAgentButton", on),
  );
  return () => {
    stop();
    clearContext("commitAgentButton");
  };
}

/** A lightweight editor window has agents only once it shows a conversation. */
const agentsHere = () => !auxiliaryWindow() || useAgents.getState().loaded;

export function activate(): () => void {
  let syncRevision = 0;
  const sync = (root: string | null | undefined) => {
    syncRevision++;
    disconnect();
    if (root) void connect().catch((e: unknown) => console.warn("agents unavailable", e));
  };
  sync(useProject.getState().project?.root);
  const disposers = [
    activateTaskWindows(),
    trackPromptHistory(),
    activateSettingsPages(),
    registerAgentContextDraftAppender((request) => openHomeWithContext({ ...request, appendToDraft: true })),
    registerActions([
      {
        id: "agents.openConversation",
        title: "Open Agent Task",
        category: "Agents",
        hidden: true,
        run: ({ arg }) => openConversation(arg),
      },
    ]),
    trackEditorCopies(),
    registerActions(copyAgentReferenceActions),
    registerCopyAgentReference(),
    registerAgentContextSource({
      id: "changes",
      title: "Changes",
      description: "Files with uncommitted changes",
      icon: "diff",
      resolve: async () => {
        const changed = await call(commands.vcsStatus());
        return changed.length ? { kind: "files", paths: changed.map((f) => f.path) } : null;
      },
    }),
    // The performance harness (`perf/`): long conversations to switch between and scroll.
    import.meta.env.DEV || import.meta.env.MODE === "perf"
      ? registerActions([
          {
            id: "agents.openSampleConversations",
            title: "Open Sample Conversations",
            category: "Agents",
            hidden: true,
            run: async ({ arg }) => {
              const { tasks = 2, turns = 150 } = (arg ?? {}) as { tasks?: number; turns?: number };
              const { openSampleConversations } = await import("./sampleConversation");
              openSampleConversations(tasks, turns);
            },
          },
        ])
      : () => {},
    useProject.subscribe((s, prev) => {
      if (s.project !== prev.project) sync(s.project?.root);
      else if (s.settings?.agents?.newTaskApprovals !== prev.settings?.agents?.newTaskApprovals && s.project?.root)
        void refreshProviders();
    }),
    useRemote.subscribe((s, prev) => {
      if (s.session === prev.session) return;
      const revision = ++syncRevision;
      disconnect();
      // Remote routing is installed after the session changes. Project opens
      // reconnect when their replacement project snapshot arrives.
      queueMicrotask(() => {
        const { project, opening } = useProject.getState();
        if (revision === syncRevision && !opening) sync(project?.root);
      });
    }),
    registerToolWindow({
      id: TOOL_WINDOW,
      title: "Agents",
      icon: "toolwindow-agents",
      anchor: "right",
      order: 0.5,
      component: lazyComponent(() => import("./AgentsView").then((m) => m.AgentsView), { prefetch: true }),
      headerMenu: useAgentsHeaderMenu,
      plainTitle: true,
      titleMenu: useConversationTitleMenu,
      headerActions: lazyComponent(() => import("./AgentsView").then((m) => m.AgentsHeaderActions)),
      useBadge: () => {
        const n = useAgents(
          (s) => [...s.tasks.values()].filter((t) => t.status === "needsInput" || s.unread.has(t.id)).length,
        );
        return n || null;
      },
    }),
    registerToolWindow({
      id: "agent-sessions",
      title: "Sessions",
      icon: "history",
      anchor: "right",
      order: 0.6,
      component: lazyComponent(() => import("./SessionsView").then((m) => m.SessionsView)),
    }),
    registerOverlay({
      id: "agents.importSessions",
      component: lazyWhen(
        () => useAgents((s) => s.importOpen),
        () => import("./ImportSessionsDialog").then((m) => m.ImportSessionsOverlay),
      ),
    }),
    registerEditorKind({
      kind: SESSION_KIND,
      component: lazyComponent(() => import("./SessionEditor").then((m) => m.SessionEditor), { prefetch: true }),
      title: (input) => {
        const data = input.data as { task: string; title?: string };
        return useAgents.getState().tasks.get(data.task)?.title ?? data.title ?? "Agent Task";
      },
      icon: (input) => {
        const task = useAgents.getState().tasks.get((input.data as { task: string }).task);
        return task ? providerIcon(task.provider) : "toolwindow-agents";
      },
      iconImage: (input) =>
        useAgents.getState().conversationSnapshots.get((input.data as { task: string }).task)?.avatarDataUrl,
      tooltip: sessionTooltip,
      // Busy / done marker in the tab's trailing slot (#2233).
      trailing: (input) => createElement(TaskStatusMark, { task: (input.data as { task: string }).task }),
      // Tabs of tasks deleted meanwhile are closed when the tasks load (`connect`).
      restorable: true,
      canNavigate: (input, open) => {
        if (open) return true;
        const task = (input.data as { task?: string } | undefined)?.task;
        if (!task) return false;
        const s = useAgents.getState();
        return !s.loaded || s.tasks.has(task);
      },
      onTabClose: (tabId) => clearAgentTabFontZoom(tabId),
      prepareWindowInput: prepareTaskWindowInput,
      onClose: (input) => {
        const task = (input.data as { task?: string } | undefined)?.task;
        if (!task) return;
        releaseClosedTaskCache(task);
        taskTabClosed(task);
      },
      ...(auxiliaryWindow()
        ? {}
        : { openInWindow: (input) => moveTaskToWindow((input.data as { task: string }).task) }),
      // Rebuilding a long conversation on every switch back is slow.
      keepAlive: true,
    }),
    registerEditorKind({
      kind: CHANGES_KIND,
      component: lazyComponent(() => import("./session/ChangesTab").then((m) => m.ChangesTab)),
      title: (input) => {
        const title = useAgents.getState().tasks.get((input.data as { task: string }).task)?.title;
        return title ? tx("Changes: {task}").replace("{task}", title) : tx("Changes");
      },
      icon: () => "diff",
      restorable: true,
      canNavigate: (input, open) => {
        if (open) return true;
        const task = (input.data as { task?: string } | undefined)?.task;
        if (!task) return false;
        const s = useAgents.getState();
        return !s.loaded || s.tasks.has(task);
      },
      onClose: (input) => releaseClosedTaskCache((input.data as { task: string }).task),
    }),
    registerEditorKind({
      kind: HOME_KIND,
      component: lazyComponent(() => import("./HomeEditor").then((m) => m.HomeEditor), { prefetch: true }),
      title: () => "New Agent Task",
      icon: (input) => {
        const task = useAgents.getState().tasks.get((input.data as { task: string }).task);
        return task ? providerIcon(task.provider) : "toolwindow-agents";
      },
      onTabClose: (tabId) => clearAgentTabFontZoom(tabId),
      restorable: true,
      // Mounting it again on every switch rebuilds the composer and refetches the agent, models and branches.
      keepAlive: true,
    }),
    // An explicit editor drop sets the placement for subsequent sessions too.
    registerEditorDropHandler({
      accepts: (type) => type === TASK_DRAG,
      drop: ({ payload }) => void executeAction("agents.openTaskInEditor", payload),
    }),
    // The button above the commit message (the Commit tool window and dialog), unless turned off.
    trackAgentButtonSetting(),
    registerMenuSlotItem("commitMessage", {
      action: "agents.generateCommitMessage",
      label: "Generate Commit Message with Agent",
      icon: "toolwindow-agents",
      when: "projectOpen && vcsAvailable && commitAgentButton",
    }),
    registerStatusItem({ id: "agents.status", align: "right", priority: 3, title: "Agents", component: AgentsStatus }),
    registerMenuGroup({
      id: "agents.send",
      menus: ["editor", "editorTab", "projectView"],
      order: 80,
      items: (menu, { paths, dirs }) =>
        paths.length && !paths.some(isVirtualUri) && agentsHere()
          ? [
              {
                kind: "action",
                action: "agents.sendToAgent",
                // The editor sends its selection; a tab or the Project view sends the files.
                arg: menu === "editor" ? undefined : paths.map((p, i) => (dirs?.[i] ? `${p}/` : p)),
              },
            ]
          : [],
    }),
    registerActions([
      {
        id: "agents.moveToNewWindow",
        title: "Open in New Window",
        category: "Agents",
        when: "projectOpen",
        enabled: ({ arg }) =>
          !auxiliaryWindow() &&
          (typeof arg === "string" ||
            maybeEditorService()?.activeInput?.()?.kind === SESSION_KIND ||
            !!useAgents.getState().docked),
        run: async ({ arg }) => {
          const input = maybeEditorService()?.activeInput?.();
          const task =
            typeof arg === "string"
              ? arg
              : input?.kind === SESSION_KIND
                ? (input.data as { task: string }).task
                : useAgents.getState().docked;
          if (task) await moveTaskToWindow(task);
        },
      },
      ...taskActions,
      ...replyActions,
      copyImageAction,
      {
        id: "agents.findInConversation",
        title: "Find in Conversation",
        category: "Agents",
        icon: "search",
        when: "agentSessionFocus",
        run: () => focusedSession()?.openFind(),
      },
      {
        id: "agents.focusInput",
        title: "Focus Agent Input",
        description:
          "Focuses the message input of the current agent task, or of the one on screen when focus is elsewhere and no panel claims the shortcut, without moving the caret.",
        category: "Agents",
        when: "agentInputAvailable",
        // In a task view it wins over the editor's Go to Line; elsewhere it yields wherever that applies.
        keyWhen: "!popupOpen && (agentSessionFocus || !(textEditorActive && (editorFocus || !toolWindowFocus)))",
        run: () => inputSession()?.focusInput?.(),
      },
      {
        id: "agents.cycleEffort",
        title: "Cycle Agent Effort",
        description: "Cycles the current model's supported effort levels without changing the message.",
        category: "Agents",
        when: "agentEffortAvailable",
        keyWhen: "agentEffortAvailable && !popupOpen",
        run: cycleFocusedEffort,
      },
      {
        id: "agents.newTask",
        title: "New Agent Task",
        description: "Opens the New Task page; a string `arg` pre-fills the task description.",
        category: "Agents",
        icon: "plus",
        when: "projectOpen",
        keywords: ["agent", "claude", "codex", "gemini", "ai"],
        run: ({ arg }) => openNewTask(typeof arg === "string" ? arg : undefined),
      },
      {
        id: "agents.restorePreviousDraft",
        title: "Restore previous draft",
        category: "Agents",
        when: "projectOpen",
        enabled: () => !!useAgents.getState().previousDraft,
        run: () => restorePreviousHomeDraft(),
      },
      {
        id: "agents.newTaskWithContext",
        title: "New Agent Task with Context",
        category: "Agents",
        when: "projectOpen",
        hidden: true,
        run: ({ arg }) => queueHomeWithContext(arg),
      },
      {
        id: "agents.refreshModels",
        title: "Refresh models",
        category: "Agents",
        when: "projectOpen",
        run: ({ arg }) => {
          if (typeof arg === "string") return refreshTaskModels(arg);
          if (arg === null) return refreshModels(); // Explicitly invoked by the New Task picker.
          const { sessionLocation, docked, homeOpen } = useAgents.getState();
          if (sessionLocation === "toolWindow" && (homeOpen || docked) && toolWindowService().isVisible(TOOL_WINDOW)) {
            return !homeOpen && docked ? refreshTaskModels(docked) : refreshModels();
          }
          const active = maybeEditorService()?.activeInput?.();
          if (active?.kind === SESSION_KIND) {
            const data = active.data;
            if (data && typeof data === "object" && "task" in data && typeof data.task === "string")
              return refreshTaskModels(data.task);
            return;
          }
          return refreshModels();
        },
      },
      {
        id: "agents.closeTask",
        title: "Close Agent Task",
        description: "Closes the agent task tab in the editor; the task keeps running in the Agents tool window.",
        category: "Agents",
        when: "projectOpen",
        keywords: ["agent", "tab"],
        run: async () => {
          await closeActiveTask();
        },
      },
      {
        id: "agents.closeAndNewTask",
        title: "Close and New Agent Task",
        description: "Closes the agent task tab in the editor, then opens the New Task page.",
        category: "Agents",
        when: "projectOpen",
        keywords: ["agent", "tab"],
        run: () => closeAndNewTask(),
      },
      {
        id: "agents.addAgent",
        title: "More Agents…",
        description: "Install, update, or remove agents from the ACP Registry.",
        category: "Agents",
        icon: "plugin",
        keywords: ["agent", "acp", "registry", "install", "update"],
        run: () => void executeAction("file.settings", REGISTRY_PAGE),
      },
      {
        id: "agents.mcpServers",
        title: "MCP Connections…",
        description: "Configure the MCP servers that agents can use.",
        category: "Agents",
        icon: "settings",
        keywords: ["mcp", "model context protocol", "servers", "tools", "agent", "External MCP Servers"],
        run: () => void executeAction("file.settings", MCP_PAGE),
      },
      {
        id: "agents.sendToAgent",
        title: "Send to Agent",
        description:
          "Adds the editor selection (or the file) as an @ reference to the agent message typed last; a string[] `arg` sends those paths.",
        category: "Agents",
        icon: "toolwindow-agents",
        when: "projectOpen",
        keywords: ["agent", "chat", "context", "reference", "selection"],
        enabled: agentsHere,
        run: ({ arg }) => {
          if (Array.isArray(arg)) sendPaths(arg.filter((p): p is string => typeof p === "string"));
          else sendSelection();
        },
      },
      {
        id: "agents.sessions",
        title: "Sessions",
        category: "Agents",
        icon: "history",
        when: "projectOpen",
        keywords: ["session", "resume", "continue", "codex", "cursor", "opencode"],
        run: () => toolWindowService().show("agent-sessions", true),
      },
      {
        id: "agents.diagnoseTestFailure",
        title: "Diagnose with Agent",
        description:
          "Adds a failed test's name, source location, expected and actual values and output to the agent message typed last, to review and send.",
        category: "Agents",
        icon: "toolwindow-agents",
        when: "projectOpen",
        keywords: ["agent", "test", "failure", "diagnose", "explain", "fix"],
        // Run from the test tree, which passes the failure.
        hidden: true,
        enabled: ({ arg }) => isTestFailure(arg),
        run: ({ arg }) => {
          if (isTestFailure(arg)) diagnoseTestFailure(arg);
        },
      },
      {
        id: "agents.generateCommitMessage",
        title: "Generate Commit Message with Agent",
        description:
          "Has the coding agent you work with review the changes about to be committed and write the commit message.",
        category: "Agents",
        icon: "toolwindow-agents",
        when: "projectOpen && vcsAvailable",
        keywords: ["agent", "commit", "message", "ai", "copilot", "generate"],
        indicatesRunning: true,
        run: async () => {
          const { generateCommitMessage } = await import("./commitMessage");
          await generateCommitMessage();
        },
      },
      {
        id: "agents.showToolWindow",
        title: "Agents",
        category: "Agents",
        icon: "toolwindow-agents",
        when: "projectOpen",
        keywords: ["agent", "tasks"],
        run: () => toolWindowService().show(TOOL_WINDOW, true),
      },
    ]),
  ];
  return () => {
    syncRevision++;
    disposers.reverse().forEach((d) => d());
    disconnect();
  };
}
