import { beforeEach, it, expect, vi } from "vitest";
import { commands, type ProjectInfo } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { useDatabase } from "../store";
import { restoreInsight, restoredInsights } from "./restore";
import { defaultConfig, type InsightData } from "./model";
const mocks = vi.hoisted(() => ({
  open: vi.fn<(...args: unknown[]) => Promise<void>>(),
  editors: vi.fn(() => [] as unknown[]),
  notify: vi.fn(),
}));
vi.mock("@/editor/api", async (original) => ({
  ...(await original<typeof import("@/editor/api")>()),
  editorsFor: mocks.editors,
}));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  editorService: () => ({ openFile: mocks.open }),
  notifications: () => ({ notify: mocks.notify }),
}));
const data: InsightData = {
  columns: [{ name: "x", type: "INT64" }],
  rows: [["1"]],
  query: { sourceId: "s", driver: "sqlite", sql: "select 1", schema: "saved-schema" },
  coverage: { pageIndex: 0, loadedRows: 1 },
};
const saved = {
  version: 1 as const,
  id: "one",
  name: "saved",
  updatedAt: "now",
  query: data.query,
  columns: data.columns,
  config: defaultConfig(data),
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  useProject.setState({
    project: { root: "/fixture", sessionId: "session", trusted: true } as ProjectInfo,
    opening: false,
  });
  useRemote.setState({ session: null });
  useDatabase.setState({ sources: [{ id: "s", driver: "sqlite" }], consoles: {}, consoleSchemas: {} });
  restoredInsights.clear();
  mocks.open.mockResolvedValue();
  mocks.editors.mockReturnValue([]);
  vi.spyOn(commands, "dbConsolePath").mockResolvedValue({ status: "ok", data: "/console.sql" });
});
it("cancels during the nested console-path request before opening or binding an editor", async () => {
  const gate = deferred<{ status: "ok"; data: string }>();
  let calls = 0;
  vi.mocked(commands.dbConsolePath).mockImplementation(() =>
    ++calls === 2 ? gate.promise : Promise.resolve({ status: "ok", data: "/console.sql" }),
  );
  const abort = new AbortController();
  const pending = restoreInsight(saved, abort.signal);
  const rejected = expect(pending).rejects.toBeDefined();
  await vi.waitFor(() => expect(calls).toBe(2));
  abort.abort();
  gate.resolve({ status: "ok", data: "/console.sql" });
  await rejected;
  expect(mocks.open).not.toHaveBeenCalled();
  expect(useDatabase.getState().consoleSchemas).toEqual({});
});
it("passes cancellation into editor opening and applies no saved settings after it is cancelled", async () => {
  const gate = deferred<void>();
  mocks.open.mockReturnValue(gate.promise);
  const abort = new AbortController();
  const pending = restoreInsight(saved, abort.signal);
  const rejected = expect(pending).rejects.toBeDefined();
  await vi.waitFor(() => expect(mocks.open).toHaveBeenCalled());
  expect(mocks.open.mock.calls[0]?.[1]).toMatchObject({ signal: abort.signal, asText: true });
  abort.abort();
  gate.resolve();
  await rejected;
  expect(mocks.editors).not.toHaveBeenCalled();
  expect(useDatabase.getState().consoleSchemas).toEqual({});
  expect(restoredInsights.size).toBe(0);
});
it("does not insert SQL into an editor that mounts after cancellation", async () => {
  const dispatch = vi.fn(),
    focus = vi.fn();
  const abort = new AbortController();
  const pending = restoreInsight(saved, abort.signal);
  const rejected = expect(pending).rejects.toBeDefined();
  await vi.waitFor(() => expect(mocks.editors).toHaveBeenCalled());
  abort.abort();
  mocks.editors.mockReturnValue([{ view: { dispatch, focus } }]);
  await rejected;
  expect(dispatch).not.toHaveBeenCalled();
  expect(focus).not.toHaveBeenCalled();
  expect(useDatabase.getState().consoleSchemas).toEqual({});
  expect(restoredInsights.size).toBe(0);
});
