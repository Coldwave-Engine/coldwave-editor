import { describe, expect, it } from "vitest";
import { chartFieldType, CHART_MARK_LIMIT, resultChartSeries } from "./chartModel";

describe("bounded result chart series", () => {
  it("preserves exact source text while marking unsafe coordinates approximate", () => {
    const exact = "9007199254740993";
    const decimal = "12345678901234567890.12345678901234567890";
    const series = resultChartSeries(
      [
        ["a", exact],
        ["b", decimal],
      ],
      0,
      1,
      "none",
      "exact-number",
    );
    expect(series.points.map((point) => point.displayValue)).toEqual([exact, decimal]);
    expect(series.approximate).toBe(true);
    expect(series.issue).toBeNull();
  });

  it.each([
    { count: 8192, total: "1", expected: "0.0001220703125" },
    { count: 8192, total: "-1", expected: "-0.0001220703125" },
    { count: 8192, total: "10000000000000000", expected: "1220703125000" },
    { count: 24576, total: "3", expected: "0.0001220703125" },
  ])("keeps the finite decimal mean exact for $total / $count", ({ count, total, expected }) => {
    const rows = [["all", total], ...Array.from({ length: count - 1 }, () => ["all", "0"]), ["all", null]];
    expect(resultChartSeries(rows, 0, 1, "avg", "exact-number")).toMatchObject({
      points: [{ label: "all", value: Number(expected), displayValue: expected }],
      issue: null,
      skippedRows: 1,
    });
  });

  it("aggregates large exact values without losing digits and permits exact row counts", () => {
    const rows = [
      ["a", "9007199254740993"],
      ["a", "0.1"],
    ];
    expect(resultChartSeries(rows, 0, 1, "sum", "exact-number")).toMatchObject({
      points: [{ label: "a", value: Number("9007199254740993.1"), displayValue: "9007199254740993.1" }],
      issue: null,
    });
    expect(resultChartSeries(rows, 0, 1, "count", "exact-number").points).toEqual([
      { label: "a", value: 2, displayValue: "2" },
    ]);
    expect(
      resultChartSeries(
        [
          ["a", "9007199254740991"],
          ["a", "1"],
        ],
        0,
        1,
        "sum",
        "exact-number",
      ).points,
    ).toEqual([{ label: "a", value: 9007199254740992, displayValue: "9007199254740992" }]);
  });

  it.each(["1.00000000000000000001", "1e-400"])(
    "marks rounded plot coordinates approximate while preserving %s exactly",
    (raw) => {
      expect(resultChartSeries([["a", raw]], 0, 1, "sum", "exact-number")).toMatchObject({
        points: [{ label: "a", value: Number(raw), displayValue: raw }],
        approximate: true,
        issue: null,
      });
    },
  );

  it.each([
    ["+1", "1"],
    [".5", "0.5"],
    ["1.", "1"],
    ["+.5e2", "50"],
    ["-1.e1", "-10"],
    ["-.5", "-0.5"],
  ])("aggregates accepted numeric syntax %s without losing its value", (raw, expected) => {
    expect(resultChartSeries([["a", raw]], 0, 1, "sum", "exact-number").points).toEqual([
      { label: "a", value: Number(expected), displayValue: expected },
    ]);
  });

  it("compares accepted numeric syntax by exact value while keeping source text", () => {
    const rows = [
      ["a", "+10"],
      ["a", "2."],
      ["a", ".5"],
    ];
    expect(resultChartSeries(rows, 0, 1, "min", "exact-number").points).toEqual([
      { label: "a", value: 0.5, displayValue: ".5" },
    ]);
    expect(resultChartSeries(rows, 0, 1, "max", "exact-number").points).toEqual([
      { label: "a", value: 10, displayValue: "+10" },
    ]);
  });

  it("keeps NULL, missing and literal labels separate", () => {
    const series = resultChartSeries([[null, "1"], ["<null>", "2"], [], [null, null]], 0, 1, "count", "category");
    expect(series.points).toEqual([
      { label: null, value: 2, displayValue: "2" },
      { label: "<null>", value: 1, displayValue: "1" },
      { label: undefined, value: 1, displayValue: "1" },
    ]);
  });

  it.each(["avg", "min", "max", "sum"] as const)("omits all-NULL %s groups instead of showing zero", (aggregate) => {
    const series = resultChartSeries(
      [
        ["missing", null],
        ["valid", "4"],
      ],
      0,
      1,
      aggregate,
      "exact-number",
    );
    expect(series.points).toEqual([{ label: "valid", value: 4, displayValue: "4" }]);
    expect(series.skippedRows).toBe(1);
  });

  it("rejects non-finite coordinates and overflowing arithmetic", () => {
    expect(
      resultChartSeries(
        [
          ["a", "1e999"],
          ["b", "NaN"],
          ["c", "2"],
        ],
        0,
        1,
        "none",
        "number",
      ),
    ).toMatchObject({
      points: [{ label: "c", value: 2, displayValue: "2" }],
      skippedRows: 2,
    });
    expect(
      resultChartSeries(
        [
          ["a", "1e308"],
          ["a", "1e308"],
        ],
        0,
        1,
        "sum",
        "number",
      ).issue,
    ).toBe("unsafe-arithmetic");
  });

  it("does not return a silently truncated chart or oversized values table", () => {
    const rows = Array.from({ length: CHART_MARK_LIMIT + 1 }, (_, i) => ["row " + i, String(i)]);
    expect(resultChartSeries(rows, 0, 1, "none", "exact-number")).toMatchObject({ points: [], issue: "over-limit" });
    expect(resultChartSeries(rows, 0, 1, "count", "exact-number")).toMatchObject({ points: [], issue: "over-limit" });
    expect(
      resultChartSeries(
        rows.map((row) => ["same", row[1]!]),
        0,
        1,
        "count",
        "exact-number",
      ).points,
    ).toEqual([{ label: "same", value: CHART_MARK_LIMIT + 1, displayValue: String(CHART_MARK_LIMIT + 1) }]);
  });

  it("treats typed arrays and structs as ineligible even when their type contains INT64", () => {
    for (const type of ["ARRAY<INT64>", "STRUCT<value INT64>", "integer[]"]) {
      expect(chartFieldType({ name: "value", type }, ["1"])).toBe("unsupported");
    }
    expect(chartFieldType({ name: "value", type: "INT64", chartType: "unsupported" }, ["1"])).toBe("unsupported");
    expect(chartFieldType({ name: "value", type: "NUMERIC(38, 9)" }, ["0.1"])).toBe("exact-number");
    for (const type of [
      "Decimal32(2)",
      "Decimal64(2)",
      "Decimal128(9)",
      "Decimal256(18)",
      "LowCardinality(Nullable(Decimal64(2)))",
    ]) {
      expect(chartFieldType({ name: "value", type }, ["0.1"])).toBe("exact-number");
    }
    expect(chartFieldType({ name: "value", type: "LowCardinality(Float64)" }, ["0.1"])).toBe("number");
    expect(chartFieldType({ name: "value", type: "FLOAT64" }, ["0.1"])).toBe("number");
    expect(chartFieldType({ name: "value", type: "STRING" }, ["123"])).toBe("category");
  });
});
