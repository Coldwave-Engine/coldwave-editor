import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentTask } from "@/bindings";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { executeActionOrThrow, registerAction } from "@/platform/actions";
import {
  agentConversationId,
  registerAgentConversationProvider,
  type AgentConversationTarget,
} from "@/workbench/agentConversations";
import { AgentsView } from "./AgentsView";
import { SessionEditor } from "./SessionEditor";
import { sessionKey } from "./model";
import { composerDraft, disconnect, openConversation, updateComposer, useAgents } from "./store";
const editor = vi.hoisted(() => ({ open: vi.fn(async (_input: unknown) => {}) }));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => ({ openInput: editor.open }),
  maybeEditorService: () => ({ activeInput: () => null }),
}));
const target: AgentConversationTarget = {
  providerId: "crew.native",
  kind: "member",
  id: "merlin",
  root: "/project",
  account: "alice",
  origin: "https://crew.example",
};
const id = agentConversationId(target);
const stops: Array<() => void> = [];
beforeEach(() => {
  vi.clearAllMocks();
  disconnect();
  localStorage.clear();
  useRemote.setState({ session: null });
  useProject.setState({
    project: { root: "/project", name: "Project", isGit: false, trusted: true } as never,
    settings: null,
  });
  useAgents.setState({
    loaded: true,
    providers: [],
    sessionLocation: "editor",
    error: null,
    organize: { groups: [], groupOf: {}, pinned: [] },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  stops
    .splice(0)
    .reverse()
    .forEach((stop) => stop());
  disconnect();
});
it("opens the handed-off member in Agents, preserves drafts and refocuses one row after close/reopen", async () => {
  const send = vi.fn(async () => {});
  const task: AgentTask = {
    id,
    title: "Merlin",
    provider: "crew-native",
    status: "ready",
    model: null,
    isolation: "local",
    cwd: "/project",
    projectRoot: "/project",
    branch: null,
    base: null,
    baseCommit: null,
    error: null,
    createdMs: Date.now(),
    updatedMs: Date.now(),
    config: [],
    commands: [],
    usage: null,
    queue: [],
  };
  stops.push(
    registerAgentConversationProvider({
      id: "crew.native",
      agentProviderId: "crew-native",
      label: "Crew",
      async open(_target, _id, publish) {
        publish({ task, entries: [{ type: "agent", text: "Member activity" }], canSend: true });
        return { send, respond: async () => {}, reload: async () => {}, close() {} };
      },
    }),
    registerAction({
      id: "agents.openConversation",
      title: "Open Agent Task",
      run: ({ arg }) => openConversation(arg),
    }),
  );
  updateComposer(id, { text: "existing IDE draft" });
  const handoff = { target, draft: "native unsent draft" };
  await act(() => executeActionOrThrow("agents.openConversation", handoff));
  expect(composerDraft(id).text).toBe("existing IDE draft\n\nnative unsent draft");
  const view = render(
    <SessionEditor input={{ kind: "agent-session", key: sessionKey(id), data: { task: id, conversation: target } }} />,
  );
  await screen.findByText("Member activity");
  render(<AgentsView />);
  const tree = within(screen.getByRole("tree", { name: "Agent tasks" }));
  expect(tree.getAllByText("Merlin")).toHaveLength(1);
  expect(tree.getByText("Ready to Review")).toBeInTheDocument();
  await act(() => executeActionOrThrow("agents.openConversation", handoff));
  expect(composerDraft(id).text).toBe("existing IDE draft\n\nnative unsent draft");
  view.unmount();
  fireEvent.mouseDown(tree.getByText("Merlin").closest('[role="treeitem"]')!, { button: 0 });
  expect(editor.open.mock.calls.at(-1)?.[0]).toMatchObject({
    kind: "agent-session",
    key: sessionKey(id),
    data: { task: id, conversation: target },
  });
  render(
    <SessionEditor input={{ kind: "agent-session", key: sessionKey(id), data: { task: id, conversation: target } }} />,
  );
  await screen.findByText("Member activity");
  expect(tree.getAllByText("Merlin")).toHaveLength(1);
  expect(useAgents.getState().tasks.size).toBe(1);
  expect(send).not.toHaveBeenCalled();
});

it("does not acknowledge a handoff when durable storage failed, preserving both drafts in memory", async () => {
  updateComposer(id, { text: "existing IDE draft" });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Storage full");
  });
  stops.push(
    registerAction({
      id: "agents.openConversation",
      title: "Open Agent Task",
      run: ({ arg }) => openConversation(arg),
    }),
  );
  await expect(
    executeActionOrThrow("agents.openConversation", { target, draft: "native unsent draft" }),
  ).rejects.toThrow("Agent draft is unavailable");
  expect(composerDraft(id).text).toBe("existing IDE draft\n\nnative unsent draft");
  expect(editor.open).toHaveBeenCalled();
});
it("does not acknowledge a handoff for a project that is no longer active", () => {
  expect(() => openConversation({ target: { ...target, root: "/other" }, draft: "native unsent draft" })).toThrow(
    "Agent draft is unavailable",
  );
  expect(editor.open).not.toHaveBeenCalled();
});
