import { textOf } from "./composerTesting";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AgentTask } from "@/bindings";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { registerAgentContextProvider, registerAgentExecutionRoute, useAgentContext } from "@/workbench/agentContext";
import { agentConversationId, registerAgentConversationProvider } from "@/workbench/agentConversations";
import { HomeEditor } from "./HomeEditor";
import { SessionComposerContext } from "./ComposerScope";
import { openTaskWithComposerContext } from "./composerDestination";
import { composerDraft, disconnect, HOME, savedDraft, updateComposer, useAgents } from "./store";

const editor = vi.hoisted(() => ({ openInput: vi.fn(), activePath: () => "/a/file.ts" }));
const ok = <T,>(data: T) => Promise.resolve({ status: "ok", data });
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  commands: { agentProviders: () => ok([]), vcsBranchInfo: () => ok({ head: "main" }), vcsBranches: () => ok([]) },
}));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => editor,
  maybeEditorService: () => editor,
}));
const target = { providerId: "test.review", kind: "task" as const, id: "one", root: "/workspace" };
const id = agentConversationId(target);
const task: AgentTask = {
  id,
  title: "Draft review",
  provider: "test.plugin",
  status: "ready",
  isolation: "local",
  projectRoot: target.root,
  cwd: target.root,
  model: null,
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
};
const disposers: (() => void)[] = [];
beforeEach(() => {
  disconnect();
  localStorage.clear();
  vi.clearAllMocks();
  useRemote.setState({ session: null });
  useProject.setState({
    project: {
      root: "/workspace",
      name: "Workspace",
      trusted: true,
      isGit: false,
      settings: {},
      workspace: { version: 1, name: "Workspace", projects: ["/a", "/b"] },
    },
  });
  useAgentContext.setState({ routes: new Map(), providers: new Map() });
  updateComposer(id, { text: "Keep this refinement", files: [], images: [] });
  updateComposer(HOME, { text: "", files: [], images: [], references: [] });
  useAgents.setState({
    loaded: true,
    sessionLocation: "editor",
    providers: [],
    tasks: new Map([[id, task]]),
    conversationTargets: new Map([[id, target]]),
    draft: savedDraft({ projectRoot: "/a", provider: "codex", routeId: null }),
  });
  disposers.push(
    registerAgentConversationProvider({
      id: target.providerId,
      agentProviderId: task.provider,
      label: "Brief",
      open: vi.fn(),
    }),
  );
});
afterEach(() => {
  disposers
    .splice(0)
    .reverse()
    .forEach((dispose) => dispose());
  disconnect();
});

it("shows the current provider/project and prepares the selected project in the existing Home composer without retargeting the chat", async () => {
  const original = composerDraft(id);
  const view = render(<SessionComposerContext task={task} />);
  expect(screen.getByRole("button", { name: "Execution route" })).toHaveTextContent("This Mac");
  expect(screen.getByRole("button", { name: "Project" })).toHaveTextContent("Workspace");
  fireEvent.click(screen.getByRole("button", { name: "Project" }));
  fireEvent.click(screen.getByRole("option", { name: /b.*\/b/ }));
  await waitFor(() => expect(editor.openInput).toHaveBeenCalled());
  expect(useAgents.getState().draft.projectRoot).toBe("/b");
  expect(composerDraft(id)).toBe(original);
  expect(useAgents.getState().conversationTargets.get(id)).toBe(target);
  expect(composerDraft(HOME).text).toBe("Keep this refinement");
  view.unmount();
  render(<HomeEditor />);
  expect(screen.getByRole("button", { name: "Project" })).toHaveTextContent("b");
  expect(textOf(screen.getByRole("textbox", { name: "Message" }))).toBe("Keep this refinement");
});

it("selects a registered execution route, preserves both unsent drafts and never starts it", async () => {
  const start = vi.fn();
  disposers.push(
    registerAgentExecutionRoute({
      id: "test.route",
      label: "Crew member",
      providerId: "test.crew",
      start,
      supportsLocalAttachments: false,
    }),
  );
  updateComposer(HOME, { text: "Existing new task" });
  render(<SessionComposerContext task={task} />);
  fireEvent.click(screen.getByRole("button", { name: "Execution route" }));
  fireEvent.click(screen.getByRole("option", { name: "Crew member" }));
  await waitFor(() => expect(useAgents.getState().draft.routeId).toBe("test.route"));
  expect(composerDraft(HOME).text).toBe("Existing new task\n\nKeep this refinement");
  expect(composerDraft(id).text).toBe("Keep this refinement");
  expect(start).not.toHaveBeenCalled();
});

it("resolves copied context for the explicitly selected destination and leaves the original reference intact", async () => {
  const resolve = vi.fn(async (ref: string) => ({
    id: ref,
    kind: "context" as const,
    token: "#one",
    label: "Issue",
    text: "Fresh context",
  }));
  disposers.push(
    registerAgentContextProvider({
      id: "test.context",
      label: "Issues",
      triggers: ["#"],
      search: async () => [],
      resolve,
    }),
  );
  const reference = {
    providerId: "test.context",
    id: "one",
    kind: "context" as const,
    token: "#one",
    label: "Issue",
    text: "Original context",
    root: "/workspace",
  };
  updateComposer(id, { text: "Refine #one", references: [reference] });
  await openTaskWithComposerContext(id, "__local__", "/b");
  expect(resolve).toHaveBeenCalledWith("one", expect.objectContaining({ root: "/b" }));
  expect(composerDraft(HOME).references?.[0]).toMatchObject({ root: "/b", text: "Fresh context" });
  expect(composerDraft(id).references?.[0]).toBe(reference);
});

it("does not replace either draft when the active project changes during context resolution", async () => {
  let finish!: (value: { id: string; kind: "context"; token: string; label: string; text: string }) => void;
  disposers.push(
    registerAgentContextProvider({
      id: "test.context",
      label: "Issues",
      triggers: ["#"],
      search: async () => [],
      resolve: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    }),
  );
  updateComposer(id, {
    text: "Refine #one",
    references: [
      {
        providerId: "test.context",
        id: "one",
        kind: "context",
        token: "#one",
        label: "Issue",
        text: "Context",
        root: "/workspace",
      },
    ],
  });
  const source = composerDraft(id),
    home = composerDraft(HOME);
  const pending = openTaskWithComposerContext(id, "__local__", "/b");
  const rejected = expect(pending).rejects.toThrow("draft changed");
  useProject.setState({ project: { ...useProject.getState().project!, root: "/other" } });
  await act(async () => finish({ id: "one", kind: "context", token: "#one", label: "Issue", text: "Fresh" }));
  await rejected;
  expect(editor.openInput).not.toHaveBeenCalled();
  expect(composerDraft(id)).toBe(source);
  expect(composerDraft(HOME)).toBe(home);
});

it("keeps attachments and drafts untouched when the selected route cannot accept them", async () => {
  disposers.push(
    registerAgentExecutionRoute({
      id: "test.route",
      label: "Crew",
      providerId: "test.crew",
      start: vi.fn(),
      supportsLocalAttachments: false,
    }),
  );
  updateComposer(id, { files: [{ path: "/a/file.ts", rel: "file.ts", attached: true }] });
  const source = composerDraft(id),
    home = composerDraft(HOME);
  await expect(openTaskWithComposerContext(id, "test.route", "/a")).rejects.toThrow(
    "does not accept local attachments",
  );
  expect(composerDraft(id)).toBe(source);
  expect(composerDraft(HOME)).toBe(home);
  expect(editor.openInput).not.toHaveBeenCalled();
});
