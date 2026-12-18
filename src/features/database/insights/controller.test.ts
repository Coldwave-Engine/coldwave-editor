import { describe, it, expect } from "vitest";
import { InsightController } from "./controller";
import type { InsightData } from "./model";
const data: InsightData = {
  columns: [
    { name: "region", type: "STRING" },
    { name: "amount", type: "INT64" },
  ],
  rows: [
    ["a", "9007199254740993"],
    ["b", "2"],
  ],
  coverage: { pageIndex: 2, loadedRows: 2, hasMore: true },
  query: { sourceId: "s", driver: "postgres", sql: "select * from t" },
};
describe("shared insight controller", () => {
  it("rejects stale agent edits after human changes", () => {
    const c = new InsightController();
    const id = c.register(data, () => {});
    c.update(id, 1, { kind: "line" });
    expect(() => c.update(id, 1, { kind: "bar" })).toThrow("Insight changed");
    expect(c.inspect(id).config.kind).toBe("line");
  });
  it("drill preserves exact cells and returns original row indices", () => {
    const c = new InsightController();
    const id = c.register(data, () => {});
    c.drill(id, 1, { column: 0, value: "a" });
    expect(c.inspect(id).rows).toEqual([{ index: 0, cells: ["a", "9007199254740993"] }]);
    expect(c.inspect(id).coverage.pageIndex).toBe(2);
  });
  it("project/result retirement invalidates IDs permanently", () => {
    const c = new InsightController();
    const id = c.register(data, () => {});
    c.clear();
    expect(() => c.get(id)).toThrow("no longer available");
    expect(c.register(data, () => {})).not.toBe(id);
  });
  it("bounds returned rows and rejects invalid mappings without changing state", () => {
    const c = new InsightController();
    const id = c.register(data, () => {});
    expect(() => c.inspect(id, 1, 0, 10000)).toThrow();
    expect(() => c.update(id, 1, { y: 99 })).toThrow();
    expect(c.get(id).revision).toBe(1);
  });
});
