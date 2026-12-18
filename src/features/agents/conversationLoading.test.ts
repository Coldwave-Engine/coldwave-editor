import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useProject } from "@/platform/project";
import {
  agentConversationId,
  registerAgentConversationProvider,
  type AgentConversationSession,
  type AgentConversationSnapshot,
  type AgentConversationTarget,
} from "@/workbench/agentConversations";
import { composerDraft, disconnect, retainConversation, updateComposer, useAgents } from "@/features/agents/store";
const target: AgentConversationTarget = { providerId: "test.restore", kind: "task", id: "saved", root: "/project" };
const id = agentConversationId(target);
const disposers: Array<() => void> = [];
const session = (): AgentConversationSession => ({
  send: vi.fn(async () => {}),
  respond: vi.fn(async () => {}),
  reload: vi.fn(async () => {}),
  close: vi.fn(),
});
const snapshot: AgentConversationSnapshot = {
  task: {
    id,
    title: "Saved chat",
    provider: "test.restore",
    status: "ready",
    isolation: "local",
    model: null,
    cwd: "/project",
    branch: null,
    base: null,
    baseCommit: null,
    error: null,
    createdMs: null,
    updatedMs: null,
    config: [],
    commands: [],
    usage: null,
    queue: [],
  },
  entries: [{ type: "agent", text: "Recovered" }],
  canSend: true,
};
beforeEach(() => {
  disconnect();
  useProject.setState({
    project: { root: "/project", name: "Project", trusted: true, isGit: false, settings: {} },
    opening: false,
  });
  vi.useFakeTimers();
});
afterEach(() => {
  disposers
    .splice(0)
    .reverse()
    .forEach((off) => off());
  disconnect();
  vi.useRealTimers();
});
it("bounds a stalled restore, retains its draft and allows retry while old consumers remain", async () => {
  let resolve!: (value: AgentConversationSession) => void;
  const pending = new Promise<AgentConversationSession>((done) => {
    resolve = done;
  });
  let oldPublish!: (value: AgentConversationSnapshot) => void;
  let oldSignal!: AbortSignal;
  const oldSession = session(),
    retrySession = session();
  const open = vi.fn((_target, _id, publish, signal) => {
    if (open.mock.calls.length === 1) {
      oldPublish = publish;
      oldSignal = signal;
      return pending;
    }
    publish(snapshot);
    return Promise.resolve(retrySession);
  });
  disposers.push(registerAgentConversationProvider({ id: target.providerId, agentProviderId: "test.restore", open }));
  updateComposer(id, { text: "Keep unsent draft" });
  disposers.push(retainConversation(target), retainConversation(target));
  await vi.advanceTimersByTimeAsync(35_001);
  expect(oldSignal.aborted).toBe(true);
  expect(useAgents.getState().entryLoads.get(id)?.error).toContain("Loading the conversation timed out");
  expect(composerDraft(id).text).toBe("Keep unsent draft");
  disposers.push(retainConversation(target));
  await Promise.resolve();
  expect(open).toHaveBeenCalledTimes(2);
  expect(useAgents.getState().conversationSnapshots.get(id)).toEqual(snapshot);
  resolve(oldSession);
  await Promise.resolve();
  await Promise.resolve();
  oldPublish({ ...snapshot, entries: [{ type: "agent", text: "Obsolete" }] });
  expect(useAgents.getState().entries.get(id)).toEqual(snapshot.entries);
  expect(oldSession.close).toHaveBeenCalledTimes(1);
  expect(retrySession.close).not.toHaveBeenCalled();
});
it("ends loading when an opened provider never publishes a snapshot", async () => {
  const opened = session();
  disposers.push(
    registerAgentConversationProvider({
      id: target.providerId,
      agentProviderId: "test.restore",
      open: async () => opened,
    }),
  );
  disposers.push(retainConversation(target));
  await vi.advanceTimersByTimeAsync(35_001);
  expect(useAgents.getState().entryLoads.get(id)?.error).toContain("Loading the conversation timed out");
  expect(opened.close).toHaveBeenCalledTimes(1);
});
