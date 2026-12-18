import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataWorkspace, DataWorkspaceRail } from "./DataWorkspace";
import { useDatabase } from "./store";
import { workspaceTitle } from "./workspaceInput";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { databaseScopeKey } from "./scope";
import { provideEditorService, type EditorInput } from "@/workbench/contributions";
import type { DbDriver, DbDriverCapabilities, RemoteSession } from "@/platform/ipc";

const api = vi.hoisted(() => ({
  capabilities: vi.fn(),
  console: vi.fn(),
  connect: vi.fn(),
  completion: vi.fn(),
  explain: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<object>()),
  commands: {
    dbCapabilities: api.capabilities,
    dbConsolePath: api.console,
    dbConnect: api.connect,
    dbCompletion: api.completion,
    dbExplain: api.explain,
    dbSetManualCommit: api.transaction,
  },
}));
vi.mock("./DatabaseView", () => ({ DatabaseView: () => <div>Source explorer</div> }));
vi.mock("./DataBrowser", () => ({
  DataBrowser: ({ source }: { source: { id: string } }) => <div data-testid="browser">{source.id}</div>,
}));
const ok = <T,>(data: T) => ({ status: "ok" as const, data });
const sql: DbDriverCapabilities = {
  queryLanguage: "sql",
  tableBrowser: true,
  keyBrowser: false,
  documentBrowser: false,
  transactions: true,
  rowEditing: true,
  explain: true,
};
const input: EditorInput = {
  kind: "database-workspace",
  key: "workspace",
  data: { sourceId: "fixture", root: "/fixture" },
};
const openFile = vi.fn();
const fixture = (driver: DbDriver) =>
  useDatabase.setState({
    loaded: true,
    sources: [{ id: "fixture", name: "Disposable fixture", driver, host: "localhost" }],
    connected: new Set(),
    consoles: {},
    manualCommit: new Set(),
  });
beforeEach(() => {
  vi.resetAllMocks();
  useRemote.setState({ session: null });
  useProject.setState({ opening: false });
  useProject.setState({ project: { root: "/fixture", name: "Fixture", trusted: true, isGit: false, settings: {} } });
  fixture("postgres");
  api.capabilities.mockResolvedValue(ok(sql));
  api.console.mockResolvedValue(ok("/fixture/console.sql"));
  provideEditorService({
    openFile,
    openInput: vi.fn(),
    activePath: () => null,
    activeCursor: () => null,
    saveAll: vi.fn(),
  });
});

describe("native data workspace", () => {
  it("keeps the compact explorer available without a redundant workspace button", () => {
    render(<DataWorkspaceRail />);
    expect(screen.getByText("Source explorer")).toBeVisible();
    expect(screen.getByRole("button", { name: "Source overview" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open Ledger" })).toBeNull();
    expect(api.connect).not.toHaveBeenCalled();
  });
  it("shows source connection state without opening a database or console", () => {
    render(<DataWorkspace input={{ ...input, data: { sourceId: null, root: "/fixture" } }} />);
    expect(screen.getByRole("heading", { name: "Ledger" })).toBeVisible();
    expect(workspaceTitle({ ...input, data: { sourceId: null, root: "/fixture" } })).toBe("Ledger");
    expect(workspaceTitle(input)).toBe("Disposable fixture");
    const source = within(screen.getByRole("button", { name: /Disposable fixture/ }));
    expect(source.getByText("Not connected")).toBeVisible();
    act(() => useDatabase.setState({ connected: new Set(["fixture"]) }));
    expect(source.getByText("Connected")).toBeVisible();
    expect(api.capabilities).not.toHaveBeenCalled();
    expect(api.connect).not.toHaveBeenCalled();
    expect(api.console).not.toHaveBeenCalled();
  });
  it("opens the existing SQL console without connecting or duplicating the query engine", async () => {
    render(<DataWorkspace input={input} />);
    await screen.findByRole("button", { name: "Open Query Console" });
    expect(api.connect).not.toHaveBeenCalled();
    expect(api.console).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open Query Console" }));
    await waitFor(() => expect(openFile).toHaveBeenCalledWith("/fixture/console.sql", { focus: true }));
    expect(useDatabase.getState().consoles["/fixture/console.sql"]).toBe("fixture");
  });
  it.each(["redis", "couchbase"] as const)(
    "uses the host capabilities for %s instead of offering unsupported SQL workflows",
    async (driver) => {
      fixture(driver);
      api.capabilities.mockResolvedValue(
        ok({
          ...sql,
          queryLanguage: driver === "redis" ? null : "sqlpp",
          tableBrowser: false,
          keyBrowser: driver === "redis",
          documentBrowser: driver === "couchbase",
          transactions: false,
          rowEditing: false,
          explain: false,
        }),
      );
      render(<DataWorkspace input={input} />);
      expect(await screen.findByTestId("browser")).toHaveTextContent("fixture");
      expect(screen.queryByRole("button", { name: "Open Query Console" })).toBeNull();
      expect(screen.queryByRole("button", { name: "SQL++ Console" }) !== null).toBe(driver === "couchbase");
      expect(api.connect).not.toHaveBeenCalled();
    },
  );
  it("rejects stale capability replies when the source is removed or project changes", async () => {
    let resolve!: (value: ReturnType<typeof ok<DbDriverCapabilities>>) => void;
    api.capabilities.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    render(<DataWorkspace input={input} />);
    act(() => useDatabase.setState({ sources: [] }));
    expect(screen.getByText("Data source is no longer available")).toBeVisible();
    await act(async () => resolve(ok(sql)));
    expect(screen.queryByRole("button", { name: "Open Query Console" })).toBeNull();
    act(() =>
      useProject.setState({ project: { root: "/other", name: "Other", trusted: true, isGit: false, settings: {} } }),
    );
    expect(screen.getByText("Open this workspace in its original project")).toBeVisible();
  });
  it("can retry a capability failure without making a database connection", async () => {
    api.capabilities.mockRejectedValueOnce(new Error("host unavailable"));
    render(<DataWorkspace input={input} />);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: "Open Query Console" });
    expect(api.connect).not.toHaveBeenCalled();
  });
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe("capability session freshness", () => {
  it.each([
    { identity: "backend session", previous: "completed" },
    { identity: "backend session", previous: "pending" },
    { identity: "legacy snapshot", previous: "completed" },
    { identity: "legacy snapshot", previous: "pending" },
  ] as const)(
    "refreshes $previous capabilities after same-route $identity replacement",
    async ({ identity, previous }) => {
      const initial = deferred<ReturnType<typeof ok<DbDriverCapabilities>>>();
      const replacement = deferred<ReturnType<typeof ok<DbDriverCapabilities>>>();
      api.capabilities.mockReturnValueOnce(initial.promise).mockReturnValueOnce(replacement.promise);
      const session: RemoteSession = {
        target: { kind: "ssh", config: "same-host" },
        root: "/fixture",
        host: "same-host",
        os: "linux",
        commands: [],
      };
      useRemote.setState({ session });
      useProject.setState({
        project: {
          ...useProject.getState().project!,
          sessionId: identity === "backend session" ? "session-a" : undefined,
        },
      });
      render(
        <DataWorkspace
          input={{ ...input, data: { root: "/fixture", sourceId: "fixture", scope: databaseScopeKey() } }}
        />,
      );
      expect(api.capabilities).toHaveBeenCalledOnce();
      if (previous === "completed") {
        await act(async () => initial.resolve(ok(sql)));
        expect(screen.getByText("Transactions").nextElementSibling).toHaveTextContent("Supported");
      }
      await act(async () => useProject.setState({ opening: true }));
      await act(async () => {
        useRemote.setState({ session: { ...session } });
        useProject.setState({
          project: {
            ...useProject.getState().project!,
            sessionId: identity === "backend session" ? "session-b" : undefined,
          },
        });
      });
      expect(api.capabilities).toHaveBeenCalledOnce();
      await act(async () => {
        useDatabase.setState({ loaded: false, sources: [] });
        fixture("postgres");
        useProject.setState({ opening: false });
      });
      await waitFor(() => expect(api.capabilities).toHaveBeenCalledTimes(2));
      expect(screen.getByRole("status", { name: "Loading Ledger" })).toBeVisible();
      if (previous === "pending") await act(async () => initial.resolve(ok(sql)));
      expect(screen.queryByRole("button", { name: "Open Query Console" })).toBeNull();
      await act(async () =>
        replacement.resolve(ok({ ...sql, transactions: false, rowEditing: false, explain: false })),
      );
      expect(screen.getByText("Transactions").nextElementSibling).toHaveTextContent("Not supported");
      expect(screen.getByText("Row editing").nextElementSibling).toHaveTextContent("Read-only");
      expect(api.capabilities.mock.calls).toEqual([["fixture"], ["fixture"]]);
    },
  );

  it("rejects a pending legacy capability reply after an opening transition batched into one render", async () => {
    const initial = deferred<ReturnType<typeof ok<DbDriverCapabilities>>>();
    const replacement = deferred<ReturnType<typeof ok<DbDriverCapabilities>>>();
    api.capabilities.mockReturnValueOnce(initial.promise).mockReturnValueOnce(replacement.promise);
    const project = useProject.getState().project;
    render(<DataWorkspace input={input} />);
    expect(api.capabilities).toHaveBeenCalledOnce();
    await act(async () => {
      useProject.setState({ opening: true });
      useDatabase.setState({ loaded: false, sources: [] });
      fixture("postgres");
      useProject.setState({ opening: false });
    });
    expect(useProject.getState().project).toBe(project);
    await waitFor(() => expect(api.capabilities).toHaveBeenCalledTimes(2));
    await act(async () => initial.resolve(ok(sql)));
    expect(screen.getByRole("status", { name: "Loading Ledger" })).toBeVisible();
    await act(async () => replacement.resolve(ok({ ...sql, transactions: false })));
    expect(screen.getByText("Transactions").nextElementSibling).toHaveTextContent("Not supported");
  });
});
