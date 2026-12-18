import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type { AgentConfigOption, AgentEvent, AgentProvider, ProjectInfo } from "@/bindings";
import { setContext } from "@/platform/context";
import { useProject } from "@/platform/project";
import { HomeEditor } from "./HomeEditor";
import { composerEngaged } from "./engagement";
import { activate } from "./index";
import { connect, savedDraft, useAgents } from "./store";

const backend = vi.hoisted(() => ({
  providers: [] as AgentProvider[],
  channel: null as { onmessage: (event: AgentEvent) => void } | null,
  refresh: vi.fn(),
  probe: vi.fn(),
  sent: [] as string[],
  create: vi.fn(),
  notify: vi.fn(),
}));
const ok = <T,>(data: T) => ({ status: "ok" as const, data });
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@/platform/ipc", async (original) => {
  const answers: Record<string, (...args: never[]) => unknown> = {
    agentSubscribe: async (channel: typeof backend.channel) => {
      backend.channel = channel;
      return ok([]);
    },
    agentProviders: async () => ok(backend.providers),
    agentRefreshModels: (provider: string, force: boolean, model: string | null) =>
      backend.refresh(provider, force, model),
    agentProbe: (provider: string) => backend.probe(provider),
    agentCommands: async () => ok([]),
    vcsBranchInfo: async () => ok({ head: "main" }),
    vcsBranches: async () => ok([]),
  };
  return {
    ...(await original<typeof import("@/platform/ipc")>()),
    isTauri: () => true,
    // Every command the page sends is written down, whatever its name.
    commands: new Proxy(answers, {
      get:
        (known, name: string) =>
        (...args: never[]) => {
          backend.sent.push(name);
          return known[name] ? known[name](...args) : Promise.resolve(ok(null));
        },
    }),
  };
});
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  maybeEditorService: () => ({ activePath: () => null }),
  editorService: () => ({
    activePath: () => null,
    activeInput: () => null,
    openTabs: () => [],
    closeInput: () => false,
  }),
  notifications: () => ({ notify: backend.notify }),
}));

const option = (id: string, category: string, values: string[], current = values[0] ?? null): AgentConfigOption => ({
  id,
  name: id === "model" ? "Model" : "Reasoning",
  description: null,
  category,
  current,
  via: "option",
  values: values.map((value) => ({ value, name: value, description: null })),
});
const provider = (id: string): AgentProvider => ({
  id,
  name: id,
  command: id,
  program: id,
  args: [],
  defaultProgram: null,
  defaultArgs: [],
  loginHint: null,
  commandOverridden: false,
  commandEditable: true,
  commandReadOnlyReason: null,
  installed: true,
  env: {},
  commands: [],
  source: { kind: "custom" },
  config: [option("model", "model", ["big", "small"])],
  thoughtLevels: { big: [option("effort", "thought_level", ["low", "high"], "high")], small: [] },
});

let dispose: () => void;
let previousProject: ProjectInfo | null;

beforeEach(async () => {
  vi.clearAllMocks();
  mockWindows("main");
  mockIPC(() => undefined, { shouldMockEvents: true });
  previousProject = useProject.getState().project;
  useProject.setState({ project: { root: "/quiet", trusted: true } as ProjectInfo });
  setContext("projectOpen", true);
  backend.providers = [provider("codex"), provider("cursor")];
  backend.refresh.mockReset().mockImplementation(async (id: string) => {
    const offered = backend.providers.find((p) => p.id === id)!;
    return ok({
      provider: id,
      config: offered.config,
      thoughtLevels: offered.thoughtLevels ?? {},
      refreshing: false,
      refreshedAtMs: Date.now(),
      retryAtMs: null,
      error: null,
    });
  });
  backend.probe.mockReset().mockResolvedValue(ok(null));
  backend.sent = [];
  dispose = activate();
  await connect();
  useAgents.setState({ draft: savedDraft({ provider: "codex", config: {} }) });
});
afterEach(async () => {
  await vi.dynamicImportSettled();
  cleanup();
  dispose();
  useProject.setState({ project: previousProject });
  setContext("projectOpen", false);
  await vi.dynamicImportSettled();
  clearMocks();
});

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));

it("starts no agent when a project opens: the composer shows the agent and what was saved", async () => {
  render(<HomeEditor />);
  await settle();
  // The window coming back to the front is not the person acting on the composer either.
  act(() => void window.dispatchEvent(new Event("focus")));
  await settle();
  expect(composerEngaged()).toBe(false);
  // All it sent. The agents the host knows are found on the PATH and nothing is run; the other
  // two ask git for the branch. The lists of MCP servers and of skills are not read here: their
  // pickers sit under the plus and read them when they open.
  // A command that is not in this list has to be shown not to start an agent before it is added.
  expect([...new Set(backend.sent)].sort()).toEqual([
    "agentProviders",
    "agentSubscribe",
    "vcsBranchInfo",
    "vcsBranches",
  ]);
  expect(screen.getByRole("button", { name: "Agent" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("big");
});

it("lists the agent's models once the person presses in the composer", async () => {
  render(<HomeEditor />);
  await settle();
  fireEvent.pointerDown(screen.getByRole("button", { name: "Agent" }));
  await waitFor(() => expect(backend.refresh).toHaveBeenCalledWith("codex", false, "big"));
  expect(backend.probe).toHaveBeenCalledWith("codex");
  await waitFor(() => expect(backend.sent).toContain("agentCommands"));
});

it("lists them on the first key, not on a modifier alone", async () => {
  render(<HomeEditor />);
  await settle();
  const message = screen.getByRole("textbox", { name: "Message" });
  fireEvent.keyDown(message, { key: "Shift" });
  await settle();
  expect(backend.refresh).not.toHaveBeenCalled();
  fireEvent.keyDown(message, { key: "a" });
  await waitFor(() => expect(backend.refresh).toHaveBeenCalledTimes(1));
});

it("a project that replaces this one starts untouched again", async () => {
  render(<HomeEditor />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Agent" }));
  await waitFor(() => expect(composerEngaged()).toBe(true));
  await act(async () => useProject.setState({ project: { root: "/other", trusted: true } as ProjectInfo }));
  await settle();
  expect(composerEngaged()).toBe(false);
});
