import { beforeEach, it, expect, vi } from "vitest";
import { useProject } from "@/platform/project";
import type { ProjectInfo } from "@/platform/ipc";
import { defaultConfig, type InsightData } from "./model";
const mocks = vi.hoisted(() => ({
  open: vi.fn(async () => {}),
  editors: vi.fn(() => [] as unknown[]),
  schema: vi.fn(),
  path: vi.fn(async () => "/console.sql"),
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  commands: { dbConsolePath: () => mocks.path() },
  call: (p: unknown) => p,
}));
vi.mock("@/editor/api", () => ({ editorsFor: mocks.editors }));
vi.mock("../store", () => ({
  sourceById: () => ({ id: "s" }),
  openConsoleWith: mocks.open,
  setConsoleSchema: mocks.schema,
}));
import { restoreInsight, restoredInsights } from "./restore";
const data: InsightData = {
  columns: [{ name: "x", type: "INT64" }],
  rows: [["1"]],
  query: { sourceId: "s", driver: "postgres", sql: "select 1" },
  coverage: { pageIndex: 0, loadedRows: 1 },
};
const saved = {
  version: 1 as const,
  id: "s1",
  name: "saved",
  updatedAt: "now",
  query: data.query,
  columns: data.columns,
  config: defaultConfig(data),
};
beforeEach(() => {
  vi.clearAllMocks();
  restoredInsights.clear();
  mocks.editors.mockReturnValue([]);
  useProject.setState({ project: { root: "/fixture", trusted: true } as ProjectInfo, opening: false });
});
it("does not report success if the editor never opens", async () => {
  await expect(restoreInsight(saved)).rejects.toThrow("could not be opened");
  expect(restoredInsights.size).toBe(0);
});
it("restores the exact query without executing SQL", async () => {
  mocks.editors.mockReturnValue([
    { view: { state: { selection: { main: { from: 0, to: 8 } }, sliceDoc: () => "select 1" } } },
  ]);
  expect(await restoreInsight(saved)).toMatchObject({ requiresRun: true, queryExecuted: false });
  expect(mocks.open).toHaveBeenCalledWith("s", "select 1", undefined);
  expect(restoredInsights.size).toBe(1);
});
