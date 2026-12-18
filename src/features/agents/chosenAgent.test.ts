/**
 * Seen in the real app on 26 Nov: the person chose their agent, opened a game from outside the games
 * folder (asked whether to let it run: "Only read its files", then "Open and run"), and the
 * composer's agent read "Agent", then "Claude Code", and stayed so in the next game. The store
 * (store.ts, connect) lists no agent for a project that is not trusted and writes into the saved
 * draft what providerPolicy.ts answers; this walks that path through the store itself.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvent, AgentProvider, AgentTask, ProjectInfo } from "@/bindings";
import { useProject } from "@/platform/project";
import { connect, updateDraft, useAgents } from "./store";

const backend = vi.hoisted(() => ({
  tasks: [] as unknown[],
  providers: [] as unknown[],
  asked: 0,
}));
const ok = <T>(data: T) => ({ status: "ok" as const, data });
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  Channel: class {
    onmessage = (_: AgentEvent) => {};
  },
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => true,
  commands: {
    agentSubscribe: async () => ok(backend.tasks as AgentTask[]),
    agentProviders: async () => {
      backend.asked++;
      return ok(backend.providers as AgentProvider[]);
    },
    agentCommands: async () => ok([]),
  },
}));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  maybeEditorService: () => ({ activePath: () => null, activeInput: () => null }),
  editorService: () => ({
    activePath: () => null,
    activeInput: () => null,
    openTabs: () => [],
    closeInput: () => false,
  }),
}));

const agent = (id: string): AgentProvider =>
  ({ id, name: id, installed: true, source: { kind: "custom" }, configOptions: [] }) as unknown as AgentProvider;
const open = (root: string, trusted: boolean) =>
  useProject.setState({ project: { root, name: root.split("/").pop(), trusted } as ProjectInfo });
const saved = () => JSON.parse(localStorage.getItem("openidea.agents.draft.v2") ?? "null")?.provider;

let previous: ProjectInfo | null;
beforeEach(() => {
  previous = useProject.getState().project;
  backend.providers = [agent("claude"), agent("codex"), agent("ask-stub")];
  backend.asked = 0;
  updateDraft({ provider: "ask-stub", config: {}, localProvider: "ask-stub", routeId: null });
});
afterEach(() => {
  useProject.setState({ project: previous });
  localStorage.clear();
});

it("keeps the chosen agent through a game opened only to read, then let run, and into the next game", async () => {
  open("/games/ballast", true);
  await connect();
  expect(useAgents.getState().draft.provider).toBe("ask-stub");

  // From outside the games folder, opened only to read: the store lists no agent.
  open("/elsewhere/vigil-out", false);
  await connect();
  expect(useAgents.getState().providers).toEqual([]);
  expect(useAgents.getState().draft.provider).toBe("ask-stub");
  expect(saved()).toBe("ask-stub");

  // "Open and run": the agents are listed again; the first of them is not taken instead.
  open("/elsewhere/vigil-out", true);
  await connect();
  expect(useAgents.getState().providers.map((p) => p.id)).toContain("ask-stub");
  expect(useAgents.getState().draft.provider).toBe("ask-stub");

  // The next game keeps it too, and so does the saved draft a new window starts from.
  open("/games/ballast", true);
  await connect();
  expect(useAgents.getState().draft.provider).toBe("ask-stub");
  expect(saved()).toBe("ask-stub");
});
