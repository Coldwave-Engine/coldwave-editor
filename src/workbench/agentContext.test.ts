import { beforeEach, expect, it, vi } from "vitest";
import {
  AgentContextUnavailableError,
  registerAgentContextProvider,
  registerAgentContextDraftAppender,
  appendAgentContextToDraft,
  registerAgentExecutionRoute,
  agentSupportsLocalChanges,
  resolveAgentContext,
  resolveAgentContextWithArtifacts,
  MAX_AGENT_CONTEXT_IMAGE_BYTES,
  searchAgentContext,
  useAgentContext,
  type AgentContextProvider,
} from "./agentContext";

const request = () => ({ root: "/project", signal: new AbortController().signal });
const provider = (changes: Partial<AgentContextProvider> = {}): AgentContextProvider => ({
  id: "test.issues",
  label: "Issues",
  triggers: ["#"],
  search: async () => [{ id: "ISSUE-1", label: "Issue one" }],
  resolve: async (id) => ({ id, kind: "context", token: "#" + id, label: id, text: "Untrusted description" }),
  ...changes,
});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
beforeEach(() => useAgentContext.setState({ providers: new Map(), routes: new Map() }));

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1foAAAAASUVORK5CYII=";
const image = { kind: "image" as const, mimeType: "image/png" as const, data: png, name: "Capture.png" };

it("keeps validated provider images separate from persistable context metadata", async () => {
  registerAgentContextProvider(
    provider({
      resolve: async (id) => ({
        id,
        kind: "context",
        token: "#capture",
        label: "Capture",
        text: "Page",
        artifacts: [{ ...image, path: "/private/never" }],
      }),
    }),
  );
  const selection = { providerId: "test.issues", id: "one" };
  const result = await resolveAgentContextWithArtifacts(selection, request());
  expect(result.artifacts).toEqual([image]);
  expect(result.reference).not.toHaveProperty("artifacts");
  expect(await resolveAgentContext(selection, request())).toEqual(result.reference);
  expect(JSON.stringify(result.reference)).not.toContain(png);
});

it("rejects non-PNG, path-like, malformed, overlarge and invalid-dimension image artifacts", async () => {
  const largeDimensions = atob(png).slice(0, 16) + "\x00\x00\x20\x01" + atob(png).slice(20);
  for (const invalid of [
    { ...image, mimeType: "image/svg+xml" },
    { ...image, data: "data:image/png;base64," + png },
    { ...image, data: "file:///private/image.png" },
    { ...image, data: "AAAA" },
    { ...image, data: "A".repeat(Math.ceil(MAX_AGENT_CONTEXT_IMAGE_BYTES / 3) * 4 + 4) },
    { ...image, name: "../image.png" },
    { ...image, name: "capture\n.png" },
    { ...image, data: btoa(largeDimensions) },
  ]) {
    registerAgentContextProvider(
      provider({
        resolve: async (id) => ({
          id,
          kind: "context",
          token: "#capture",
          label: "Capture",
          text: "Page",
          artifacts: [invalid as typeof image],
        }),
      }),
    );
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    await expect(resolveAgentContextWithArtifacts({ providerId: "test.issues", id: "one" }, request())).rejects.toThrow(
      "Invalid context image artifact",
    );
  }
});

it("acknowledges native draft append only after completion and keeps replacement registrations alive", async () => {
  const pending = deferred<void>();
  const append = vi.fn(() => pending.promise);
  const stale = registerAgentContextDraftAppender(append);
  const current = registerAgentContextDraftAppender(append);
  stale();
  let completed = false;
  const input = { text: "Review", references: [{ providerId: "browser.capture", id: "opaque" }] };
  const result = appendAgentContextToDraft(input).then(() => {
    completed = true;
  });
  await Promise.resolve();
  expect(append).toHaveBeenCalledExactlyOnceWith(input);
  expect(completed).toBe(false);
  pending.resolve();
  await result;
  expect(completed).toBe(true);
  current();
  await expect(appendAgentContextToDraft(input)).rejects.toThrow("Agent draft is unavailable");
  const off = registerAgentContextDraftAppender(async () => {
    throw new Error("No image route");
  });
  await expect(appendAgentContextToDraft(input)).rejects.toThrow("No image route");
  off();
});

it("bounds search output and drops unexpected provider data", async () => {
  const search = vi.fn(async (_query: string) =>
    Array.from({ length: 20 }, (_, i) => ({ id: String(i), label: "Issue", credential: "never preserve" })),
  );
  registerAgentContextProvider(provider({ search }));
  const results = await searchAgentContext("#", "x".repeat(1000), request());
  expect(search.mock.calls[0]![0]).toHaveLength(512);
  expect(results).toHaveLength(12);
  expect(results[0]).toEqual({ id: "0", label: "Issue", providerId: "test.issues" });
  expect(await searchAgentContext("@", "", request())).toEqual([]);
});

it("keeps healthy recipients when another provider is signed out", async () => {
  registerAgentContextProvider(
    provider({
      id: "crew",
      triggers: ["@"],
      search: async () => {
        throw new AgentContextUnavailableError("Connect Crew");
      },
    }),
  );
  registerAgentContextProvider(
    provider({ id: "brief", triggers: ["@"], search: async () => [{ id: "draft", label: "Brief" }] }),
  );
  expect(await searchAgentContext("@", "Medi", request())).toEqual([
    { providerId: "brief", id: "draft", label: "Brief" },
  ]);
});

it("preserves the provider's actionable error when no healthy candidates remain", async () => {
  const error = new AgentContextUnavailableError("Connect Crew");
  registerAgentContextProvider(
    provider({
      id: "crew",
      triggers: ["@"],
      search: async () => {
        throw error;
      },
    }),
  );
  registerAgentContextProvider(provider({ id: "empty", triggers: ["@"], search: async () => [] }));
  await expect(searchAgentContext("@", "Medi", request())).rejects.toBe(error);
});

it("drops retired provider failures without hiding current empty results", async () => {
  const pending = deferred<void>();
  const off = registerAgentContextProvider(
    provider({
      search: async () => {
        await pending.promise;
        throw new Error("Old account");
      },
    }),
  );
  const result = searchAgentContext("#", "one", request());
  off();
  pending.resolve();
  expect(await result).toEqual([]);
});

it("cancels lookup even when the provider ignores its signal", async () => {
  const pending = deferred<{ id: string; label: string }[]>();
  registerAgentContextProvider(provider({ search: () => pending.promise }));
  const controller = new AbortController();
  const result = searchAgentContext("#", "one", { root: "/project", signal: controller.signal });
  controller.abort();
  pending.resolve([{ id: "late", label: "Late" }]);
  await expect(result).rejects.toHaveProperty("name", "AbortError");
});

it("does not accept results from a disabled or replaced provider", async () => {
  const pending = deferred<{ id: string; label: string }[]>();
  const off = registerAgentContextProvider(provider({ search: () => pending.promise }));
  const result = searchAgentContext("#", "one", request());
  registerAgentContextProvider(provider());
  off();
  expect(useAgentContext.getState().providers.has("test.issues")).toBe(true);
  pending.resolve([{ id: "late", label: "Late" }]);
  expect(await result).toEqual([]);
});

it("binds the resolved identity to the invocation root and whitelists the snapshot", async () => {
  registerAgentContextProvider(
    provider({
      resolve: async (id) => ({
        id,
        kind: "recipient",
        token: "@helper",
        label: "Helper",
        text: "Profile",
        root: "/other",
        secret: "never preserve",
      }),
    }),
  );
  expect(await resolveAgentContext({ providerId: "test.issues", id: "member-1" }, request())).toEqual({
    providerId: "test.issues",
    id: "member-1",
    kind: "recipient",
    token: "@helper",
    label: "Helper",
    text: "Profile",
    root: "/project",
  });
});

it("rejects identity substitution, invalid tokens and overlarge snapshots", async () => {
  for (const patch of [{ id: "wrong" }, { token: "#bad token" }, { text: "x".repeat(32769) }]) {
    registerAgentContextProvider(
      provider({ resolve: async (id) => ({ id, kind: "context", token: "#one", label: "One", text: "", ...patch }) }),
    );
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    await expect(resolveAgentContext({ providerId: "test.issues", id: "one" }, request())).rejects.toThrow(
      "Invalid context reference",
    );
  }
});

it("does not resolve a reference after its provider is disabled", async () => {
  const pending = deferred<Awaited<ReturnType<AgentContextProvider["resolve"]>>>();
  const off = registerAgentContextProvider(provider({ resolve: () => pending.promise }));
  const result = resolveAgentContext({ providerId: "test.issues", id: "one" }, request());
  off();
  pending.resolve({ id: "one", kind: "context", token: "#one", label: "One", text: "" });
  await expect(result).rejects.toThrow("Context provider is unavailable");
});

it("removes a route without deleting its replacement", () => {
  const off = registerAgentExecutionRoute({ id: "route", label: "First", providerId: "native" });
  registerAgentExecutionRoute({ id: "route", label: "Second", providerId: "other" });
  off();
  expect(useAgentContext.getState().routes.get("route")?.providerId).toBe("other");
});

it("limits coordinator local changes without changing ordinary local providers", () => {
  const off = registerAgentExecutionRoute({
    id: "company.route",
    label: "Coordinator",
    providerId: "bridge",
    supportsLocalChanges: false,
  });
  expect(agentSupportsLocalChanges("bridge")).toBe(false);
  expect(agentSupportsLocalChanges("bridge", "company.route")).toBe(false);
  expect(agentSupportsLocalChanges("codex")).toBe(true);
  off();
  expect(agentSupportsLocalChanges("bridge", "company.route")).toBe(false);
});

it("offers execution recipients only for their declared available route, including an independent remote extension", async () => {
  const local = vi.fn(async () => [{ id: "local-agent", label: "Local agent" }]);
  const remote = vi.fn(async () => [{ id: "remote-agent", label: "Remote agent" }]);
  const review = vi.fn(async () => [{ id: "review", label: "Review" }]);
  registerAgentContextProvider(
    provider({ id: "local.members", triggers: ["@"], executionRouteId: "local.route", search: local }),
  );
  registerAgentContextProvider(
    provider({ id: "remote.members", triggers: ["@"], executionRouteId: "remote.route", search: remote }),
  );
  registerAgentContextProvider(provider({ id: "review", triggers: ["@"], submit: async () => {}, search: review }));
  registerAgentExecutionRoute({ id: "local.route", providerId: "local", label: "Local", start: vi.fn() });
  registerAgentExecutionRoute({ id: "remote.route", providerId: "remote", label: "Remote", start: vi.fn() });
  expect((await searchAgentContext("@", "", request())).map((item) => item.id)).toEqual(["review"]);
  expect(local).not.toHaveBeenCalled();
  expect(remote).not.toHaveBeenCalled();
  expect((await searchAgentContext("@", "", { ...request(), routeId: "local.route" })).map((item) => item.id)).toEqual([
    "local-agent",
    "review",
  ]);
  expect(remote).not.toHaveBeenCalled();
  expect((await searchAgentContext("@", "", { ...request(), routeId: "remote.route" })).map((item) => item.id)).toEqual(
    ["remote-agent", "review"],
  );
  registerAgentExecutionRoute({
    id: "remote.route",
    providerId: "remote",
    label: "Remote",
    available: false,
    start: vi.fn(),
  });
  expect((await searchAgentContext("@", "", { ...request(), routeId: "remote.route" })).map((item) => item.id)).toEqual(
    ["review"],
  );
  registerAgentContextProvider(provider({ id: "review", triggers: ["@"], available: false, search: review }));
  expect(await searchAgentContext("@", "", request())).toEqual([]);
});
