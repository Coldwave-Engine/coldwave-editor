import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import type { DataSource, RemoteSession } from "@/platform/ipc";
import { activate } from "./index";
import { DatabaseView } from "./DatabaseView";
import { DataWorkspace } from "./DataWorkspace";
import { consoleExtension } from "./console";
import { databaseScopeKey } from "./scope";
import { useDatabase } from "./store";

const api = vi.hoisted(() => ({ sources: vi.fn(), connected: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => {
  const module = await original<typeof import("@/platform/ipc")>();
  return { ...module, commands: { ...module.commands, dbSources: api.sources, dbConnected: api.connected } };
});
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 24,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, start: index * 24, key: index })),
    scrollToIndex: () => {},
    measure: () => {},
  }),
}));
const ok = <T,>(data: T) => ({ status: "ok" as const, data });
const source: DataSource = { id: "one", name: "Existing source", driver: "postgres" };
const recovered = { ...source, name: "Recovered source" };
const remote = (): RemoteSession => ({
  target: { kind: "ssh", config: "same-host" },
  root: "/same",
  host: "same-host",
  os: "linux",
  commands: [],
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
function Console() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        extensions: [
          consoleExtension({ doc: 1, path: "/same/query.sql", language: "sql", uiMode: "SQL", readOnly: false }),
        ],
      }),
    });
    return () => view.destroy();
  }, []);
  return <div ref={host} />;
}
const views = [
  { name: "DatabaseView", mount: () => <DatabaseView /> },
  {
    name: "DataWorkspace",
    mount: () => (
      <DataWorkspace
        input={{
          kind: "database-workspace",
          key: "home",
          data: { root: "/same", sourceId: null, scope: databaseScopeKey() },
        }}
      />
    ),
  },
  { name: "ConsoleBar", mount: () => <Console /> },
];
let deactivate: () => void;
beforeEach(async () => {
  vi.resetAllMocks();
  useProject.setState({
    project: { root: "/same", name: "Same", trusted: true, isGit: false, settings: {} },
    opening: false,
  });
  useRemote.setState({ session: null });
  useDatabase.setState(useDatabase.getInitialState(), true);
  useDatabase.setState({ loaded: true, sources: [source] });
  api.sources.mockResolvedValue(ok([recovered]));
  api.connected.mockResolvedValue(ok([]));
  deactivate = activate();
  // The Database window asks once on its own whether the project has sources, to decide its place
  // on the stripe. The tests below count the requests of the views.
  await waitFor(() => expect(api.sources).toHaveBeenCalledOnce());
  await act(async () => {});
  api.sources.mockClear();
});
afterEach(() => {
  deactivate();
  useProject.setState({ project: null, opening: false });
  useRemote.setState({ session: null });
});

for (const view of views) {
  it.each(["failed opening", "same-root reconnect"] as const)(
    `${view.name} resumes source loading after %s without remounting`,
    async (transition) => {
      if (transition === "same-root reconnect") useRemote.setState({ session: remote() });
      useDatabase.setState({ loaded: true, sources: [source] });
      const project = useProject.getState().project;
      const mounted = render(view.mount());
      const host = mounted.container.firstElementChild;
      await act(async () => {});
      expect(api.sources).not.toHaveBeenCalled();
      await act(async () => useProject.setState({ opening: true }));
      expect(useDatabase.getState().loaded).toBe(false);
      expect(api.sources).not.toHaveBeenCalled();
      if (transition === "same-root reconnect") {
        await act(async () => {
          useRemote.setState({ session: remote() });
          useProject.setState({ project: { ...project! } });
        });
        expect(api.sources).not.toHaveBeenCalled();
      } else expect(useProject.getState().project).toBe(project);
      await act(async () => useProject.setState({ opening: false }));
      await waitFor(() => expect(api.sources).toHaveBeenCalledOnce());
      await waitFor(() => expect(useDatabase.getState().sources).toEqual([recovered]));
      expect(mounted.container.firstElementChild).toBe(host);
      if (view.name === "ConsoleBar") {
        const picker = screen.getByRole("button", { name: "Data source" });
        expect(picker).toBeEnabled();
        fireEvent.click(picker);
        expect(await screen.findByRole("option", { name: /Recovered source/ })).toBeVisible();
      } else expect(screen.getByText("Recovered source")).toBeVisible();
    },
  );
}

it("shares one recovery request across mounted views and ignores a late pre-transition response", async () => {
  const stale = deferred<ReturnType<typeof ok<DataSource[]>>>();
  api.sources.mockReturnValueOnce(stale.promise);
  useDatabase.setState({ loaded: false, sources: [] });
  render(
    <>
      <DatabaseView />
      <DataWorkspace input={{ kind: "database-workspace", key: "home", data: { root: "/same", sourceId: null } }} />
    </>,
  );
  await waitFor(() => expect(api.sources).toHaveBeenCalledOnce());
  await act(async () => useProject.setState({ opening: true }));
  expect(api.sources).toHaveBeenCalledOnce();
  await act(async () => useProject.setState({ opening: false }));
  await waitFor(() => expect(api.sources).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(useDatabase.getState().sources).toEqual([recovered]));
  await act(async () => stale.resolve(ok([{ ...source, name: "Stale source" }])));
  expect(useDatabase.getState().sources).toEqual([recovered]);
  expect(screen.queryByText("Stale source")).toBeNull();
  expect(api.connected).toHaveBeenCalledTimes(2);
});

it("keeps a recovery failure retryable without an automatic request loop", async () => {
  render(<DatabaseView />);
  await act(async () => useProject.setState({ opening: true }));
  api.sources.mockRejectedValueOnce(new Error("Recovery unavailable"));
  await act(async () => useProject.setState({ opening: false }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Recovery unavailable");
  expect(api.sources).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Recovered source")).toBeVisible();
  expect(api.sources).toHaveBeenCalledTimes(2);
});

it("recovers an in-flight load after an opening transition batched into one render", async () => {
  const stale = deferred<ReturnType<typeof ok<DataSource[]>>>();
  api.sources.mockReturnValueOnce(stale.promise);
  useDatabase.setState({ loaded: false, sources: [] });
  render(<DatabaseView />);
  await waitFor(() => expect(api.sources).toHaveBeenCalledOnce());
  await act(async () => {
    useProject.setState({ opening: true });
    useProject.setState({ opening: false });
  });
  await waitFor(() => expect(api.sources).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("Recovered source")).toBeVisible();
  await act(async () => stale.resolve(ok([source])));
  expect(useDatabase.getState().sources).toEqual([recovered]);
});
