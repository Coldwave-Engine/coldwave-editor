import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AgentProvider, AgentTask, ExternalSession, ProjectInfo, RemoteSession } from "@/bindings";
import { registerAction } from "@/platform/actions";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { useTabs } from "@/editor/core/controller";
import { closeTab, initialTabsState, openTab } from "@/editor/core/model/tabs";
import { registerAgentSessionAccessProvider } from "@/workbench/agentSessionAccess";
import { registerAgentConversationProvider } from "@/workbench/agentConversations";
import { SESSION_KIND, sessionKey } from "./model";
import { SessionsView } from "./SessionsView";
import { disconnect, importExternalSession, refreshExternalSessions, useAgents } from "./store";

const backend = vi.hoisted(() => ({ list: vi.fn(), import: vi.fn(), open: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  commands: {
    agentExternalSessions: async () => {
      const result = await backend.list();
      return Array.isArray(result.data) ? { ...result, data: { sessions: result.data, errors: [] } } : result;
    },
    agentImportSession: (...args: unknown[]) => backend.import(...args),
  },
}));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => ({ openInput: backend.open }),
}));
const ok = <T,>(data: T) => ({ status: "ok", data });
const project = (root = "/project") => ({ root, name: root, trusted: true }) as ProjectInfo;
const session = (provider: string, title = provider): ExternalSession => ({
  provider,
  sessionId: provider + "-session",
  title,
  cwd: "/project",
  updatedMs: null,
});
const task = (id: string, extra: Partial<AgentTask> = {}): AgentTask => ({
  id,
  title: id,
  provider: "codex",
  status: "ready",
  isolation: "local",
  model: null,
  cwd: "/project",
  projectRoot: "/project",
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
  ...extra,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  disconnect();
  useProject.setState({ project: project() });
  useRemote.setState({ session: null });
  useAgents.setState({ external: [], externalError: null, externalProviderErrors: [], sessionLocation: "editor" });
  backend.list.mockReset().mockResolvedValue(ok([]));
  backend.import.mockReset().mockResolvedValue(ok(task("imported")));
  backend.open.mockReset();
  useTabs.setState(initialTabsState(), true);
});
afterEach(() => {
  cleanup();
  disconnect();
  useTabs.setState(initialTabsState(), true);
});

function openSessionTab(id: string) {
  const state = useTabs.getState();
  const input = { kind: SESSION_KIND, key: sessionKey(id), data: { task: id } };
  const result = openTab(state, state.activePane, input);
  useTabs.setState(result.state, true);
  return { input, tabId: result.tabId, paneId: state.activePane };
}

it("distinguishes the viewed chat, an open tab and a closed local chat", async () => {
  useAgents.setState({ tasks: new Map([task("HAL"), task("Codex"), task("Closed")].map((t) => [t.id, t])) });
  const hal = openSessionTab("HAL");
  openSessionTab("Codex");
  render(<SessionsView />);
  await screen.findByRole("status", { name: "Viewing: Codex" });
  expect(screen.getByRole("button", { name: "View: HAL" })).toBeEnabled();
  expect(screen.getByText("Already open")).toBeVisible();
  expect(screen.getByRole("button", { name: "Open chat: Closed" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /Continue here/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View: HAL" }));
  await waitFor(() => expect(backend.open).toHaveBeenCalledWith(hal.input, { focus: true }));
  expect(backend.import).not.toHaveBeenCalled();
});

it("updates viewing state on tab switches and closed state when an inactive tab closes", async () => {
  useAgents.setState({ tasks: new Map([task("HAL"), task("Codex")].map((t) => [t.id, t])) });
  const hal = openSessionTab("HAL");
  openSessionTab("Codex");
  render(<SessionsView />);
  await screen.findByRole("status", { name: "Viewing: Codex" });
  act(() => openSessionTab("HAL"));
  expect(screen.getByRole("status", { name: "Viewing: HAL" })).toBeVisible();
  expect(screen.getByRole("button", { name: "View: Codex" })).toBeEnabled();
  act(() => openSessionTab("Codex"));
  act(() => useTabs.setState(closeTab(useTabs.getState(), hal.paneId, hal.tabId), true));
  expect(screen.getByRole("button", { name: "Open chat: HAL" })).toBeEnabled();
  expect(screen.getByRole("status", { name: "Viewing: Codex" })).toBeVisible();
});

it("uses registered provider names and observes late conversation labels without opening them", async () => {
  useAgents.setState({
    providers: [{ id: "native-custom", name: "Team assistant" } as AgentProvider],
    tasks: new Map(
      [task("HAL", { provider: "coldwave-crew" }), task("Native", { provider: "native-custom" })].map((t) => [t.id, t]),
    ),
  });
  render(<SessionsView />);
  await screen.findByText("Team assistant");
  expect(screen.getByText("coldwave-crew")).toBeVisible();
  let dispose!: () => void;
  const open = vi.fn();
  act(() => {
    dispose = registerAgentConversationProvider({
      id: "crew",
      agentProviderId: "coldwave-crew",
      label: "Crew",
      open,
    });
  });
  expect(screen.getByText("Crew")).toBeVisible();
  expect(screen.queryByText("coldwave-crew")).toBeNull();
  expect(open).not.toHaveBeenCalled();
  act(() => dispose());
  expect(screen.getByText("coldwave-crew")).toBeVisible();
});

it("uses session identity instead of equal titles and keeps external continuation separate", async () => {
  useAgents.setState({
    tasks: new Map([task("one", { title: "Same title" }), task("two", { title: "Same title" })].map((t) => [t.id, t])),
  });
  openSessionTab("one");
  backend.list.mockResolvedValue(ok([session("cursor", "Same title")]));
  render(<SessionsView />);
  await screen.findByRole("button", { name: "Continue here: Same title" });
  expect(screen.getByRole("status", { name: "Viewing: Same title" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Open chat: Same title" }));
  await waitFor(() =>
    expect(backend.open).toHaveBeenCalledWith(expect.objectContaining({ key: sessionKey("two") }), { focus: true }),
  );
  expect(backend.import).not.toHaveBeenCalled();
});

it("filters providers and search while keeping unknown timestamps readable", async () => {
  backend.list.mockResolvedValue(ok([session("cursor", "Cursor fix"), session("opencode", "OpenCode docs")]));
  render(<SessionsView />);
  await screen.findByText("Cursor fix");
  expect(screen.getByText("OpenCode docs")).toBeTruthy();
  expect(screen.queryByText(/NaN|Infinity/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cursor" }));
  expect(screen.queryByText("OpenCode docs")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "  DOCS " } });
  expect(screen.getByText("OpenCode docs")).toBeTruthy();
  expect(screen.queryByText("Cursor fix")).toBeNull();
});

it("lists a provider that only a found session or a failure names, by its registered name", async () => {
  useAgents.setState({ providers: [{ id: "gemini", name: "Gemini CLI" } as AgentProvider] });
  backend.list.mockResolvedValue(
    ok({
      sessions: [session("gemini", "Gemini plan"), session("codex", "Codex fix")],
      errors: [{ provider: "copilot", message: "Sign in to list sessions" }],
    }),
  );
  render(<SessionsView />);
  await screen.findByText("Gemini plan");
  const filters = screen.getByRole("group", { name: "Session provider" });
  expect([...filters.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
    "All",
    "Codex",
    "Claude",
    "Cursor",
    "OpenCode",
    "Gemini CLI",
    "copilot",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Gemini CLI" }));
  expect(screen.queryByText("Codex fix")).toBeNull();
  expect(screen.getByText("Gemini plan")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "copilot" }));
  expect(screen.getByRole("alert")).toHaveTextContent("copilot: Sign in to list sessions");
});

it("includes workspace members and legacy worktree tasks but excludes another project", async () => {
  useProject.setState({ project: { ...project("/workspace"), workspace: { projects: ["/member"] } } as ProjectInfo });
  const tasks = [
    task("member", { projectRoot: "/member", cwd: "/member" }),
    task("legacy", { projectRoot: undefined, cwd: "/worktree/legacy", isolation: "worktree" }),
    task("unrelated", { projectRoot: "/other" }),
  ];
  useAgents.setState({ tasks: new Map(tasks.map((t) => [t.id, t])) });
  render(<SessionsView />);
  await waitFor(() => expect(backend.list).toHaveBeenCalledOnce());
  expect(screen.getByText("member")).toBeTruthy();
  expect(screen.getByText("legacy")).toBeTruthy();
  expect(screen.queryByText("unrelated")).toBeNull();
});

it("continues a discovered session and opens the imported task", async () => {
  backend.list.mockResolvedValue(ok([session("opencode", "Resume this")]));
  render(<SessionsView />);
  fireEvent.click(await screen.findByRole("button", { name: "Continue here: Resume this" }));
  await waitFor(() => expect(backend.import).toHaveBeenCalledWith("opencode", "opencode-session"));
  await waitFor(() =>
    expect(backend.open).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ task: "imported" }) }),
      { focus: true },
    ),
  );
  expect(useAgents.getState().external).toEqual([]);
});

it("shows discovery failure and retries without an empty-success message", async () => {
  backend.list.mockRejectedValueOnce(new Error("Provider is offline"));
  render(<SessionsView />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Provider is offline");
  expect(screen.queryByText("No matching sessions")).toBeNull();
  backend.list.mockResolvedValue(ok([session("cursor", "Recovered")]));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Recovered")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps an import failure visible and allows retrying the same session", async () => {
  backend.list.mockResolvedValue(ok([session("cursor", "Retry import")]));
  backend.import.mockRejectedValueOnce(new Error("Cannot resume this session"));
  render(<SessionsView />);
  fireEvent.click(await screen.findByRole("button", { name: "Continue here: Retry import" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cannot resume this session");
  fireEvent.click(screen.getByRole("button", { name: "Continue here: Retry import" }));
  await waitFor(() => expect(backend.open).toHaveBeenCalledOnce());
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps the newest discovery response when older requests finish last", async () => {
  const older = deferred<ReturnType<typeof ok<ExternalSession[]>>>();
  backend.list.mockReturnValueOnce(older.promise).mockResolvedValueOnce(ok([session("cursor", "Newer")]));
  const pending = refreshExternalSessions();
  await refreshExternalSessions();
  older.resolve(ok([session("codex", "Older")]));
  await pending;
  expect(useAgents.getState().external.map((s) => s.title)).toEqual(["Newer"]);
});

it.each(["project", "remote", "disconnect"])("ignores discovery after %s changes", async (change) => {
  const pending = deferred<ReturnType<typeof ok<ExternalSession[]>>>();
  backend.list.mockReturnValue(pending.promise);
  const refresh = refreshExternalSessions();
  if (change === "project") useProject.setState({ project: project("/other") });
  if (change === "remote") useRemote.setState({ session: { id: "other" } as unknown as RemoteSession });
  if (change === "disconnect") disconnect();
  pending.resolve(ok([session("codex", "Stale")]));
  await refresh;
  expect(useAgents.getState().external).toEqual([]);
});

it("ignores stale discovery failures after switching projects", async () => {
  const pending = deferred<ReturnType<typeof ok<ExternalSession[]>>>();
  backend.list.mockReturnValue(pending.promise);
  const refresh = refreshExternalSessions();
  useProject.setState({ project: project("/other") });
  pending.reject(new Error("Old project's error"));
  await refresh;
  expect(useAgents.getState().externalError).toBeNull();
});

it("does not import into another project after an access check finishes", async () => {
  const pending = deferred<{ status: "allowed" }>();
  const dispose = registerAgentSessionAccessProvider({
    id: "slow-access",
    matches: (provider) => provider === "cursor",
    getSnapshot: () => ({ status: "checking" }),
    subscribe: () => () => {},
    refresh: () => pending.promise,
  });
  try {
    const importing = importExternalSession("cursor", "saved");
    useProject.setState({ project: project("/other") });
    pending.resolve({ status: "allowed" });
    await importing;
    expect(backend.import).not.toHaveBeenCalled();
    expect(backend.open).not.toHaveBeenCalled();
  } finally {
    dispose();
  }
});

it("does not open an import response in a different remote session", async () => {
  const pending = deferred<ReturnType<typeof ok<AgentTask>>>();
  backend.import.mockReturnValue(pending.promise);
  const importing = importExternalSession("opencode", "saved");
  await waitFor(() => expect(backend.import).toHaveBeenCalledOnce());
  useRemote.setState({ session: { id: "other" } as unknown as RemoteSession });
  pending.resolve(ok(task("stale")));
  await importing;
  expect(useAgents.getState().tasks.has("stale")).toBe(false);
  expect(backend.open).not.toHaveBeenCalled();
});

it("clears external sessions and discovery errors on disconnect", () => {
  useAgents.setState({ external: [session("codex")], externalError: "Old error" });
  disconnect();
  expect(useAgents.getState().external).toEqual([]);
  expect(useAgents.getState().externalError).toBeNull();
});

it("reloads on a remote change even when the project path stays the same", async () => {
  render(<SessionsView />);
  await waitFor(() => expect(backend.list).toHaveBeenCalledOnce());
  await act(async () => {
    useRemote.setState({ session: { id: "other" } as unknown as RemoteSession });
  });
  await waitFor(() => expect(backend.list).toHaveBeenCalledTimes(2));
});

it("does not rediscover a session imported while discovery was in flight", async () => {
  const pending = deferred<ReturnType<typeof ok<ExternalSession[]>>>();
  backend.list.mockReturnValue(pending.promise);
  const discovering = refreshExternalSessions();
  await importExternalSession("cursor", "cursor-session");
  pending.resolve(ok([session("cursor")]));
  await discovering;
  expect(useAgents.getState().external).toEqual([]);
  expect(useAgents.getState().tasks.has("imported")).toBe(true);
});

it("allows retry after a refresh finishes during a failed import", async () => {
  const pending = deferred<ReturnType<typeof ok<AgentTask>>>();
  backend.list.mockResolvedValue(ok([session("cursor", "Resume after refresh")]));
  backend.import.mockReturnValueOnce(pending.promise);
  render(<SessionsView />);
  fireEvent.click(await screen.findByRole("button", { name: "Continue here: Resume after refresh" }));
  await waitFor(() => expect(backend.import).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Refresh sessions" }));
  await waitFor(() => expect(backend.list).toHaveBeenCalledTimes(2));
  await act(async () => {
    pending.reject(new Error("Try again"));
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
  expect(screen.getByRole("button", { name: "Continue here: Resume after refresh" })).not.toBeDisabled();
});

it("shows the newest tasks first and puts missing dates last", async () => {
  const tasks = [task("unknown"), task("old", { createdMs: 10 }), task("recent", { updatedMs: 20 })];
  useAgents.setState({ tasks: new Map(tasks.map((t) => [t.id, t])) });
  render(<SessionsView />);
  await waitFor(() => expect(backend.list).toHaveBeenCalledOnce());
  expect(screen.getAllByRole("article").map((row) => row.querySelector("[title]")?.textContent)).toEqual([
    "recent",
    "old",
    "unknown",
  ]);
});

it("preserves discovered sessions and scopes provider errors to the selected filter", async () => {
  backend.list.mockResolvedValue(
    ok({
      sessions: [session("codex", "Available session")],
      errors: [{ provider: "cursor", message: "Sign in to list sessions" }],
    }),
  );
  render(<SessionsView />);
  expect(await screen.findByText("Available session")).toBeTruthy();
  expect(screen.getByRole("alert")).toHaveTextContent("Cursor: Sign in to list sessions");
  fireEvent.click(screen.getByRole("button", { name: "Codex" }));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cursor" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Sign in to list sessions");
  expect(screen.queryByText("No matching sessions")).toBeNull();
  backend.list.mockResolvedValue(ok([session("cursor", "Ready after login")]));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Ready after login")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("omits dates when a provider reports the unknown timestamp as zero", async () => {
  backend.list.mockResolvedValue(ok([{ ...session("cursor", "No date"), updatedMs: 0 }]));
  render(<SessionsView />);
  await screen.findByText("No date");
  expect(screen.getByRole("article").textContent).not.toMatch(/\d+d/);
});

it("keeps missing providers quiet while allowing available sessions to continue", async () => {
  backend.list.mockResolvedValue(
    ok({
      sessions: [session("codex", "Working conversation")],
      errors: [
        { provider: "cursor", kind: "unavailable", message: "Install Cursor CLI to discover its sessions." },
        { provider: "opencode", kind: "unavailable", message: "Install OpenCode to discover its sessions." },
      ],
    }),
  );
  render(<SessionsView />);
  const continueButton = await screen.findByRole("button", { name: "Continue here: Working conversation" });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  const summary = screen.getByText("Unavailable providers", { exact: false });
  expect(summary.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(continueButton);
  await waitFor(() => expect(backend.import).toHaveBeenCalledWith("codex", "codex-session"));
});

it("explains an unavailable selected provider and refreshes when it becomes available", async () => {
  backend.list.mockResolvedValue(
    ok({
      sessions: [],
      errors: [{ provider: "cursor", kind: "unavailable", message: "Cursor does not support saved sessions." }],
    }),
  );
  render(<SessionsView />);
  await screen.findByText("Unavailable providers", { exact: false });
  fireEvent.click(screen.getByRole("button", { name: "Cursor" }));
  expect(screen.getByText("Unavailable providers", { exact: false }).closest("details")).toHaveAttribute("open");
  expect(screen.getByText("Cursor: Cursor does not support saved sessions.")).toBeVisible();
  expect(screen.queryByText("No matching sessions")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  backend.list.mockResolvedValue(ok([session("cursor", "Installed and ready")]));
  fireEvent.click(screen.getByRole("button", { name: "Refresh sessions" }));
  expect(await screen.findByText("Installed and ready")).toBeVisible();
  expect(screen.queryByText("Unavailable providers", { exact: false })).toBeNull();
});

it("still exposes genuine failures when another provider is unavailable", async () => {
  backend.list.mockResolvedValue(
    ok({
      sessions: [session("codex", "Still usable")],
      errors: [
        { provider: "cursor", kind: "unavailable", message: "Cursor CLI is not installed." },
        { provider: "opencode", kind: "failed", message: "Sign in to OpenCode." },
      ],
    }),
  );
  render(<SessionsView />);
  await screen.findByText("Still usable");
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByRole("alert")).toHaveTextContent("OpenCode: Sign in to OpenCode.");
  expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Cursor" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it("automatically reveals other-project sessions when this project is empty and opens their project", async () => {
  const openProjectPath = vi.fn();
  const dispose = registerAction({
    id: "file.openProjectPath",
    title: "Open Project Path",
    run: (ctx) => openProjectPath(ctx.arg),
  });
  try {
    useProject.setState({ project: project("/Users/me/Primer") });
    backend.list.mockResolvedValue(
      ok([
        {
          provider: "codex",
          sessionId: "codex-other",
          title: "Fix Coldwave sessions",
          cwd: "/Users/me/Coldwave",
          updatedMs: 1_000,
        },
        {
          provider: "cursor",
          sessionId: "cursor-other",
          title: "Citadel auth refactor",
          cwd: "/Users/me/Citadel",
          updatedMs: 900,
        },
      ]),
    );
    render(<SessionsView />);
    expect(await screen.findByText("Fix Coldwave sessions")).toBeVisible();
    expect(screen.getByText("Citadel auth refactor")).toBeVisible();
    expect(screen.getByText("Coldwave")).toBeVisible();
    expect(screen.getByText("Citadel")).toBeVisible();
    expect(screen.getByText("No sessions in this project — showing other projects")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Open project: Fix Coldwave sessions" }));
    await waitFor(() => expect(openProjectPath).toHaveBeenCalledWith("/Users/me/Coldwave"));
    expect(backend.import).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "This project" }));
    expect(screen.getByText("No matching sessions")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "All projects" }));
    expect(screen.getByText("Fix Coldwave sessions")).toBeVisible();
  } finally {
    dispose();
  }
});
