import { describe, expect, it, vi } from "vitest";
import { useI18n } from "@/platform/i18n";
import type { AgentConversationSnapshot, AgentConversationReviewRequest } from "@/workbench/agentConversations";
import { createPluginConversationProvider, parsePluginConversationReview } from "./pluginConversations";

type Dependencies = NonNullable<Parameters<typeof createPluginConversationProvider>[1]>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function review(revision = 1) {
  return {
    id: "document",
    revision,
    title: "Review document",
    status: "Not submitted",
    fields: [
      { id: "project", label: "Project", kind: "text", value: "ABC", readOnly: true },
      { id: "title", label: "Title", kind: "text", value: "Existing title" },
      { id: "description", label: "Description", kind: "multiline", value: "Existing body" },
    ],
    actions: [
      { id: "create", label: "Create", primary: true },
      { id: "disabled", label: "Disabled", disabled: true },
    ],
  };
}
const values = { project: "ABC", title: "Edited title", description: "Edited body" };
function wire(revision = 1) {
  return {
    version: 1,
    id: "draft-1",
    revision,
    title: "Draft conversation",
    status: "idle",
    canSend: true,
    entries: [
      { type: "user", text: "Please prepare a draft", attachments: [] },
      { type: "agent", text: "Review this draft." },
    ],
    review: review(revision),
  };
}
function fixture() {
  const state = { root: "/project", project: {}, remote: {} as unknown, available: true, result: wire() as unknown };
  const listeners = new Set<() => void>();
  const invoke = vi.fn<Dependencies["invoke"]>(async () => structuredClone(state.result));
  const deps: Dependencies = {
    scope: () => ({ root: state.root, project: state.project, remote: state.remote }),
    available: () => state.available,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    invoke,
  };
  const registration = new AbortController(),
    lifetime = new AbortController();
  const config = {
    pluginId: "test.review",
    id: "test.review.drafts",
    label: "Review",
    command: "conversation",
    signal: registration.signal,
  };
  const provider = createPluginConversationProvider(config, deps);
  const target = { providerId: config.id, kind: "task" as const, id: "draft-1", root: "/project" };
  const publish = vi.fn<(value: AgentConversationSnapshot) => void>();
  return {
    state,
    invoke,
    provider,
    target,
    publish,
    lifetime,
    registration,
    listeners,
    open: () => provider.open(target, "native-chat", publish, lifetime.signal),
    changed: () => listeners.forEach((listener) => listener()),
    action: (action: string | null, revision = 1): AgentConversationReviewRequest => ({
      cardId: "document",
      revision,
      action,
      values: { ...values },
    }),
  };
}

describe("plugin native conversation transport", () => {
  it("publishes ordinary native chat data without requiring an account or creating an agent task", async () => {
    const f = fixture();
    const session = await f.open();
    expect(f.invoke).toHaveBeenCalledTimes(1);
    expect(f.invoke.mock.calls[0]?.slice(0, 3)).toEqual([
      "test.review",
      "conversation",
      {
        operation: "open",
        root: "/project",
        conversationId: "draft-1",
        requestId: expect.any(String),
        locale: "en",
      },
    ]);
    const published = f.publish.mock.lastCall![0];
    expect(published.task).toMatchObject({
      id: "native-chat",
      provider: "test.review",
      projectRoot: "/project",
      cwd: "/project",
      config: [],
      status: "ready",
    });
    expect(published.entries).toEqual(wire().entries);
    expect(published.review?.fields[1]?.value).toBe("Existing title");
    expect(published.canSend).toBe(true);
    session.close();
    expect(f.listeners.size).toBe(0);
  });

  it("serializes messages with the latest revision and never attaches write confirmation", async () => {
    const f = fixture(),
      session = await f.open();
    const first = deferred<unknown>();
    f.invoke.mockImplementationOnce(() => first.promise).mockResolvedValueOnce(wire(3));
    const a = session.send("Clarify the first step"),
      b = session.send("Then improve the test");
    await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledTimes(2));
    expect(f.publish.mock.lastCall![0].canSend).toBe(false);
    expect(f.invoke.mock.lastCall![2]).toMatchObject({
      operation: "send",
      baseRevision: 1,
      text: "Clarify the first step",
    });
    expect(f.invoke.mock.lastCall![2]).not.toHaveProperty("confirmed");
    first.resolve(wire(2));
    await Promise.all([a, b]);
    expect(f.invoke.mock.lastCall![2]).toMatchObject({
      operation: "send",
      baseRevision: 2,
      text: "Then improve the test",
    });
    expect(f.publish.mock.lastCall![0].review?.revision).toBe(3);
    session.close();
  });

  it("saves draft edits locally and confirms only a separately clicked named action", async () => {
    const f = fixture(),
      session = await f.open();
    f.invoke.mockResolvedValueOnce(wire(2));
    await session.review!(f.action(null));
    expect(f.invoke.mock.lastCall![2]).toMatchObject({ operation: "review", baseRevision: 1, review: f.action(null) });
    expect(f.invoke.mock.lastCall![2]).not.toHaveProperty("confirmed");
    f.invoke.mockResolvedValueOnce(wire(3));
    await session.review!(f.action("create", 2));
    expect(f.invoke.mock.lastCall![2]).toMatchObject({
      confirmed: true,
      baseRevision: 2,
      review: f.action("create", 2),
    });
    session.close();
  });

  it.each(["stale", "disabled", "unknown action", "unknown field", "read-only field"])(
    "rejects a %s review before dispatch",
    async (variant) => {
      const f = fixture(),
        session = await f.open();
      const input = f.action("create");
      if (variant === "stale") input.revision = 0;
      if (variant === "disabled") input.action = "disabled";
      if (variant === "unknown action") input.action = "other";
      if (variant === "unknown field") input.values.extra = "Unexpected";
      if (variant === "read-only field") input.values.project = "OTHER";
      await expect(session.review!(input)).rejects.toThrow();
      expect(f.invoke).toHaveBeenCalledTimes(1);
      session.close();
    },
  );

  it("coalesces repeated pending clicks and retains the same request id when retrying an unanswered action", async () => {
    const f = fixture(),
      session = await f.open();
    const request = deferred<unknown>();
    f.invoke.mockImplementationOnce(() => request.promise);
    const a = session.review!(f.action("create")),
      b = session.review!(f.action("create"));
    expect(a).toBe(b);
    const rejected = expect(a).rejects.toThrow("Connection interrupted");
    await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledTimes(2));
    const requestId = f.invoke.mock.lastCall![2].requestId;
    request.reject(new Error("Connection interrupted"));
    await rejected;
    f.invoke.mockResolvedValueOnce(wire(2));
    await session.review!(f.action("create"));
    expect(f.invoke.mock.lastCall![2].requestId).toBe(requestId);
    expect(f.invoke).toHaveBeenCalledTimes(3);
    session.close();
  });

  it.each(["project", "remote", "disabled", "registration", "closed"])(
    "aborts stale %s replies without publishing them",
    async (change) => {
      const f = fixture(),
        session = await f.open();
      const request = deferred<unknown>();
      f.invoke.mockImplementationOnce(() => request.promise);
      const sent = session.send("Pending request");
      const rejected = expect(sent).rejects.toThrow();
      await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledTimes(2));
      const signal = f.invoke.mock.lastCall![3];
      const published = f.publish.mock.calls.length;
      if (change === "project") f.state.project = {};
      if (change === "remote") f.state.remote = {};
      if (change === "disabled") f.state.available = false;
      if (change === "registration") f.registration.abort();
      if (change === "closed") session.close();
      f.changed();
      expect(signal.aborted).toBe(true);
      request.resolve(wire(2));
      await rejected;
      expect(f.publish).toHaveBeenCalledTimes(published);
      await expect(session.send("Do not dispatch")).rejects.toThrow();
      expect(f.invoke).toHaveBeenCalledTimes(2);
      session.close();
    },
  );

  it("uses the existing native question response shape and respects supplied choice policy", async () => {
    const f = fixture();
    f.state.result = {
      ...wire(),
      status: "waiting",
      entries: [
        {
          type: "permission",
          id: 4,
          title: "Choose repositories",
          options: [],
          chosen: null,
          questions: [
            {
              answerKey: "repositories",
              question: "Repositories",
              multiSelect: true,
              options: [{ label: "team/app" }],
            },
          ],
        },
      ],
      questionPolicy: { 4: { custom: [false], dismiss: false } },
    };
    const session = await f.open();
    expect(f.publish.mock.lastCall![0].questionPolicy).toEqual({ 4: { custom: [false], dismiss: false } });
    const option = JSON.stringify({ repositories: ["team/app"] });
    f.invoke.mockResolvedValueOnce(wire(2));
    await session.respond(4, option);
    expect(f.invoke.mock.lastCall![2]).toMatchObject({ operation: "respond", permission: 4, option, baseRevision: 1 });
    expect(f.invoke.mock.lastCall![2]).not.toHaveProperty("confirmed");
    await expect(session.respond(4, option)).rejects.toThrow();
    session.close();
  });

  it("reopens saved repository choices larger than four kibibytes without losing the transcript", async () => {
    const f = fixture();
    const repositories = Array.from({ length: 3 }, (_, index) => `https://git.example/${index}/${"a".repeat(1800)}`);
    const chosen = repositories.join("; ");
    expect(chosen.length).toBeGreaterThan(4096);
    f.state.result = {
      ...wire(),
      entries: [
        {
          type: "permission",
          id: 4,
          title: "Choose repositories",
          options: [],
          chosen,
          questions: [
            {
              answerKey: "repositories",
              question: "Repositories",
              multiSelect: true,
              options: repositories.map((label) => ({ label })),
            },
          ],
        },
      ],
    };
    const session = await f.open();
    expect(f.publish.mock.lastCall![0].entries[0]).toMatchObject({ type: "permission", chosen });
    session.close();
  });

  it.each(["wrong id", "oversized", "unknown entry", "duplicate field", "revision mismatch"])(
    "rejects %s provider snapshots",
    async (variant) => {
      const f = fixture(),
        data = wire();
      if (variant === "wrong id") data.id = "other";
      if (variant === "oversized") data.title = "x".repeat(513 * 1024);
      if (variant === "unknown entry") data.entries = [{ type: "script", text: "unsafe" }] as typeof data.entries;
      if (variant === "duplicate field") data.review.fields.push(data.review.fields[0]!);
      if (variant === "revision mismatch") data.review.revision = 2;
      f.state.result = data;
      await expect(f.open()).rejects.toThrow("invalid response");
      expect(f.publish).not.toHaveBeenCalled();
      expect(f.listeners.size).toBe(0);
    },
  );

  it("preserves the current snapshot when a reload returns an older revision or a provider error", async () => {
    const f = fixture();
    f.state.result = wire(3);
    const session = await f.open();
    f.invoke.mockResolvedValueOnce(wire(2));
    await expect(session.reload()).rejects.toThrow("conversation changed");
    expect(f.publish.mock.lastCall![0].review?.revision).toBe(3);
    f.invoke.mockResolvedValueOnce({ error: { code: "transport", message: "Service unavailable", uncertain: false } });
    await expect(session.send("Please retry")).rejects.toThrow("Service unavailable");
    expect(f.publish.mock.lastCall![0].review?.revision).toBe(3);
    session.close();
  });

  it("retains the entire unanswered request identity across reload and language changes", async () => {
    const f = fixture(),
      session = await f.open();
    const locale = useI18n.getState().locale;
    try {
      f.invoke.mockRejectedValueOnce(new Error("Reply lost"));
      await expect(session.send("Refine this")).rejects.toThrow("Reply lost");
      const original = structuredClone(f.invoke.mock.lastCall![2]);
      f.invoke.mockResolvedValueOnce(wire(2));
      await session.reload();
      useI18n.setState({ locale: "zh" });
      f.invoke.mockResolvedValueOnce(wire(2));
      await session.send("Refine this");
      expect(f.invoke.mock.lastCall![2]).toEqual(original);
    } finally {
      useI18n.setState({ locale });
      session.close();
    }
  });

  it("captures the review values at click time instead of reading later editor changes", async () => {
    const f = fixture(),
      session = await f.open();
    const request = f.action("create");
    f.invoke.mockResolvedValueOnce(wire(2));
    const pending = session.review!(request);
    request.values.title = "Later unsubmitted edit";
    await pending;
    expect(f.invoke.mock.lastCall![2]).toMatchObject({ review: { values: { title: "Edited title" } } });
    session.close();
  });

  it("permits enabled review actions when free-text chat is closed", async () => {
    const f = fixture();
    f.state.result = { ...wire(), canSend: false };
    const session = await f.open();
    await expect(session.send("Cannot infer an action")).rejects.toThrow();
    f.invoke.mockResolvedValueOnce({ ...wire(2), canSend: false });
    await session.review!(f.action("create"));
    expect(f.invoke.mock.lastCall![2]).toMatchObject({ operation: "review", confirmed: true });
    session.close();
  });

  it("validates select and multiselect review values without accepting undeclared options", () => {
    const source = {
      ...review(),
      fields: [
        {
          id: "repos",
          label: "Repositories",
          kind: "multiselect",
          value: ["a"],
          options: [{ label: "A", value: "a" }],
        },
      ],
    };
    expect(parsePluginConversationReview(source).fields[0]?.value).toEqual(["a"]);
    expect(() =>
      parsePluginConversationReview({ ...source, fields: [{ ...source.fields[0], options: undefined }] }),
    ).toThrow();
  });
});
