import { beforeEach, expect, it, vi } from "vitest";
import { useProject } from "@/platform/project";
import { agentConversationId } from "@/workbench/agentConversations";
import { disconnect, openConversation, useAgents } from "./store";

const editor = vi.hoisted(() => ({ openInput: vi.fn() }));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => editor,
}));
const target = { providerId: "test.plugin", kind: "task" as const, id: "saved-draft", root: "/project" };
beforeEach(() => {
  disconnect();
  vi.clearAllMocks();
  useProject.setState({ project: { root: "/project", name: "Project", trusted: true, isGit: false, settings: {} } });
  useAgents.setState({ sessionLocation: "editor" });
});
it.each(["object", "sdk JSON"])("opens a validated %s conversation target through the native editor", (format) => {
  openConversation(format === "object" ? target : JSON.stringify(target));
  const id = agentConversationId(target);
  expect(useAgents.getState().conversationTargets.get(id)).toEqual(target);
  expect(editor.openInput).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ task: id, conversation: target }) }),
    { focus: true },
  );
});
it.each([
  "{",
  "null",
  "[]",
  JSON.stringify({ ...target, root: "/other" }),
  JSON.stringify({ ...target, kind: "other" }),
  " ".repeat(128 * 1024) + JSON.stringify(target),
])("ignores malformed, oversized or out-of-scope SDK arguments", (arg) => {
  openConversation(arg);
  expect(useAgents.getState().conversationTargets.size).toBe(0);
  expect(editor.openInput).not.toHaveBeenCalled();
});
