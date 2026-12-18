import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { tx } from "@/platform/i18n";
import { Select, T } from "@/ui";
import type { Cell } from "./model";
import { niceTicks, type ChartAggregate } from "./resultView";
import { chartFieldType, resultChartSeries, type ChartColumn, type ChartCoverage } from "./chartModel";
import styles from "./Database.module.css";
import chartStyles from "./ChartView.module.css";

const AGGREGATES: ReadonlyArray<{ value: ChartAggregate; label: string }> = [
  { value: "none", label: "No aggregation" },
  { value: "sum", label: "Sum" },
  { value: "avg", label: "Mean" },
  { value: "count", label: "Count rows" },
  { value: "min", label: "Min" },
  { value: "max", label: "Max" },
];
const PAD = { left: 64, right: 16, top: 12, bottom: 44 };
const grouped = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 });
interface Props {
  columns: readonly ChartColumn[];
  rows: ReadonlyArray<readonly Cell[]>;
  coverage: ChartCoverage;
  identity?: string | number;
}

export function ChartView(props: Props) {
  const schema = JSON.stringify([
    props.identity,
    props.columns.map((column) => [column.name, column.type, column.chartType]),
  ]);
  return <ChartBody key={schema} {...props} />;
}

function ChartBody({ columns, rows, coverage }: Props) {
  const types = useMemo(
    () =>
      columns.map((column, i) =>
        chartFieldType(
          column,
          rows.map((row) => row[i] ?? null),
        ),
      ),
    [columns, rows],
  );
  const firstCategory = types.findIndex((type) => type === "category");
  const [x, setX] = useState(firstCategory >= 0 ? firstCategory : types.findIndex((type) => type !== "unsupported"));
  const [y, setY] = useState(() => types.findLastIndex((type) => type === "number" || type === "exact-number"));
  const [kind, setKind] = useState<"bar" | "line" | "table">("bar");
  const [aggregate, setAggregate] = useState<ChartAggregate>("none");
  const series = useMemo(
    () => resultChartSeries(rows, types[x] === "unsupported" ? -1 : x, y, aggregate, types[y] ?? "unsupported"),
    [rows, types, x, y, aggregate],
  );
  const points = series.points;
  const label = (value: Cell | undefined) =>
    value === null ? tx("SQL NULL") : value === undefined ? tx("Missing cell") : value;

  const hasPoints = points.length > 0;
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 300 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const resize = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    return () => ro.disconnect();
  }, [kind, hasPoints, series.issue]);

  const options = columns.map((column, i) => ({
    value: String(i),
    label:
      column.name +
      (columns.filter((candidate) => candidate.name === column.name).length > 1 ? " [" + (i + 1) + "]" : ""),
    verbatim: true,
    disabled: types[i] === "unsupported",
  }));
  const measures = options.filter((_, i) => types[i] === "number" || types[i] === "exact-number");
  const values = points.map((point) => point.value);
  const scale = Math.max(0, ...values.map(Math.abs)) || 1;
  const ticks = niceTicks(
    Math.min(0, ...values.map((value) => value / scale)),
    Math.max(0, ...values.map((value) => value / scale)),
    Math.max(2, Math.floor((size.h - PAD.top - PAD.bottom) / 32)),
  );
  const lo = ticks[0] ?? 0;
  const hi = ticks.at(-1) ?? 1;
  const plotW = Math.max(1, size.w - PAD.left - PAD.right);
  const plotH = Math.max(1, size.h - PAD.top - PAD.bottom);
  const yAtRatio = (ratio: number) => PAD.top + plotH - ((ratio - lo) / (hi - lo || 1)) * plotH;
  const yAt = (value: number) => yAtRatio(value / scale);
  const tickLabel = (tick: number) => {
    if (!tick) return "0";
    if (scale < 1e-6 || scale > 1e9) {
      const [coefficient, exponent] = scale.toExponential(5).split("e");
      return (Number(coefficient) * tick).toPrecision(3) + "e" + exponent;
    }
    return grouped.format(tick * scale);
  };
  const band = plotW / Math.max(1, points.length);
  const xAt = (i: number) => PAD.left + band * i + band / 2;
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor(plotW / 72))));
  const yName =
    aggregate === "count"
      ? tx("Count rows")
      : (columns[y]?.name ?? "") +
        (aggregate === "none" ? "" : " (" + tx(AGGREGATES.find((item) => item.value === aggregate)!.label) + ")");
  const issue =
    series.issue === "over-limit"
      ? tx("This chart exceeds 1,000 marks. Choose an aggregation or use the results table.")
      : series.issue === "unsafe-arithmetic"
        ? tx("This aggregation cannot preserve numeric precision. Choose No aggregation or Count rows.")
        : null;

  return (
    <div className={chartStyles.view}>
      <div className={chartStyles.controls}>
        <Select
          aria-label="X axis"
          value={x < 0 ? null : String(x)}
          options={options}
          onChange={(value) => setX(Number(value))}
        />
        <Select
          aria-label="Y axis"
          value={y < 0 ? null : String(y)}
          options={measures}
          disabled={aggregate === "count" || !measures.length}
          onChange={(value) => setY(Number(value))}
        />
        <Select aria-label="Aggregation" value={aggregate} options={AGGREGATES} onChange={setAggregate} />
        <Select
          aria-label="Chart type"
          value={kind}
          options={[
            { value: "bar", label: "Bar" },
            { value: "line", label: "Line" },
            { value: "table", label: "Values table" },
          ]}
          onChange={setKind}
        />
      </div>
      <div className={chartStyles.description} role="status">
        {coverage.preview && <>{tx("Table preview")} · </>}
        {tx("Current page")}: {coverage.pageIndex + 1} · {rows.length} {tx("rows")}
        {coverage.totalRows !== null && coverage.totalRows !== undefined && (
          <>
            {" "}
            · {tx("Total rows")}: {coverage.totalRows}
          </>
        )}
        {coverage.hasMore && <> · {tx("More rows available")}</>}
      </div>
      <div className={chartStyles.description}>
        <T>Charts and aggregates use only the current page. No additional rows are fetched.</T>
        {kind === "line" && (
          <>
            {" "}
            <T>Lines follow result category order with equal spacing.</T>
          </>
        )}
      </div>
      {series.approximate && (
        <div className={chartStyles.notice} role="note">
          <T>
            Plot positions may be approximate. Source values remain exact; calculated averages and floating-point sums
            may be approximate.
          </T>
        </div>
      )}
      {series.skippedRows > 0 && (
        <div className={chartStyles.notice} role="note">
          <T>Rows without finite numeric values are not plotted.</T> {series.skippedRows}
        </div>
      )}
      {issue ? (
        <div className={chartStyles.notice} role="alert">
          {issue}
        </div>
      ) : !points.length ? (
        <div className={chartStyles.description}>
          <T>No numeric values to plot</T>
        </div>
      ) : (
        <>
          {kind !== "table" && (
            <div ref={host} className={chartStyles.plot}>
              <svg width={size.w} height={size.h} role="img" aria-label={tx("Result chart")}>
                <title>{yName + " / " + (columns[x]?.name ?? "")}</title>
                {ticks.map((tick) => (
                  <g key={tick}>
                    <line
                      className={styles.chartGrid}
                      x1={PAD.left}
                      x2={PAD.left + plotW}
                      y1={yAtRatio(tick)}
                      y2={yAtRatio(tick)}
                    />
                    <text
                      className={styles.chartTick}
                      x={PAD.left - 6}
                      y={yAtRatio(tick)}
                      textAnchor="end"
                      dominantBaseline="middle"
                    >
                      {tickLabel(tick)}
                    </text>
                  </g>
                ))}
                {kind === "bar" ? (
                  points.map((point, i) => (
                    <rect
                      key={i}
                      className={styles.chartBarMark}
                      x={PAD.left + band * (i + 0.05)}
                      width={band * 0.9}
                      y={Math.min(yAt(point.value), yAt(0))}
                      height={Math.abs(yAt(0) - yAt(point.value))}
                    >
                      <title>{label(point.label) + ": " + point.displayValue}</title>
                    </rect>
                  ))
                ) : (
                  <>
                    <polyline
                      className={styles.chartLine}
                      points={points.map((point, i) => xAt(i) + "," + yAt(point.value)).join(" ")}
                    />
                    {points.map((point, i) => (
                      <circle key={i} className={styles.chartDot} cx={xAt(i)} cy={yAt(point.value)} r={3}>
                        <title>{label(point.label) + ": " + point.displayValue}</title>
                      </circle>
                    ))}
                  </>
                )}
                <line className={styles.chartAxis} x1={PAD.left} x2={PAD.left + plotW} y1={yAt(0)} y2={yAt(0)} />
                {points.map((point, i) =>
                  i % labelEvery ? null : (
                    <text key={i} className={styles.chartTick} x={xAt(i)} y={PAD.top + plotH + 14} textAnchor="middle">
                      {label(point.label).length > 14 ? label(point.label).slice(0, 13) + "…" : label(point.label)}
                    </text>
                  ),
                )}
                <text className={styles.chartAxisName} x={PAD.left + plotW / 2} y={size.h - 6} textAnchor="middle">
                  {columns[x]?.name}
                </text>
                <text
                  className={styles.chartAxisName}
                  transform={"translate(12 " + (PAD.top + plotH / 2) + ") rotate(-90)"}
                  textAnchor="middle"
                >
                  {yName}
                </text>
              </svg>
            </div>
          )}
          <div className={chartStyles.series} tabIndex={0} role="region" aria-label={tx("Chart values")}>
            <table aria-label={tx("Chart values")}>
              <caption>
                {tx("Chart values")} · {tx("Current page")}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{columns[x]?.name}</th>
                  <th scope="col">{yName}</th>
                </tr>
              </thead>
              <tbody>
                {points.map((point, i) => (
                  <tr key={i}>
                    <td
                      aria-label={point.label == null ? label(point.label) : tx("Category value") + ": " + point.label}
                    >
                      {point.label == null ? <em>{label(point.label)}</em> : point.label}
                    </td>
                    <td>{point.displayValue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
