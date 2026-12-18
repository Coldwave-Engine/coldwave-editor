import { tx } from "@/platform/i18n";
import type { Cell } from "../model";
import { chartFieldType, type ChartColumn, type ChartCoverage } from "../chartModel";
import type { ChartAggregate } from "../resultView";

export type ChartKind = "bar" | "line" | "table";
export interface InsightConfig {
  version: 1;
  title: string;
  kind: ChartKind;
  x: number;
  y: number;
  aggregate: ChartAggregate;
}
export interface InsightQuery {
  sourceId: string;
  driver: string;
  sql: string;
  schema?: string;
}
export interface InsightData {
  columns: readonly ChartColumn[];
  rows: ReadonlyArray<readonly Cell[]>;
  coverage: ChartCoverage;
  query: InsightQuery;
}
export interface SavedInsight {
  version: 1;
  id: string;
  name: string;
  updatedAt: string;
  query: InsightQuery;
  columns: readonly ChartColumn[];
  config: InsightConfig;
}
export interface DrillSelection {
  column: number;
  value: Cell;
  row?: number;
}
export const INSIGHT_LIMIT = 100;
export const MAX_INSIGHT_BYTES = 2 * 1024 * 1024;

export function defaultConfig(data: Pick<InsightData, "columns" | "rows">): InsightConfig {
  const types = data.columns.map((c, i) =>
    chartFieldType(
      c,
      data.rows.map((r) => r[i] ?? null),
    ),
  );
  const x = Math.max(
    0,
    types.findIndex((t) => t === "category"),
  );
  const y = types.findLastIndex((t) => t === "number" || t === "exact-number");
  return { version: 1, title: "", kind: "bar", x, y, aggregate: "none" };
}
export function validateConfig(raw: unknown, data: Pick<InsightData, "columns" | "rows">): InsightConfig {
  if (!raw || typeof raw !== "object") throw new Error(tx("Invalid insight configuration"));
  const c = raw as InsightConfig;
  if (
    c.version !== 1 ||
    typeof c.title !== "string" ||
    c.title.length > 160 ||
    !["bar", "line", "table"].includes(c.kind) ||
    !["none", "sum", "avg", "count", "min", "max"].includes(c.aggregate) ||
    !Number.isInteger(c.x) ||
    c.x < 0 ||
    c.x >= data.columns.length ||
    !Number.isInteger(c.y) ||
    c.y < -1 ||
    c.y >= data.columns.length
  )
    throw new Error(tx("Invalid insight configuration"));
  if (c.aggregate !== "count" && c.y >= 0) {
    const type = chartFieldType(
      data.columns[c.y]!,
      data.rows.map((r) => r[c.y] ?? null),
    );
    if (type !== "number" && type !== "exact-number") throw new Error(tx("Choose a numeric measure"));
  }
  return { version: 1, title: c.title, kind: c.kind, x: c.x, y: c.y, aggregate: c.aggregate };
}
export function drillRows(data: InsightData, selection: DrillSelection | null): number[] {
  if (!selection) return data.rows.map((_, i) => i);
  if (
    !Number.isInteger(selection.column) ||
    selection.column < 0 ||
    selection.column >= data.columns.length ||
    (selection.value !== null && typeof selection.value !== "string") ||
    (selection.row !== undefined &&
      (!Number.isInteger(selection.row) || selection.row < 0 || selection.row >= data.rows.length))
  )
    throw new Error(tx("Invalid drill selection"));
  return data.rows.flatMap((r, i) =>
    (selection.row === undefined || selection.row === i) && r[selection.column] === selection.value ? [i] : [],
  );
}
export function insightCsv(data: InsightData, selection: DrillSelection | null): string {
  const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
  // Quoted empty text and unquoted empty NULL remain distinct in the raw artifact.
  const cell = (v: Cell) => (v === null ? "" : quote(v));
  return (
    [
      data.columns.map((c) => quote(c.name)).join(","),
      ...drillRows(data, selection).map((i) => data.rows[i]!.map(cell).join(",")),
    ].join("\r\n") + "\r\n"
  );
}
export function parseSaved(raw: unknown): SavedInsight {
  if (!raw || typeof raw !== "object") throw new Error(tx("Invalid saved insight"));
  const s = raw as SavedInsight;
  if (
    s.version !== 1 ||
    typeof s.id !== "string" ||
    !/^[-\w]{1,80}$/.test(s.id) ||
    typeof s.name !== "string" ||
    !s.name.trim() ||
    s.name.length > 160 ||
    !s.query ||
    typeof s.query.sql !== "string" ||
    s.query.sql.length > 262144 ||
    typeof s.query.sourceId !== "string" ||
    typeof s.query.driver !== "string" ||
    typeof s.updatedAt !== "string" ||
    !Array.isArray(s.columns) ||
    s.columns.length > 1000 ||
    s.columns.some((c) => !c || typeof c.name !== "string" || typeof c.type !== "string")
  )
    throw new Error(tx("Invalid saved insight"));
  const q = s.query;
  if (q.schema !== undefined && typeof q.schema !== "string") throw new Error(tx("Invalid saved insight"));
  const query: InsightQuery = {
    sourceId: q.sourceId,
    driver: q.driver,
    sql: q.sql,
    ...(q.schema !== undefined ? { schema: q.schema } : {}),
  };
  return {
    version: 1,
    id: s.id,
    name: s.name,
    updatedAt: s.updatedAt,
    query,
    columns: s.columns.map((c) => ({ name: c.name, type: c.type, ...(c.chartType ? { chartType: c.chartType } : {}) })),
    config: validateConfig(s.config, { columns: s.columns, rows: [] }),
  };
}
