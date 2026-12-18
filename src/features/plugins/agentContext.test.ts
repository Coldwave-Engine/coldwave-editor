import { expect, it, vi } from "vitest";
import { useAgentConversations } from "@/workbench/agentConversations";
import { useAgentContext } from "@/workbench/agentContext";
import { defineAgentContextPoints } from "./agentContext";

const fixture = vi.hoisted(() => ({
  points: new Map<string, { project: (value: unknown) => () => void }>(),
  issue: {
    id: "coldwave.crew.issues",
    label: "Crew issues",
    triggers: ["#"],
    search: vi.fn(async () => []),
    resolve: vi.fn(),
  },
  executeAction: vi.fn(async (..._args: unknown[]) => {}),
  runCommand: vi.fn(async (..._args: unknown[]) => "[]"),
}));
vi.mock("./projection", () => ({
  defineUiPoint: (name: string, point: { project: (value: unknown) => () => void }) => {
    fixture.points.set(name, point);
    return () => {
      fixture.points.delete(name);
    };
  },
}));
vi.mock("@/platform/remote", () => ({ useRemote: { getState: () => ({ session: null }), subscribe: () => () => {} } }));
vi.mock("@/platform/actions", () => ({ executeAction: fixture.executeAction }));
vi.mock("./backend", () => ({ pluginsBackend: () => ({ runCommand: fixture.runCommand }) }));
vi.mock("@/platform/project", () => ({ useProject: { getState: () => ({ project: { root: "/project" } }) } }));

it("projects review commands without dispatch until explicit submit and requires acceptance", async () => {
  fixture.runCommand.mockReset().mockResolvedValue('{"accepted":true}');
  const dispose = defineAgentContextPoints();
  const stop = fixture.points.get("agentContextProviders")!.project({
    pluginId: "test.review",
    decl: {
      id: "test.review.recipient",
      label: "Review",
      triggers: ["@"],
      searchCommand: "search",
      resolveCommand: "resolve",
      submitCommand: "draft.seed",
    },
  });
  try {
    const provider = useAgentContext.getState().providers.get("test.review.recipient")!;
    expect(fixture.runCommand).not.toHaveBeenCalled();
    const request = {
      id: "review",
      root: "/project",
      text: "@Review Fix checkout",
      requestId: "request-1",
      signal: new AbortController().signal,
    };
    await provider.submit!(request);
    expect(fixture.runCommand.mock.calls[0]?.slice(0, 3)).toEqual([
      "test.review",
      "draft.seed",
      JSON.stringify({ id: "review", text: request.text, requestId: "request-1", root: "/project" }),
    ]);
    fixture.runCommand.mockResolvedValue('{"accepted":false}');
    await expect(provider.submit!(request)).rejects.toThrow("Invalid context response");
    await expect(provider.submit!({ ...request, root: "/other" })).rejects.toThrow("Project changed");
  } finally {
    stop();
    dispose();
  }
});

it("opens a declared native conversation only after accepted explicit recipient submission", async () => {
  fixture.executeAction.mockClear();
  const target = { providerId: "test.review.native", kind: "task", id: "draft-1", root: "/project" };
  fixture.runCommand.mockReset().mockResolvedValue(JSON.stringify({ accepted: true, conversation: target }));
  const dispose = defineAgentContextPoints();
  const stop = fixture.points.get("agentContextProviders")!.project({
    pluginId: "test.review",
    decl: {
      id: target.providerId,
      label: "Review",
      triggers: ["@"],
      searchCommand: "search",
      resolveCommand: "resolve",
      submitCommand: "conversation.start",
      conversationCommand: "conversation",
    },
  });
  const request = {
    id: "review",
    root: "/project",
    text: "@Review Fix checkout",
    requestId: "native-request",
    signal: new AbortController().signal,
  };
  try {
    expect(useAgentConversations.getState().providers.has(target.providerId)).toBe(true);
    expect(fixture.runCommand).not.toHaveBeenCalled();
    expect(fixture.executeAction).not.toHaveBeenCalled();
    const provider = useAgentContext.getState().providers.get(target.providerId)!;
    await provider.submit!(request);
    expect(fixture.executeAction).toHaveBeenCalledWith("agents.openConversation", target);
    expect(fixture.runCommand.mock.lastCall?.slice(0, 3)).toEqual([
      "test.review",
      "conversation.start",
      JSON.stringify({ id: "review", text: request.text, requestId: "native-request", locale: "en", root: "/project" }),
    ]);
  } finally {
    stop();
    dispose();
  }
  expect(useAgentConversations.getState().providers.has(target.providerId)).toBe(false);
});

it.each([
  { providerId: "other.provider" },
  { root: "/other" },
  { kind: "member" },
  { account: "other" },
  { id: "x".repeat(257) },
])("rejects a native recipient target outside its declared scope: %j", async (patch) => {
  fixture.executeAction.mockClear();
  const target = { providerId: "test.review.native", kind: "task", id: "draft-1", root: "/project", ...patch };
  fixture.runCommand.mockReset().mockResolvedValue(JSON.stringify({ accepted: true, conversation: target }));
  const dispose = defineAgentContextPoints();
  const stop = fixture.points.get("agentContextProviders")!.project({
    pluginId: "test.review",
    decl: {
      id: "test.review.native",
      label: "Review",
      triggers: ["@"],
      searchCommand: "search",
      resolveCommand: "resolve",
      submitCommand: "conversation.start",
      conversationCommand: "conversation",
    },
  });
  try {
    const provider = useAgentContext.getState().providers.get("test.review.native")!;
    await expect(
      provider.submit!({
        id: "review",
        root: "/project",
        text: "Draft",
        requestId: "native-request",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("Invalid context response");
    expect(fixture.executeAction).not.toHaveBeenCalled();
  } finally {
    stop();
    dispose();
  }
});

it("does not open a recipient conversation after its declaration was removed", async () => {
  fixture.executeAction.mockClear();
  let resolve!: (value: string) => void;
  fixture.runCommand.mockReset().mockImplementation(
    () =>
      new Promise<string>((done) => {
        resolve = done;
      }),
  );
  const dispose = defineAgentContextPoints();
  const stop = fixture.points.get("agentContextProviders")!.project({
    pluginId: "test.review",
    decl: {
      id: "test.review.native",
      label: "Review",
      triggers: ["@"],
      searchCommand: "search",
      resolveCommand: "resolve",
      submitCommand: "conversation.start",
      conversationCommand: "conversation",
    },
  });
  const provider = useAgentContext.getState().providers.get("test.review.native")!;
  const pending = provider.submit!({
    id: "review",
    root: "/project",
    text: "Draft",
    requestId: "native-request",
    signal: new AbortController().signal,
  });
  const rejected = expect(pending).rejects.toThrow();
  stop();
  resolve(
    JSON.stringify({
      accepted: true,
      conversation: { providerId: "test.review.native", kind: "task", id: "draft-1", root: "/project" },
    }),
  );
  await rejected;
  expect(fixture.executeAction).not.toHaveBeenCalled();
  dispose();
});
