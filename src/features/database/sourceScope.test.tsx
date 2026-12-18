import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadSources, openConsole, saveSource, useDatabase } from "./store";
import { SourceDialog } from "./SourceDialog";
import { DataWorkspace } from "./DataWorkspace";
import { openWorkspace } from "./workspaceInput";
import { captureDatabaseScope, watchDatabaseScope } from "./scope";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { provideEditorService } from "@/workbench/contributions";
import type { DataSource, RemoteSession } from "@/platform/ipc";

const api = vi.hoisted(() => ({
  sources: vi.fn(),
  connected: vi.fn(),
  saveSource: vi.fn(),
  saveSources: vi.fn(),
  password: vi.fn(),
  ssh: vi.fn(),
  test: vi.fn(),
  capabilities: vi.fn(),
  consolePath: vi.fn(),
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<object>()),
  commands: {
    dbSources: api.sources,
    dbConnected: api.connected,
    dbSaveSource: api.saveSource,
    dbSaveSources: api.saveSources,
    dbSetPassword: api.password,
    dbSetSshSecret: api.ssh,
    dbTest: api.test,
    dbCapabilities: api.capabilities,
    dbConsolePath: api.consolePath,
    // Activation lists the consoles folder in the Project view, again when the remote changes.
    dbConsolesDir: async () => ({ status: "ok", data: "/consoles" }),
    // The JDBC page lists the drivers the host knows as soon as it is shown.
    dbJdbcDrivers: async () => ({ status: "ok", data: [] }),
  },
}));
vi.mock("./DatabaseView", () => ({ DatabaseView: () => null }));
const ok = <T,>(data: T) => ({ status: "ok" as const, data });
const source: DataSource = { id: "one", name: "One", driver: "postgres", host: "localhost" };
const remote = (config: string, commands = ["db_save_source"]): RemoteSession => ({
  target: { kind: "ssh", config },
  root: "/same",
  host: config,
  os: "linux",
  commands,
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
beforeEach(() => {
  vi.resetAllMocks();
  useProject.setState({
    project: { root: "/same", name: "Same", settings: {}, sessionId: "fixture-session" } as never,
    opening: false,
  });
  useRemote.setState({ session: null });
  useDatabase.setState(useDatabase.getInitialState(), true);
  useDatabase.setState({ sources: [source], loaded: true });
  api.sources.mockResolvedValue(ok([source]));
  api.connected.mockResolvedValue(ok([]));
  api.saveSource.mockResolvedValue(ok(null));
  api.saveSources.mockResolvedValue(ok(null));
  api.password.mockResolvedValue(ok(null));
  api.ssh.mockResolvedValue(ok(null));
});
afterEach(() => {
  useProject.setState({ project: null, opening: false });
  useRemote.setState({ session: null });
});

it("keeps metadata failures retryable and retains last source settings", async () => {
  api.sources.mockRejectedValueOnce(new Error("Metadata unavailable"));
  await loadSources();
  expect(useDatabase.getState()).toMatchObject({
    loaded: false,
    sourcesError: "Metadata unavailable",
    sources: [source],
  });
  await loadSources();
  expect(useDatabase.getState()).toMatchObject({ loaded: true, sourcesError: null, sources: [source] });
});

it("shows a visible retry instead of first-source onboarding after a metadata failure", async () => {
  useDatabase.setState({ sources: [], loaded: false });
  api.sources.mockRejectedValueOnce(new Error("Metadata unavailable"));
  render(
    <DataWorkspace input={{ kind: "database-workspace", key: "home", data: { root: "/same", sourceId: null } }} />,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Metadata unavailable");
  expect(screen.queryByText("Add your first data source")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("button", { name: /One/ })).toBeVisible();
});

it.each(["opening", "remote"] as const)(
  "discards late metadata after a %s transition before project publication",
  async (transition) => {
    const pending = deferred<ReturnType<typeof ok<DataSource[]>>>();
    api.sources.mockReturnValueOnce(pending.promise);
    const loading = loadSources();
    await Promise.resolve();
    if (transition === "opening") {
      useProject.setState({ opening: true });
      useProject.setState({ opening: false });
    } else useRemote.setState({ session: remote("B") });
    pending.resolve(ok([{ ...source, name: "Obsolete" }]));
    await loading;
    expect(useDatabase.getState().sources).toEqual([source]);
  },
);

it("sends source and credential changes in one backend operation", async () => {
  await saveSource(source, "db-secret", "ssh-secret");
  expect(api.saveSource).toHaveBeenCalledWith(
    "fixture-session",
    source,
    { value: "db-secret", save: false },
    { value: "ssh-secret", save: false },
  );
  expect(api.saveSources).not.toHaveBeenCalled();
  expect(api.password).not.toHaveBeenCalled();
  expect(api.ssh).not.toHaveBeenCalled();
});

it.each(["opening", "remote"] as const)(
  "never sends follow-up secrets or reloads across a %s transition",
  async (transition) => {
    const pending = deferred<ReturnType<typeof ok<null>>>();
    api.saveSource.mockReturnValueOnce(pending.promise);
    api.saveSources.mockReturnValueOnce(pending.promise);
    const saving = saveSource(source, "db-secret", "ssh-secret").catch((error: unknown) => error);
    if (transition === "opening") {
      useProject.setState({ opening: true });
      useProject.setState({ opening: false });
    } else useRemote.setState({ session: remote("B") });
    pending.resolve(ok(null));
    expect(await saving).toBeInstanceOf(Error);
    expect(api.password).not.toHaveBeenCalled();
    expect(api.ssh).not.toHaveBeenCalled();
    expect(api.sources).not.toHaveBeenCalled();
  },
);

it("fails closed for an older remote without the safe save command", async () => {
  useRemote.setState({ session: remote("old", []) });
  await expect(saveSource(source, "secret")).rejects.toThrow("Update the remote server");
  expect(api.saveSource).not.toHaveBeenCalled();
  expect(api.saveSources).not.toHaveBeenCalled();
  expect(api.password).not.toHaveBeenCalled();
});

it("hides completed and late test results when connection fields change", async () => {
  api.test.mockResolvedValueOnce(ok("fixture-version"));
  render(<SourceDialog initial={source} />);
  fireEvent.click(screen.getByRole("button", { name: "Test Connection" }));
  expect(await screen.findByText("Succeeded: fixture-version")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: "Host:" }), { target: { value: "changed" } });
  expect(screen.queryByText("Succeeded: fixture-version")).toBeNull();
  const pending = deferred<ReturnType<typeof ok<string>>>();
  api.test.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole("button", { name: "Test Connection" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Host:" }), { target: { value: "changed-again" } });
  await act(async () => pending.resolve(ok("obsolete-version")));
  await waitFor(() => expect(screen.getByRole("button", { name: "Test Connection" })).toBeEnabled());
  expect(screen.queryByText("Succeeded: obsolete-version")).toBeNull();
});

it("keys same-root remote workspaces by route and rejects an old-route input", async () => {
  const openInput = vi.fn().mockResolvedValue(undefined);
  provideEditorService({
    openInput,
    openFile: vi.fn(),
    activePath: () => null,
    activeCursor: () => null,
    saveAll: vi.fn(),
  });
  useRemote.setState({ session: remote("A") });
  await openWorkspace();
  const first = openInput.mock.calls[0]![0];
  useRemote.setState({ session: remote("B") });
  await openWorkspace();
  expect(openInput.mock.calls[1]![0].key).not.toBe(first.key);
  render(<DataWorkspace input={first} />);
  expect(screen.getByText("Open this workspace in its original project")).toBeVisible();
  expect(api.capabilities).not.toHaveBeenCalled();
});

it("latches transition invalidation and notifies scope owners even with the same root", () => {
  const changed = vi.fn();
  const stop = watchDatabaseScope(changed);
  const captured = captureDatabaseScope();
  useProject.setState({ opening: true });
  useProject.setState({ opening: false });
  expect(captured.current()).toBe(false);
  useRemote.setState({ session: remote("A") });
  useRemote.setState({ session: remote("B") });
  expect(changed).toHaveBeenCalledTimes(3);
  captured.dispose();
  stop();
});

it("does not bind or open an old console path after the remote route changes", async () => {
  const pending = deferred<ReturnType<typeof ok<string>>>();
  api.consolePath.mockReturnValueOnce(pending.promise);
  const openFile = vi.fn();
  provideEditorService({
    openInput: vi.fn(),
    openFile,
    activePath: () => null,
    activeCursor: () => null,
    saveAll: vi.fn(),
  });
  const opening = openConsole("one");
  useRemote.setState({ session: remote("B") });
  pending.resolve(ok("/same/old-console.sql"));
  await opening;
  expect(openFile).not.toHaveBeenCalled();
  expect(useDatabase.getState().consoles["/same/old-console.sql"]).toBeUndefined();
});

it("clears live data workspace state when the remote target changes at the same root", async () => {
  const { activate } = await import("./index");
  const deactivate = activate();
  try {
    useDatabase.setState({
      loaded: true,
      sources: [source],
      connected: new Set(["one"]),
      dialog: { kind: "source", source },
    });
    useRemote.setState({ session: remote("B") });
    expect(useDatabase.getState()).toMatchObject({ loaded: false, sources: [], dialog: null });
    expect(useDatabase.getState().connected.size).toBe(0);
  } finally {
    deactivate();
  }
});

it("refreshes saved metadata without joining a read started before the source write", async () => {
  const pending = deferred<ReturnType<typeof ok<DataSource[]>>>();
  api.sources.mockReturnValueOnce(pending.promise);
  const oldRead = loadSources();
  await Promise.resolve();
  const updated = { ...source, name: "Updated" };
  api.sources.mockResolvedValue(ok([updated]));
  await saveSource(updated, undefined);
  expect(useDatabase.getState().sources).toEqual([updated]);
  pending.resolve(ok([source]));
  await oldRead;
  expect(useDatabase.getState().sources).toEqual([updated]);
});

it("refuses to dispatch credentials when the project snapshot lacks a backend session identity", async () => {
  useProject.setState({ project: { root: "/same", name: "Old snapshot", settings: {} } as never });
  await expect(saveSource(source, "secret")).rejects.toThrow("Reload this workspace");
  expect(api.saveSource).not.toHaveBeenCalled();
  expect(api.password).not.toHaveBeenCalled();
});
