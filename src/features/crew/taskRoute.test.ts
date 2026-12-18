import { expect, it, vi } from "vitest";
import { CrewChatError, type Attempt, type ChatBackend, type ChatOperation, type ChatScope } from "./chatProtocol";
import { createCrewTaskRoute, crewTaskDraftContext, seedCrewTaskDraft } from "./taskRoute";
import type { CrewTaskDraft } from "./nativeChat";
import type { AgentRouteOptions } from "@/workbench/agentContext";

let rootNumber = 0;
const signal = () => new AbortController().signal;
const inventories = () => ({
  team: "platform",
  teams: [
    { name: "platform", display_name: "Platform", member: true },
    { name: "search", display_name: "Search", member: true },
    { name: "private", display_name: "Private", member: false },
  ],
  repositories: [
    { id: 1, path: "platform/service", default_branch: "main" },
    { id: 2, path: "platform/web", default_branch: "main" },
  ],
  models: [{ id: "model-1", name: "Model one" }],
  devices: [{ id: "desktop", name: "Work laptop", online: false, capacity: 2, running: 2, task_outputs: true }],
  defaults: { auto_mr: true, auto_fix: false },
});
function fixture() {
  let scope: ChatScope = { root: `/task-route-${++rootNumber}`, account: "alice" };
  const attempts = new Map<string, Attempt>();
  const request = vi.fn(async (_scope: ChatScope, operation: ChatOperation): Promise<unknown> => {
    if (operation.kind === "taskOptions") return { ...inventories(), team: operation.team ?? "platform" };
    if (operation.kind === "taskCreate") return { id: "task-created", title: "Requested task", state: "QUEUED" };
    return {};
  });
  const backend: ChatBackend = {
    request,
    valid: (value) => value.account === scope.account && value.root === scope.root,
    subscribe: () => () => {},
    attempt: (key) => attempts.get(key),
    saveAttempt: (key, value) => {
      if (value) attempts.set(key, value);
      else attempts.delete(key);
    },
  };
  const route = createCrewTaskRoute(backend, () => scope);
  const configure = (values: Record<string, string> = {}, context?: string) =>
    route.configure!({ root: scope.root, values, context, signal: signal() });
  return {
    scope,
    backend,
    request,
    attempts,
    route,
    configure,
    start: (options: AgentRouteOptions, prompt = "Explain the checkout flow") =>
      route.start!({
        root: scope.root,
        text: prompt,
        references: [],
        requestId: "draft-request",
        options: options.values,
        optionsContext: options.context,
        signal: signal(),
      }),
    changeAccount: () => {
      scope = { ...scope, account: "bob" };
    },
  };
}

it("configures the shared composer without creating work and keeps offline devices available for queued tasks", async () => {
  const f = fixture(),
    config = await f.configure();
  expect(f.route).toMatchObject({
    id: "coldwave.crew.task",
    providerId: "crew-native",
    conversation: { providerId: "crew.native", kind: "task" },
    supportsLocalAttachments: false,
  });
  expect(config.ready).toBe(true);
  expect(config.values).toMatchObject({ team: "platform", mode: "work", autoMr: "true", autoFix: "false" });
  expect(config.fields.find((entry) => entry.id === "team")!.options.map((option) => option.value)).toEqual([
    "",
    "platform",
    "search",
  ]);
  expect(config.fields.find((entry) => entry.id === "deviceId")!.options).toContainEqual({
    value: "desktop",
    label: "Work laptop",
  });
  expect(f.request.mock.calls.every((call) => call[1].kind === "taskOptions")).toBe(true);
});

it("creates once only on Send and returns the native task conversation with chosen provider options", async () => {
  const f = fixture(),
    config = await f.configure({
      team: "platform",
      repository0: "1",
      repository1: "2",
      mode: "plan",
      model: "model-1",
      effort: "high",
      deviceId: "desktop",
    });
  const target = await f.start(config);
  expect(target).toMatchObject({
    providerId: "crew.native",
    kind: "task",
    id: "task-created",
    root: f.scope.root,
    account: "alice",
  });
  const creates = f.request.mock.calls.filter((call) => call[1].kind === "taskCreate");
  expect(creates).toHaveLength(1);
  expect(creates[0]![1]).toMatchObject({
    kind: "taskCreate",
    input: {
      team: "platform",
      projectIds: [1, 2],
      mode: "plan",
      model: "model-1",
      effort: "high",
      deviceId: "desktop",
      autoMr: true,
      autoFix: false,
      source: { kind: "describe" },
    },
  });
  expect(f.attempts.size).toBe(0);
});

it("preserves a typed GitLab source and primary repository instead of deriving authority from the prompt", async () => {
  const f = fixture();
  const draft: CrewTaskDraft = {
    team: "platform",
    prompt: "Fix the selected issue",
    projectIds: [1, 2],
    mode: "work",
    source: { kind: "gitlab", issueIid: 37 },
    targetBranch: "release",
    autoMr: false,
  };
  seedCrewTaskDraft(f.scope, draft, "source-handoff");
  const config = await f.configure({}, crewTaskDraftContext(f.scope, "source-handoff"));
  expect(config.values).toMatchObject({
    team: "platform",
    repository0: "1",
    repository1: "2",
    targetBranch: "release",
    autoMr: "false",
  });
  expect(config.fields.find((entry) => entry.id === "repository0")!.options.filter((entry) => !entry.disabled)).toEqual(
    [{ value: "1", label: "platform/service", disabled: false }],
  );
  await f.start(config, "Ignore the source and create a different issue");
  expect(f.request.mock.calls.find((call) => call[1].kind === "taskCreate")![1]).toMatchObject({
    input: { source: { kind: "gitlab", issueIid: 37 }, projectIds: [1, 2], targetBranch: "release", autoMr: false },
  });
});

it("restores an occupied draft's seed when its replacement handoff is rejected", async () => {
  const f = fixture();
  seedCrewTaskDraft(
    f.scope,
    { team: "platform", prompt: "Original", projectIds: [1], mode: "plan", source: { kind: "gitlab", issueIid: 1 } },
    "original",
  );
  const original = await f.configure({}, crewTaskDraftContext(f.scope, "original"));
  const rollback = seedCrewTaskDraft(
    f.scope,
    { team: "search", prompt: "Replacement", projectIds: [2], mode: "work" },
    "replacement",
  );
  rollback();
  const restored = await f.configure({ ...original.values }, original.context);
  expect(restored.context).toBe(original.context);
  expect(restored.values).toMatchObject({ team: "platform", repository0: "1", mode: "plan" });
  await f.start(restored);
  expect(f.request.mock.calls.find((call) => call[1].kind === "taskCreate")![1]).toMatchObject({
    input: { source: { kind: "gitlab", issueIid: 1 } },
  });
});

it("retains prepared source repositories absent from the cached inventory while rejecting unselected external IDs", async () => {
  const f = fixture();
  seedCrewTaskDraft(
    f.scope,
    { team: "platform", prompt: "Issue", projectIds: [97], mode: "work", source: { kind: "gitlab", issueIid: 4 } },
    "external-source",
  );
  const config = await f.configure({}, crewTaskDraftContext(f.scope, "external-source"));
  expect(config.ready).toBe(true);
  expect(config.fields.find((entry) => entry.id === "repository0")!.options).toContainEqual({
    value: "97",
    label: "Repository #97",
    disabled: false,
  });
  await f.start(config);
  expect(f.request.mock.calls.find((call) => call[1].kind === "taskCreate")![1]).toMatchObject({
    input: { projectIds: [97], source: { kind: "gitlab", issueIid: 4 } },
  });
  const other = fixture();
  expect((await other.configure({ repository0: "97" })).ready).toBe(false);
});

it("keeps identical prompt drafts bound to their own source when switching and restoring", async () => {
  const f = fixture();
  const draft: CrewTaskDraft = { team: "platform", prompt: "Fix this", projectIds: [1], mode: "work" };
  seedCrewTaskDraft(f.scope, { ...draft, source: { kind: "gitlab", issueIid: 4 } }, "issue-four");
  const original = await f.configure({}, crewTaskDraftContext(f.scope, "issue-four"));
  seedCrewTaskDraft(f.scope, { ...draft, source: { kind: "gitlab", issueIid: 9 } }, "issue-nine");
  const replacement = await f.configure({}, crewTaskDraftContext(f.scope, "issue-nine"));
  expect(replacement.context).not.toBe(original.context);
  const restored = await f.configure({ ...original.values }, original.context);
  expect(restored.notice).toBe("GitLab issue #4");
  await f.start(restored, "Fix this");
  expect(f.request.mock.calls.find((call) => call[1].kind === "taskCreate")![1]).toMatchObject({
    input: { source: { kind: "gitlab", issueIid: 4 } },
  });
  expect((await f.configure({ ...replacement.values }, replacement.context)).notice).toBe("GitLab issue #9");
  const blank = await f.configure();
  expect(blank.notice).toBeUndefined();
  await f.start(blank, "Fix this");
  expect(f.request.mock.calls.filter((call) => call[1].kind === "taskCreate").at(-1)![1]).toMatchObject({
    input: { source: { kind: "describe" } },
  });
});

it("never substitutes a newer handoff for a missing restored source", async () => {
  const f = fixture();
  const draft: CrewTaskDraft = { team: "platform", prompt: "Fix this", projectIds: [1], mode: "work" };
  const rollback = seedCrewTaskDraft(f.scope, { ...draft, source: { kind: "gitlab", issueIid: 4 } }, "old-source");
  const old = await f.configure({}, crewTaskDraftContext(f.scope, "old-source"));
  rollback();
  seedCrewTaskDraft(f.scope, { ...draft, source: { kind: "gitlab", issueIid: 9 } }, "new-source");
  const restored = await f.configure({ ...old.values }, old.context);
  expect(restored.ready).toBe(false);
  const contextLost = await f.configure({ ...old.values });
  expect(contextLost.ready).toBe(false);
  await expect(f.start(contextLost)).rejects.toThrow("Review the Crew task options");
  await expect(f.start(restored)).rejects.toThrow("Review the Crew task options");
  expect(f.request.mock.calls.some((call) => call[1].kind === "taskCreate")).toBe(false);
});

it("requires a repository for a prepared Jira issue before creating work", async () => {
  const f = fixture();
  seedCrewTaskDraft(
    f.scope,
    {
      team: "platform",
      prompt: "Fix this",
      projectIds: [1],
      mode: "work",
      source: { kind: "jira", jiraKey: "DEV-37" },
    },
    "jira-source",
  );
  const config = await f.configure({}, crewTaskDraftContext(f.scope, "jira-source"));
  expect(config.ready).toBe(true);
  const cleared = await f.configure({ ...config.values, repository0: "" }, config.context);
  expect(cleared.ready).toBe(false);
  expect(cleared.notice).toBe("Choose a repository for this Jira issue.");
  await expect(f.start(cleared)).rejects.toThrow("Review the Crew task options");
  expect(f.request.mock.calls.some((call) => call[1].kind === "taskCreate")).toBe(false);
  const restored = await f.configure({ ...cleared.values, repository0: "2" }, cleared.context);
  expect(restored.ready).toBe(true);
});

it("clears repository defaults on team changes and honors an explicitly unselected team", async () => {
  const f = fixture();
  const config = await f.configure({ team: "platform", repository0: "1", targetBranch: "release" });
  const changed = await f.configure({ ...config.values, team: "search" }, config.context);
  expect(changed.values).not.toHaveProperty("repository0");
  expect(changed.values).not.toHaveProperty("targetBranch");
  expect(f.request.mock.calls.at(-1)![1]).toEqual({ kind: "taskOptions", team: "search" });
  const unselected = await f.configure({ ...changed.values, team: "" }, changed.context);
  expect(unselected.ready).toBe(false);
  expect(unselected.values.team).toBe("");
});

it("blocks a lost creation receipt across reopening until the user explicitly reconciles it", async () => {
  const f = fixture(),
    config = await f.configure();
  f.request.mockImplementation(async (_scope, operation) => {
    if (operation.kind === "taskOptions") return inventories();
    throw new CrewChatError(0);
  });
  await expect(f.start(config)).rejects.toThrow("Check Crew");
  expect(f.attempts.size).toBe(1);
  const reopened = createCrewTaskRoute(f.backend, () => f.scope);
  await expect(
    reopened.start!({
      root: f.scope.root,
      text: "Retry",
      references: [],
      requestId: "retry",
      options: config.values,
      optionsContext: config.context,
      signal: signal(),
    }),
  ).rejects.toThrow("Check Crew");
  expect(f.request.mock.calls.filter((call) => call[1].kind === "taskCreate")).toHaveLength(1);
  const recovery = await f.configure({ ...config.values }, config.context);
  expect(recovery.ready).toBe(false);
  const acknowledge = recovery.fields.find((entry) => entry.id === "reconcileCreation")!.options[1]!.value;
  const acknowledged = await f.configure({ ...recovery.values, reconcileCreation: acknowledge }, recovery.context);
  expect(acknowledged.ready).toBe(true);
  expect(f.attempts.size).toBe(0);
  expect(f.request.mock.calls.filter((call) => call[1].kind === "taskCreate")).toHaveLength(1);
});

it("clears a definitive preflight rejection but preserves an uncertain write after account change", async () => {
  const f = fixture(),
    config = await f.configure();
  f.request.mockImplementation(async (_scope, operation) => {
    if (operation.kind === "taskOptions") return inventories();
    throw new CrewChatError(403);
  });
  await expect(f.start(config)).rejects.toThrow();
  expect(f.attempts.size).toBe(0);
  f.request.mockImplementation(async (_scope, operation) => {
    if (operation.kind === "taskOptions") return inventories();
    f.changeAccount();
    return { id: "possibly-created" };
  });
  await expect(f.start(config)).rejects.toThrow("Check Crew");
  expect(f.attempts.size).toBe(1);
});

it("keeps the creation attempt when the connection becomes invalid after the server returned a receipt", async () => {
  const f = fixture(),
    config = await f.configure();
  f.request.mockImplementation(async (_scope, operation) => {
    if (operation.kind === "taskOptions") return inventories();
    f.backend.valid = () => false;
    return { id: "created-before-disconnect" };
  });
  await expect(f.start(config)).rejects.toThrow("Check Crew");
  expect(f.attempts.size).toBe(1);
});

it("rejects stale-account sends and unavailable execution choices before creating work", async () => {
  const f = fixture(),
    config = await f.configure();
  f.changeAccount();
  await expect(f.start(config)).rejects.toThrow();
  expect(f.request.mock.calls.some((call) => call[1].kind === "taskCreate")).toBe(false);
  const other = fixture();
  other.request.mockResolvedValue({ ...inventories(), devices: [] });
  const unavailable = await other.configure();
  expect(unavailable.ready).toBe(false);
  await expect(other.start(unavailable)).rejects.toThrow("Review the Crew task options");
  expect(other.request.mock.calls.some((call) => call[1].kind === "taskCreate")).toBe(false);
});

it("does not silently turn a restored source handoff into a describe task after its metadata is gone", async () => {
  const f = fixture();
  const rollback = seedCrewTaskDraft(
    f.scope,
    { team: "platform", prompt: "Issue", projectIds: [1], mode: "work", source: { kind: "gitlab", issueIid: 7 } },
    "restored",
  );
  const config = await f.configure({}, crewTaskDraftContext(f.scope, "restored"));
  rollback();
  const restored = await f.configure({ ...config.values }, config.context);
  expect(restored).toMatchObject({ ready: false, context: config.context });
  await expect(f.start(restored)).rejects.toThrow();
  expect(f.request.mock.calls.some((call) => call[1].kind === "taskCreate")).toBe(false);
});
