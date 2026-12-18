import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startCrewChat } from "./chat";
import { setCrewOrigin } from "./chatProtocol";

setCrewOrigin("https://crew.example.test");

const f = vi.hoisted(() => ({
  selection: vi.fn(),
  request: vi.fn(),
  execute: vi.fn(),
  show: vi.fn(),
  notify: vi.fn(),
  valid: true,
  seed: vi.fn(),
  rollback: vi.fn(),
}));
vi.mock("@/platform/actions", () => ({ executeActionOrThrow: f.execute, registerAction: () => () => {} }));
vi.mock("@/platform/i18n", () => ({ tx: (text: string) => text, useI18n: { subscribe: () => () => {} } }));
vi.mock("@/platform/project", () => ({
  useProject: { getState: () => ({ project: { root: "/project" } }), subscribe: () => () => {} },
}));
vi.mock("@/platform/remote", () => ({ useRemote: { subscribe: () => () => {} } }));
vi.mock("@/workbench/contributions", () => ({
  notifications: () => ({ notify: f.notify }),
  toolWindowService: () => ({ show: f.show }),
}));
vi.mock("@/workbench/agentContext", () => ({ registerAgentExecutionRoute: () => () => {} }));
vi.mock("@/workbench/agentConversations", () => ({ registerAgentConversationProvider: () => () => {} }));
vi.mock("@/workbench/agentSessionAccess", () => ({ registerAgentSessionAccessProvider: () => () => {} }));
vi.mock("./chatRoute", () => ({ createCrewRoute: () => ({}) }));
vi.mock("./taskRoute", () => ({
  createCrewTaskRoute: () => ({}),
  seedCrewTaskDraft: f.seed,
  crewTaskDraftContext: (scope: { root: string; account: string }, id: string) =>
    JSON.stringify([scope.root, scope.account, id]),
}));
vi.mock("./conversations", () => ({ createCrewConversations: () => ({}) }));
vi.mock("./nativeChat", () => ({
  crewChatSelection: f.selection,
  nativeCrewChat: { valid: () => f.valid, request: f.request },
}));
vi.mock("./store", () => ({
  crewSurface: { state: { getState: () => ({ status: { account: "alice" } }), subscribe: () => () => {} } },
}));
const task = { kind: "task", root: "/project", account: "alice", taskId: "task-a", handoffId: "handoff-a" };
let dispose: (() => void) | undefined;
const settle = async () => {
  // oxlint-disable-next-line no-await-in-loop -- drains the microtask queue one turn at a time
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  f.valid = true;
  f.seed.mockReturnValue(f.rollback);
  f.selection.mockResolvedValue(task);
  f.execute.mockResolvedValue(undefined);
  f.request.mockResolvedValue({});
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
});
it("reveals Agents without taking focus and acknowledges only after the native conversation opens", async () => {
  let opened = false;
  f.execute.mockImplementation(async () => {
    expect(f.show).toHaveBeenCalledWith("agents", false);
    opened = true;
  });
  f.request.mockImplementation(async (_scope, op) => {
    if (op.kind === "taskHandoffComplete") expect(opened).toBe(true);
    return {};
  });
  dispose = startCrewChat(vi.fn());
  await settle();
  expect(f.execute).toHaveBeenCalledExactlyOnceWith("agents.openConversation", {
    target: {
      providerId: "crew.native",
      kind: "task",
      id: "task-a",
      root: "/project",
      account: "alice",
      origin: "https://crew.example.test",
    },
    draft: "",
  });
  expect(f.request).toHaveBeenCalledWith(
    task,
    { kind: "taskHandoffComplete", taskId: "task-a", handoffId: "handoff-a" },
    expect.any(AbortSignal),
  );
});
it("retains failed opens for retry without spamming notifications or acknowledging lost work", async () => {
  f.execute.mockRejectedValue(Error("unavailable"));
  dispose = startCrewChat(vi.fn());
  await settle();
  await vi.advanceTimersByTimeAsync(1000);
  await settle();
  expect(f.notify).toHaveBeenCalledTimes(1);
  expect(f.request.mock.calls.filter(([, op]) => op.kind === "taskHandoffComplete")).toHaveLength(0);
  f.execute.mockResolvedValue(undefined);
  await vi.advanceTimersByTimeAsync(1000);
  await settle();
  expect(f.request.mock.calls.filter(([, op]) => op.kind === "taskHandoffComplete")).toHaveLength(1);
});
it("retries acknowledgement without stealing focus again and permits a new deliberate reopen", async () => {
  f.request.mockImplementation(async (_scope, op) => {
    if (op.kind === "taskHandoffComplete") throw Error("lost acknowledgement");
    return {};
  });
  dispose = startCrewChat(vi.fn());
  await settle();
  await vi.advanceTimersByTimeAsync(1000);
  await settle();
  expect(f.execute).toHaveBeenCalledTimes(1);
  f.selection.mockResolvedValue({ ...task, handoffId: "handoff-b" });
  await vi.advanceTimersByTimeAsync(1000);
  await settle();
  expect(f.execute).toHaveBeenCalledTimes(2);
});
it("ignores a selection after access changes and retains the established member draft handoff", async () => {
  f.selection.mockImplementation(async () => {
    f.valid = false;
    return task;
  });
  dispose = startCrewChat(vi.fn());
  await settle();
  expect(f.execute).not.toHaveBeenCalled();
  f.valid = true;
  const member = { kind: "member", root: "/project", account: "alice", memberId: "merlin", draft: "keep this draft" };
  f.selection.mockResolvedValue(member);
  await vi.advanceTimersByTimeAsync(1000);
  await settle();
  expect(f.execute).toHaveBeenCalledWith(
    "agents.openConversation",
    expect.objectContaining({
      target: expect.objectContaining({ kind: "member", id: "merlin" }),
      draft: "keep this draft",
    }),
  );
  expect(f.request).toHaveBeenCalledWith(
    member,
    { kind: "handoffComplete", memberId: "merlin", draft: "keep this draft" },
    expect.any(AbortSignal),
  );
  expect(f.show).not.toHaveBeenCalled();
});

it("opens task drafts in the actual IDE composer before acknowledging and seeds only once", async () => {
  const draft = { team: "platform", prompt: "Inspect retry behavior", projectIds: [10], mode: "plan" };
  const selection = { kind: "newTask", root: "/project", account: "alice", handoffId: "draft-a", draft };
  f.selection.mockResolvedValue(selection);
  f.request.mockImplementation(async (_scope, op) => {
    if (op.kind === "newTaskHandoffComplete") {
      expect(f.execute).toHaveBeenCalledExactlyOnceWith("agents.newTaskWithContext", {
        text: draft.prompt,
        routeId: "coldwave.crew.task",
        freshDraft: true,
        optionsContext: JSON.stringify(["/project", "alice", "draft-a"]),
        root: "/project",
      });
      throw Error("Lost acknowledgement");
    }
    return {};
  });
  dispose = startCrewChat(vi.fn());
  await settle();
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.seed).toHaveBeenCalledExactlyOnceWith(selection, draft, "draft-a");
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(f.rollback).not.toHaveBeenCalled();
});
it("restores the previous task options when the IDE rejects an occupied draft", async () => {
  f.selection.mockResolvedValue({
    kind: "newTask",
    root: "/project",
    account: "alice",
    handoffId: "draft-b",
    draft: { prompt: "Keep this unsent", team: "", projectIds: [], mode: "work" },
  });
  f.execute.mockRejectedValue(Error("Finish or clear the current draft"));
  dispose = startCrewChat(vi.fn());
  await settle();
  expect(f.rollback).toHaveBeenCalledTimes(1);
  expect(f.request.mock.calls.some(([, op]) => op.kind === "newTaskHandoffComplete")).toBe(false);
});

it.each([
  [{ kind: "gitlab", issueIid: 37 }, "Work on GitLab issue #37."],
  [{ kind: "jira", jiraKey: "SHOP-42" }, "Work on Jira issue SHOP-42."],
  [
    { kind: "mr", mrUrl: "https://gitlab.example.test/team/repo/-/merge_requests/9" },
    "Continue merge request https://gitlab.example.test/team/repo/-/merge_requests/9.",
  ],
])("gives a prepared source an editable instruction without changing its metadata", async (source, expected) => {
  const draft = { team: "platform", prompt: "", projectIds: [10], mode: "work", source };
  const selection = { kind: "newTask", root: "/project", account: "alice", handoffId: "source-draft", draft };
  f.selection.mockResolvedValue(selection);
  dispose = startCrewChat(vi.fn());
  await settle();
  expect(f.execute).toHaveBeenCalledWith("agents.newTaskWithContext", expect.objectContaining({ text: expected }));
  expect(f.seed).toHaveBeenCalledExactlyOnceWith(selection, draft, "source-draft");
});

it("does not show an error toast during background selection polling or post-open acknowledgement hiccups", async () => {
  f.selection.mockRejectedValueOnce(new Error("Crew is unavailable"));
  dispose = startCrewChat(vi.fn());
  await settle();
  expect(f.notify).not.toHaveBeenCalled();

  f.selection.mockResolvedValueOnce(task);
  f.request.mockImplementationOnce(async (_scope, op) => {
    if (op.kind === "taskHandoffComplete") throw new Error("Surface temporarily navigating");
    return {};
  });
  await vi.advanceTimersByTimeAsync(1000);
  await settle();
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(f.notify).not.toHaveBeenCalled();
});
