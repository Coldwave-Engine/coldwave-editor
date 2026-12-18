import { describe, it, expect } from "vitest";
import { defaultConfig, drillRows, insightCsv, validateConfig, type InsightData } from "./model";
import { InsightLibrary } from "./library";
const data: InsightData = {
  columns: [
    { name: "region", type: "STRING" },
    { name: "value", type: "INT64" },
  ],
  rows: [
    ["North", "9007199254740993"],
    ["North", "2"],
    [null, null],
    ["", ""],
    ['comma, "quote"', "12"],
  ],
  coverage: { pageIndex: 1, loadedRows: 5, totalRows: "100", hasMore: true },
  query: { sourceId: "s", driver: "postgres", sql: "select * from t" },
};
describe("insight operations", () => {
  it("drills only loaded rows, with exact NULL/empty and point identity", () => {
    expect(drillRows(data, { column: 0, value: "North" })).toEqual([0, 1]);
    expect(drillRows(data, { column: 0, value: "North", row: 1 })).toEqual([1]);
    expect(drillRows(data, { column: 0, value: null })).toEqual([2]);
    expect(drillRows(data, { column: 0, value: "" })).toEqual([3]);
    expect(() => drillRows(data, { column: 8, value: "North" })).toThrow();
  });
  it("exports raw exact strings with RFC CSV quoting and NULL distinct from empty", () => {
    const csv = insightCsv(data, null);
    expect(csv).toContain('"9007199254740993"');
    expect(csv).toContain('\r\n,\r\n"",""\r\n');
    expect(csv).toContain('"comma, ""quote"""');
    expect(insightCsv(data, { column: 0, value: "North", row: 0 }).split("\r\n")).toHaveLength(3);
  });
  it("rejects stale mappings and unsupported kinds", () => {
    expect(() => validateConfig({ ...defaultConfig(data), y: 0 }, data)).toThrow();
    expect(() => validateConfig({ ...defaultConfig(data), x: 99 }, data)).toThrow();
    expect(() => validateConfig({ ...defaultConfig(data), kind: "javascript" }, data)).toThrow();
  });
  it("persists definitions without result rows and survives a new library instance", () => {
    const storage = new Map<string, string>();
    const io = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
    };
    const library = new InsightLibrary(io, "project-A");
    library.save({
      version: 1,
      id: "one",
      name: "North insight",
      updatedAt: "2026-11-14",
      query: data.query,
      columns: data.columns,
      config: defaultConfig(data),
    });
    expect(new InsightLibrary(io, "project-A").list()[0]?.query.sql).toBe(data.query.sql);
    expect(storage.get("project-A")).not.toContain("9007199254740993");
    expect(new InsightLibrary(io, "project-B").list()).toEqual([]);
    library.remove("one");
    expect(library.list()).toEqual([]);
  });
  it("surfaces storage failures without claiming success", () => {
    const library = new InsightLibrary(
      {
        getItem: () => null,
        setItem: () => {
          throw new Error("Quota exceeded");
        },
      },
      "scope",
    );
    expect(() =>
      library.save({
        version: 1,
        id: "one",
        name: "Insight",
        updatedAt: "now",
        query: data.query,
        columns: data.columns,
        config: defaultConfig(data),
      }),
    ).toThrow("Quota exceeded");
  });
});
