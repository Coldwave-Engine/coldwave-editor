import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, it, expect } from "vitest";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import type { ProjectInfo } from "@/platform/ipc";
import { insightController } from "./controller";
import { useInsightResult } from "./targets";
import { restoredInsights } from "./restore";
import { defaultConfig, type InsightData, type SavedInsight } from "./model";
const query = { sourceId: "s", driver: "postgres", sql: "select region, day, amount from source" };
function page(index: number): InsightData {
  return {
    query,
    columns: [
      { name: "region", type: "STRING" },
      { name: "day", type: "STRING" },
      { name: "amount", type: "INT64" },
    ],
    rows: [["North", "Monday", String(index + 2)]],
    coverage: { pageIndex: index, loadedRows: 1, totalRows: "2", hasMore: index === 0 },
  };
}
const show = () => {};
beforeEach(() => {
  insightController.clear();
  restoredInsights.clear();
  useRemote.setState({ session: null });
  useProject.setState({
    project: { root: "/fixture", sessionId: "one", trusted: true } as ProjectInfo,
    opening: false,
  });
});
describe("mounted insight page lifecycle", () => {
  it("preserves Line, Sum, title and custom axes while retiring the old page and selection", () => {
    const first = page(0);
    const { result, rerender } = renderHook(({ data }) => useInsightResult(data, show, "source-v1", "result-1"), {
      initialProps: { data: first as InsightData | null },
    });
    const old = result.current!;
    act(() => {
      insightController.update(old, 1, { kind: "line", aggregate: "sum", title: "Weekly revenue", x: 1, y: 2 });
      insightController.drill(old, 2, { column: 0, value: "North" });
    });
    rerender({ data: null });
    expect(result.current).toBeNull();
    rerender({ data: page(1) });
    expect(result.current).not.toBe(old);
    expect(() => insightController.get(old)).toThrow("no longer available");
    const next = insightController.get(result.current!);
    expect(next.config).toMatchObject({ kind: "line", aggregate: "sum", title: "Weekly revenue", x: 1, y: 2 });
    expect(next.selection).toBeNull();
    expect(next.revision).toBe(1);
    expect(next.data.coverage.pageIndex).toBe(1);
  });
  it("preserves restored saved settings on the next page and remount", () => {
    const first = page(0);
    const saved: SavedInsight = {
      version: 1,
      id: "saved",
      name: "Saved revenue",
      updatedAt: "now",
      query,
      columns: first.columns,
      config: { ...defaultConfig(first), kind: "line", aggregate: "sum", x: 1, y: 2, title: "Saved revenue" },
    };
    restoredInsights.set(JSON.stringify([query.sourceId, query.sql]), saved);
    const mounted = renderHook(({ data }) => useInsightResult(data, show, "source-v1", "result-1"), {
      initialProps: { data: first },
    });
    expect(insightController.get(mounted.result.current!).config).toEqual(saved.config);
    mounted.rerender({ data: page(1) });
    expect(insightController.get(mounted.result.current!).config).toEqual(saved.config);
    mounted.unmount();
    const nextPage = page(1);
    const reopened = renderHook(() => useInsightResult(nextPage, show, "source-v1", "result-1"));
    expect(insightController.get(reopened.result.current!).config).toEqual(saved.config);
  });
  it("does not transfer mappings to another result, project session or incompatible schema", () => {
    const first = page(0);
    const { result, rerender } = renderHook(
      ({ data, identity }) => useInsightResult(data, show, "source-v1", identity),
      { initialProps: { data: first, identity: "result-1" } },
    );
    const old = result.current!;
    act(() => {
      insightController.update(old, 1, { kind: "line", aggregate: "sum", title: "private", x: 1, y: 2 });
    });
    rerender({ data: first, identity: "result-2" });
    expect(result.current).not.toBe(old);
    expect(insightController.get(result.current!).config.kind).toBe("bar");
    rerender({
      data: { ...page(1), columns: [{ name: "amount", type: "INT64" }], rows: [["3"]] },
      identity: "result-1",
    });
    expect(insightController.get(result.current!).config.x).toBe(0);
    act(() => useProject.setState({ project: { root: "/fixture", sessionId: "two", trusted: true } as ProjectInfo }));
    rerender({ data: page(0), identity: "result-1" });
    expect(insightController.get(result.current!).config.title).toBe("");
  });
});
