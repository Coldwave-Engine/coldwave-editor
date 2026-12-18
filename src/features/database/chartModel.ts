import type { Cell } from "./model";
import { compareCells, exactChartAggregate, type ChartAggregate } from "./resultView";

export type ChartFieldType = "number" | "exact-number" | "category" | "unsupported";
export interface ChartColumn {
  name: string;
  type: string;
  chartType?: ChartFieldType;
}
export interface ChartCoverage {
  pageIndex: number;
  loadedRows: number;
  totalRows?: string | null;
  preview?: boolean;
  hasMore?: boolean;
}
export interface ResultChartPoint {
  label: Cell | undefined;
  value: number;
  displayValue: string;
}
export interface ResultChartSeries {
  points: ResultChartPoint[];
  approximate: boolean;
  skippedRows: number;
  issue: "unsafe-arithmetic" | "over-limit" | null;
}

export const CHART_MARK_LIMIT = 1000;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const INTEGER = /^[+-]?\d+$/;

/** The chart accepts numeric SQL spellings that the grid otherwise compares as text. */
function numericText(value: string): string {
  return value
    .replace(/^\+/, "")
    .replace(/^(-?)\./, (_, sign: string) => sign + "0.")
    .replace(/\.(?=e|$)/i, "");
}

export function chartFieldType(column: ChartColumn, sample: readonly Cell[]): ChartFieldType {
  if (column.chartType) return column.chartType;
  let type = column.type.trim();
  for (;;) {
    const wrapper = /^(?:Nullable|LowCardinality)\((.*)\)$/i.exec(type);
    if (!wrapper) break;
    type = wrapper[1]!.trim();
  }
  if (/^(array|struct|record|map|tuple|list)\b|\[\]$/i.test(type)) return "unsupported";
  if (
    /^(tinyint|smallint|mediumint|bigint|integer|int\d*|uint\d*|serial\d*|bigserial|smallserial|number|numeric|decimal(?:32|64|128|256)?|dec|money)(\s*\([^)]*\))?(\s+unsigned)?$/i.test(
      type,
    )
  )
    return "exact-number";
  if (/^(real|float\d*|double( precision)?)(\s*\([^)]*\))?$/i.test(type)) return "number";
  if (!type || /^(null|unknown)$/i.test(type)) {
    const present = sample.filter((value): value is string => value !== null);
    if (present.length && present.every((value) => NUMBER.test(value))) return "exact-number";
  }
  return "category";
}

export function resultChartSeries(
  rows: ReadonlyArray<readonly Cell[]>,
  x: number,
  y: number,
  aggregate: ChartAggregate,
  measure: ChartFieldType,
): ResultChartSeries {
  const result: ResultChartSeries = { points: [], approximate: false, skippedRows: 0, issue: null };
  if (x < 0 || (aggregate !== "count" && (y < 0 || (measure !== "number" && measure !== "exact-number"))))
    return result;
  const groups = new Map<
    string,
    {
      label: Cell | undefined;
      count: number;
      sum: number;
      values: string[];
      min: ResultChartPoint;
      max: ResultChartPoint;
    }
  >();
  const fail = (issue: ResultChartSeries["issue"]) => ({ ...result, points: [], issue });
  for (const row of rows) {
    const label = row[x];
    const raw = row[y];
    const value = raw !== null && raw !== undefined && NUMBER.test(raw) ? Number(raw) : NaN;
    if (aggregate !== "count" && !Number.isFinite(value)) {
      result.skippedRows++;
      continue;
    }
    const exactInteger = raw !== null && raw !== undefined && INTEGER.test(raw) && Number.isSafeInteger(value);
    const point: ResultChartPoint = { label, value, displayValue: raw ?? "" };
    if (aggregate === "none") {
      result.points.push(point);
      result.approximate ||= measure === "exact-number" && !exactInteger;
      if (result.points.length > CHART_MARK_LIMIT) return fail("over-limit");
      continue;
    }
    const key = JSON.stringify([label === undefined ? "missing" : label === null ? "null" : "value", label]);
    let group = groups.get(key);
    if (!group) {
      group = { label, count: 0, sum: 0, values: [], min: point, max: point };
      groups.set(key, group);
      if (groups.size > CHART_MARK_LIMIT) return fail("over-limit");
    }
    group.count++;
    if (aggregate === "count") continue;
    if (aggregate === "sum" || aggregate === "avg") {
      if (measure === "exact-number") group.values.push(numericText(raw!));
      else {
        group.sum += value;
        if (!Number.isFinite(group.sum)) return fail("unsafe-arithmetic");
      }
    }
    if (compareCells(numericText(point.displayValue), numericText(group.min.displayValue)) < 0) group.min = point;
    if (compareCells(numericText(point.displayValue), numericText(group.max.displayValue)) > 0) group.max = point;
  }
  if (aggregate === "none") return result;
  for (const group of groups.values()) {
    let point: ResultChartPoint;
    if (aggregate === "min") point = group.min;
    else if (aggregate === "max") point = group.max;
    else {
      const exact =
        measure === "exact-number" && (aggregate === "sum" || aggregate === "avg")
          ? exactChartAggregate(group.values, aggregate)
          : String(aggregate === "count" ? group.count : aggregate === "sum" ? group.sum : group.sum / group.count);
      if (exact === null || !Number.isFinite(Number(exact))) return fail("unsafe-arithmetic");
      point = { label: group.label, value: Number(exact), displayValue: exact };
    }
    result.approximate ||=
      aggregate !== "count" &&
      (measure === "number" || !INTEGER.test(point.displayValue) || !Number.isSafeInteger(point.value));
    result.points.push(point);
  }
  return result;
}
