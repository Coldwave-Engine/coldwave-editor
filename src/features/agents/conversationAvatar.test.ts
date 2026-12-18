import { afterEach, expect, it } from "vitest";
import type { AgentTask } from "@/bindings";
import { useProject } from "@/platform/project";
import {
  agentConversationId,
  registerAgentConversationProvider,
  type AgentConversationSnapshot,
} from "@/workbench/agentConversations";
import { useEditorTabTitles } from "@/workbench/contributions";
import { disconnect, retainConversation, useAgents } from "./store";

afterEach(() => disconnect());
it("updates tab metadata for an arriving photo and drops it when the live session releases", async () => {
  useProject.setState({ project: { root: "/project" } as never });
  const target = { providerId: "test.avatar", kind: "member" as const, id: "HAL", root: "/project" };
  const id = agentConversationId(target);
  const task = { id, provider: "test.avatar", title: "HAL", status: "ready" } as AgentTask;
  let publish!: (snapshot: AgentConversationSnapshot) => void;
  const remove = registerAgentConversationProvider({
    id: "test.avatar",
    agentProviderId: "test.avatar",
    open: async (_target, _id, next) => {
      publish = next;
      return { send: async () => {}, respond: async () => {}, reload: async () => {}, close: () => {} };
    },
  });
  const release = retainConversation(target);
  publish({ task, entries: [], canSend: true });
  const revision = useEditorTabTitles.getState().revision;
  const avatarDataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  publish({ task, entries: [], canSend: true, avatarDataUrl });
  expect(useEditorTabTitles.getState().revision).toBe(revision + 1);
  expect(useAgents.getState().conversationSnapshots.get(id)?.avatarDataUrl).toBe(avatarDataUrl);
  publish({ task, entries: [], canSend: true, avatarDataUrl });
  expect(useEditorTabTitles.getState().revision).toBe(revision + 1);
  publish({ task, entries: [], canSend: true, avatarDataUrl, subtitle: "Product Ads · Reviewer" });
  expect(useEditorTabTitles.getState().revision).toBe(revision + 2);
  release();
  expect(useAgents.getState().conversationSnapshots.has(id)).toBe(false);
  expect(useEditorTabTitles.getState().revision).toBe(revision + 3);
  publish({ task, entries: [], canSend: true, avatarDataUrl });
  expect(useAgents.getState().conversationSnapshots.has(id)).toBe(false);
  remove();
});
