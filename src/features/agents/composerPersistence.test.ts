import { beforeEach, expect, it } from "vitest";
import { readComposerDrafts, writeComposerDrafts } from "./composerPersistence";
import { emptyDraft } from "./composerModel";
import { agentConversationId, isAgentConversationTarget } from "@/workbench/agentConversations";
import type { AgentContextReference } from "@/workbench/agentContext";
const reference: AgentContextReference = {
  providerId: "test.issues",
  id: "one",
  kind: "context",
  label: "One",
  token: "#one",
  text: "Snapshot",
  root: "/p",
};
beforeEach(() => localStorage.clear());
it("restores bounded snapshots in their project namespace without image bytes and renews changed payload identity", () => {
  const draft = {
    ...emptyDraft(),
    text: "Review #one",
    requestId: "stable-1",
    references: [reference],
    routeId: "test.route",
    images: [{ data: "private image", mimeType: "image/png", name: null }],
  };
  writeComposerDrafts("local:/p", new Map([["home", draft]]));
  expect(readComposerDrafts("local:/other").size).toBe(0);
  expect(readComposerDrafts("remote:/p").size).toBe(0);
  const restored = readComposerDrafts("local:/p").get("home")!;
  expect(restored).toEqual({ ...draft, images: [], requestId: restored.requestId });
  expect(restored.requestId).not.toBe(draft.requestId);
  expect(localStorage.getItem("openidea.agents.composers.v1:local:/p")).not.toContain("private image");
});
it("rejects malformed and ambiguous recipient records", () => {
  const value = {
    ...emptyDraft(),
    text: "@one @two",
    requestId: "stable",
    references: [
      { ...reference, kind: "recipient" },
      { ...reference, id: "two", kind: "recipient" },
    ],
  };
  localStorage.setItem("openidea.agents.composers.v1:p", JSON.stringify([["home", value]]));
  expect(readComposerDrafts("p").size).toBe(0);
  localStorage.setItem("openidea.agents.composers.v1:p", "malformed");
  expect(readComposerDrafts("p").size).toBe(0);
});
it("drops unrecognized fields from restored references and files", () => {
  const value = {
    ...emptyDraft(),
    text: "#one",
    requestId: "stable",
    references: [{ ...reference, secret: "hidden" }],
    files: [{ path: "/p/a", rel: "a", secret: "hidden" }],
  };
  localStorage.setItem("openidea.agents.composers.v1:p", JSON.stringify([["home", value]]));
  expect(JSON.stringify(readComposerDrafts("p").get("home"))).not.toContain("hidden");
});
it("does not retain a stale draft when the new text exceeds its storage budget", () => {
  writeComposerDrafts("p", new Map([["home", { ...emptyDraft(), text: "old", requestId: "one" }]]));
  writeComposerDrafts("p", new Map([["home", { ...emptyDraft(), text: "x".repeat(600000), requestId: "two" }]]));
  expect(readComposerDrafts("p").size).toBe(0);
});

it("keeps a preserved Home draft when many later session drafts reach the storage count limit", () => {
  const drafts = new Map([
    ["home:previous", { ...emptyDraft(), text: "Keep this previous draft", requestId: "previous" }],
    ...Array.from(
      { length: 40 },
      (_, i) => [`task-${i}`, { ...emptyDraft(), text: `Task ${i}`, requestId: `request-${i}` }] as const,
    ),
  ]);
  writeComposerDrafts("p", drafts);
  const restored = readComposerDrafts("p");
  expect(restored.size).toBe(32);
  expect(restored.get("home:previous")?.text).toBe("Keep this previous draft");
});

it("restores a Crew handoff draft whose scoped conversation key exceeds 256 characters", () => {
  const target = {
    providerId: "crew.native",
    kind: "member" as const,
    id: "c3d77b02-8ce4-4d1b-93ad-cb2026fb3bad",
    root: "/Users/fixture/.codex/worktrees/sessions-takeover/Coldwave/target/takeover/acceptance-fixtures/acceptance-repository-with-a-long-name",
    account: "fixture.account",
    origin: "https://crew.example.test",
  };
  const key = agentConversationId(target),
    scope = JSON.stringify(["local", target.root]);
  expect(key.length).toBeGreaterThan(256);
  const draft = { ...emptyDraft(), text: "Keep the handed-off draft", requestId: "handoff" };
  writeComposerDrafts(scope, new Map([[key, draft]]));
  expect(readComposerDrafts(scope).get(key)).toEqual({ ...draft, references: [] });
});
it("supports every bounded conversation target while rejecting oversized stored keys", () => {
  const component = "界".repeat(4096);
  const target = {
    providerId: component,
    kind: "member" as const,
    id: component,
    root: component,
    account: component,
    origin: component,
  };
  expect(isAgentConversationTarget(target)).toBe(true);
  const key = agentConversationId(target),
    draft = { ...emptyDraft(), text: "Bounded draft", requestId: "bounded" };
  writeComposerDrafts("p", new Map([[key, draft]]));
  expect(readComposerDrafts("p").get(key)).toEqual({ ...draft, references: [] });
  localStorage.setItem(
    "openidea.agents.composers.v1:p",
    JSON.stringify([["conversation:" + "x".repeat(192 * 1024), draft]]),
  );
  expect(readComposerDrafts("p").size).toBe(0);
});
