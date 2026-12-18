import { beforeEach, describe, it, expect, vi } from "vitest";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import type { ProjectInfo } from "@/platform/ipc";
import { insightController } from "./controller";
import { runInsightOperation, insightLibrary } from "./service";
import type { InsightData } from "./model";
const restore = vi.hoisted(() =>
  vi.fn(async (saved: unknown) => ({ insight: saved, requiresRun: true, queryExecuted: false })),
);
vi.mock("./restore", () => ({ restoreInsight: restore }));
const data: InsightData = {
  columns: [
    { name: "region", type: "STRING" },
    { name: "amount", type: "INT64" },
  ],
  rows: [
    ["North", "9007199254740993"],
    ["South", "2"],
  ],
  coverage: { pageIndex: 1, loadedRows: 2, totalRows: "20", hasMore: true },
  query: {
    sourceId: "s",
    driver: "postgres",
    sql: "select * from t",
  },
};
beforeEach(() => {
  localStorage.clear();
  insightController.clear();
  restore.mockClear();
  useRemote.setState({ session: null });
  useProject.setState({ project: { root: "/fixture", trusted: true } as ProjectInfo, opening: false });
});
describe("UI/MCP shared operations", () => {
  it("configures, drills, saves, restores and exports through one service", async () => {
    const show = vi.fn();
    const id = insightController.register(data, show);
    await runInsightOperation("configure", { targetId: id, revision: 1, config: { title: "Revenue", kind: "line" } });
    await runInsightOperation("drill", { targetId: id, revision: 2, selection: { column: 0, value: "North" } });
    const csv = (await runInsightOperation("export", { targetId: id, revision: 3, format: "csv" })) as {
      base64: string;
      rows: number;
      page: number;
    };
    expect(atob(csv.base64)).toContain("9007199254740993");
    expect(atob(csv.base64)).not.toContain("South");
    expect(csv.rows).toBe(1);
    expect(csv.page).toBe(2);
    const saved = (await runInsightOperation("save", { targetId: id, revision: 3, name: "North revenue" })) as {
      id: string;
    };
    expect(insightLibrary().list()[0]?.query).toEqual(data.query);
    expect(JSON.stringify(insightLibrary().list())).not.toContain("9007199254740993");
    const result = await runInsightOperation("restore", { id: saved.id });
    expect(result).toMatchObject({ requiresRun: true, queryExecuted: false });
    expect(restore).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalled();
  });
  it("refuses missing and stale revisions before a mutation", async () => {
    const id = insightController.register(data, () => {});
    await expect(runInsightOperation("configure", { targetId: id, config: { kind: "line" } })).rejects.toThrow(
      "Inspect",
    );
    await runInsightOperation("configure", { targetId: id, revision: 1, config: { kind: "line" } });
    await expect(runInsightOperation("save", { targetId: id, revision: 1, name: "old" })).rejects.toThrow("changed");
    expect(insightLibrary().list()).toEqual([]);
  });
  it("rejects image export if the chart changes while waiting for its render", async () => {
    const id = insightController.register(data, () => {});
    const exporting = runInsightOperation("export", { targetId: id, revision: 1, format: "png" });
    const check = expect(exporting).rejects.toThrow("changed");
    insightController.update(id, 1, { kind: "line" });
    await check;
  });
  it("rejects project opening, untrusted scope and pre-cancelled calls", async () => {
    useProject.setState({ opening: true });
    await expect(runInsightOperation("results")).rejects.toThrow("project changed");
    useProject.setState({ opening: false, project: { root: "/fixture", trusted: false } as ProjectInfo });
    await expect(runInsightOperation("results")).rejects.toThrow("Trust");
    useProject.setState({ project: { root: "/fixture", trusted: true } as ProjectInfo });
    const abort = new AbortController();
    abort.abort();
    await expect(runInsightOperation("results", {}, abort.signal)).rejects.toThrow("project changed");
  });
});
