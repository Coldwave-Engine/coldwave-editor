import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject, type KeyboardEvent } from "react";
import { tx } from "@/platform/i18n";
import { Select, T, Icon, Input, Popup } from "@/ui";
import type { Cell } from "@/features/database/model";
import { niceTicks, type ChartAggregate } from "@/features/database/resultView";
import {
  chartFieldType,
  resultChartSeries,
  type ChartColumn,
  type ChartCoverage,
} from "@/features/database/chartModel";
import styles from "./Canvas.module.css";
import chartStyles from "./Canvas.module.css";
import type { InsightConfig, DrillSelection } from "./model";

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
  title?: string;
  config: InsightConfig;
  onConfig: (patch: Partial<InsightConfig>) => void;
  onDrill: (selection: DrillSelection) => void;
  svgRef: RefObject<SVGSVGElement | null>;
  actions?: ReactNode;
}

export function InsightCanvas(props: Props) {
  const schema = JSON.stringify([
    props.identity,
    props.columns.map((column) => [column.name, column.type, column.chartType]),
  ]);
  return <ChartBody key={schema} {...props} />;
}

function ChartBody({ columns, rows, coverage, title, config, onConfig, onDrill, svgRef, actions }: Props) {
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
  const { x, y, kind, aggregate } = config;
  const setX = (x: number) => onConfig({ x });
  const setY = (y: number) => onConfig({ y });
  const setKind = (kind: InsightConfig["kind"]) => onConfig({ kind });
  const setAggregate = (aggregate: InsightConfig["aggregate"]) => onConfig({ aggregate });
  const [activePoint, setActivePoint] = useState<number | null>(null);
  const [focusedPoint, setFocusedPoint] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const settingsAnchor = useRef<HTMLButtonElement>(null);
  const detailsAnchor = useRef<HTMLButtonElement>(null);
  const series = useMemo(
    () => resultChartSeries(rows, types[x] === "unsupported" ? -1 : x, y, aggregate, types[y] ?? "unsupported"),
    [rows, types, x, y, aggregate],
  );
  const points = series.points;
  const markKeys = (event: KeyboardEvent<SVGElement>, index: number) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const point = points[index];
      if (point) onDrill({ column: x, value: point.label ?? null });
      return;
    }
    const next =
      event.key === "ArrowRight"
        ? Math.min(points.length - 1, index + 1)
        : event.key === "ArrowLeft"
          ? Math.max(0, index - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? points.length - 1
              : null;
    if (next !== null) {
      event.preventDefault();
      setFocusedPoint(next);
      svgRef.current?.querySelectorAll<SVGElement>('[role="button"]')[next]?.focus();
    }
  };
  const label = (value: Cell | undefined) =>
    value === null ? tx("SQL NULL") : value === undefined ? tx("Missing cell") : value;

  const hasPoints = points.length > 0;
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 300, font: 12 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const resize = () =>
      setSize({
        w: el.clientWidth,
        h: el.clientHeight,
        font: parseFloat(getComputedStyle(el).getPropertyValue("--fs-small")) || 12,
      });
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
  const magnitude = Math.max(0, ...values.map(Math.abs)) || 1;
  const scale = 10 ** Math.floor(Math.log10(magnitude)) || magnitude;
  const compactPlot = size.h < 180;
  const padTop = compactPlot ? 8 : PAD.top;
  const padBottom = compactPlot ? Math.max(26, Math.ceil(size.font * 1.8) + 8) : PAD.bottom;
  const plotW = Math.max(1, size.w - PAD.left - PAD.right);
  const plotH = Math.max(1, size.h - padTop - padBottom);
  const ticks = niceTicks(
    Math.min(0, ...values.map((value) => value / scale)),
    Math.max(0, ...values.map((value) => value / scale)),
    Math.max(2, Math.min(5, Math.floor(plotH / Math.max(24, size.font * 2)))),
  );
  const lo = ticks[0] ?? 0;
  const hi = ticks.at(-1) ?? 1;
  const yAtRatio = (ratio: number) => padTop + plotH - ((ratio - lo) / (hi - lo || 1)) * plotH;
  const yAt = (value: number) => yAtRatio(value / scale);
  const tickLabel = (tick: number) => {
    if (!tick) return "0";
    if (scale < 1e-6 || scale > 1e9) {
      const [coefficient, exponent] = scale.toExponential(5).split("e");
      return (Number(coefficient) * tick).toPrecision(3) + "e" + exponent;
    }
    const value = tick * scale;
    return Math.abs(value) >= 1000
      ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value)
      : grouped.format(value);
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
      <header className={chartStyles.heading}>
        <div>
          <h2>{title ?? yName.replaceAll("_", " ") + " / " + (columns[x]?.name ?? "").replaceAll("_", " ")}</h2>
          <div className={chartStyles.description} role="status">
            <span className={chartStyles.coverage}>
              {tx("Current page")} {coverage.pageIndex + 1}
            </span>
            <span>
              {rows.length} {tx("rows")}
              {coverage.totalRows != null && (
                <>
                  {" "}
                  / {coverage.totalRows} {tx("Total rows").toLowerCase()}
                </>
              )}
            </span>
            {coverage.preview && <span>{tx("Table preview")}</span>}
            {coverage.hasMore && <span>{tx("More rows available")}</span>}
            {series.approximate && <span>{tx("Approximate plot")}</span>}
          </div>
        </div>
        <div className={chartStyles.headingActions}>
          {actions}
          <button
            ref={settingsAnchor}
            aria-label={tx("Chart settings")}
            title={tx("Chart settings")}
            aria-haspopup="dialog"
            className={chartStyles.configure}
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen(!settingsOpen)}
          >
            <Icon name="settings" size={16} />
            <span className={chartStyles.configureLabel}>{tx("Chart settings")}</span>
          </button>
          <button
            ref={detailsAnchor}
            className={chartStyles.configure}
            aria-label={tx("Data details")}
            title={tx("Data details")}
            aria-haspopup="dialog"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen(!detailsOpen)}
          >
            <Icon name="info" size={16} />
          </button>
        </div>
      </header>
      <Popup
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        anchor={settingsAnchor}
        placement="bottom-end"
        aria-label={tx("Chart settings")}
        trapFocus
        className={chartStyles.settingsPanel}
      >
        <div className={chartStyles.toolbar}>
          <div className={chartStyles.segmented} role="group" aria-label={tx("Chart type")}>
            {(["bar", "line", "table"] as const).map((value) => (
              <button key={value} aria-pressed={kind === value} onClick={() => setKind(value)}>
                {value === "bar" && <Icon name="db-chart" size={16} />}
                {value === "table" && <Icon name="db-table" size={16} />}
                {tx(value === "bar" ? "Bar" : value === "line" ? "Line" : "Values table")}
              </button>
            ))}
          </div>
          <span className={chartStyles.mapping}>
            {columns[x]?.name} <span>/</span> {yName}
          </span>
        </div>
        <div className={chartStyles.controls}>
          <label>
            {tx("Chart title")}
            <Input value={config.title} maxLength={160} onChange={(event) => onConfig({ title: event.target.value })} />
          </label>
          <label>
            {tx("X axis")}
            <Select
              aria-label="X axis"
              value={x < 0 ? null : String(x)}
              options={options}
              onChange={(value) => setX(Number(value))}
            />
          </label>
          <label>
            {tx("Y axis")}
            <Select
              aria-label="Y axis"
              value={y < 0 ? null : String(y)}
              options={measures}
              disabled={aggregate === "count" || !measures.length}
              onChange={(value) => setY(Number(value))}
            />
          </label>
          <label>
            {tx("Aggregation")}
            <Select aria-label="Aggregation" value={aggregate} options={AGGREGATES} onChange={setAggregate} />
          </label>
        </div>
      </Popup>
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
        <div className={chartStyles.empty} role="status">
          <T>No numeric values to plot</T>
        </div>
      ) : (
        <>
          {kind !== "table" && (
            <div ref={host} className={chartStyles.plot}>
              <svg
                ref={svgRef}
                data-insight-config={JSON.stringify(config)}
                width={size.w}
                height={size.h}
                role="group"
                aria-label={tx("Result chart")}
              >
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
                      role="button"
                      tabIndex={i === Math.min(focusedPoint, points.length - 1) ? 0 : -1}
                      onFocus={() => {
                        setFocusedPoint(i);
                        setActivePoint(i);
                      }}
                      onBlur={() => setActivePoint(null)}
                      onMouseEnter={() => setActivePoint(i)}
                      onMouseLeave={() => setActivePoint(null)}
                      aria-label={tx("Show loaded rows for") + " " + label(point.label)}
                      onClick={() => onDrill({ column: x, value: point.label ?? null })}
                      onKeyDown={(e) => markKeys(e, i)}
                      x={xAt(i) - Math.min(72, band * 0.55) / 2}
                      width={Math.min(72, band * 0.55)}
                      rx={4}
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
                      <circle
                        key={i}
                        role="button"
                        tabIndex={i === Math.min(focusedPoint, points.length - 1) ? 0 : -1}
                        onFocus={() => {
                          setFocusedPoint(i);
                          setActivePoint(i);
                        }}
                        onBlur={() => setActivePoint(null)}
                        onMouseEnter={() => setActivePoint(i)}
                        onMouseLeave={() => setActivePoint(null)}
                        aria-label={tx("Show loaded rows for") + " " + label(point.label)}
                        onClick={() => onDrill({ column: x, value: point.label ?? null })}
                        onKeyDown={(e) => markKeys(e, i)}
                        className={styles.chartDot}
                        cx={xAt(i)}
                        cy={yAt(point.value)}
                        r={5}
                      >
                        <title>{label(point.label) + ": " + point.displayValue}</title>
                      </circle>
                    ))}
                  </>
                )}
                <line className={styles.chartAxis} x1={PAD.left} x2={PAD.left + plotW} y1={yAt(0)} y2={yAt(0)} />
                {points.map((point, i) =>
                  i % labelEvery ? null : (
                    <text
                      key={i}
                      className={styles.chartTick}
                      x={xAt(i)}
                      y={padTop + plotH + (compactPlot ? Math.min(padBottom - 4, Math.ceil(size.font) + 4) : 14)}
                      textAnchor="middle"
                    >
                      {label(point.label).length > 14 ? label(point.label).slice(0, 13) + "…" : label(point.label)}
                    </text>
                  ),
                )}
              </svg>
              {activePoint !== null && points[activePoint] && (
                <div
                  className={styles.tooltip}
                  role="tooltip"
                  style={{
                    left: Math.max(8, Math.min(size.w - 210, xAt(activePoint) - 80)),
                    top: Math.max(8, Math.min(size.h - 80, yAt(points[activePoint]!.value) - 65)),
                  }}
                >
                  <strong>{label(points[activePoint]!.label)}</strong>
                  <span>
                    {yName}: {points[activePoint]!.displayValue}
                  </span>
                </div>
              )}
            </div>
          )}
          {kind === "table" && (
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
                        aria-label={
                          point.label == null ? label(point.label) : tx("Category value") + ": " + point.label
                        }
                      >
                        {point.label == null ? <em>{label(point.label)}</em> : point.label}
                      </td>
                      <td>{point.displayValue}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <Popup
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        anchor={detailsAnchor}
        placement="bottom-end"
        aria-label={tx("Data details")}
        trapFocus
        className={chartStyles.details}
      >
        <p>{tx("Current page only")}</p>
        {series.approximate && <p>{tx("Approximate plot, exact source values")}</p>}
        <T>Charts and aggregates use only the current page. No additional rows are fetched.</T>
        {kind === "line" && (
          <p>
            <T>Lines follow result category order with equal spacing.</T>
          </p>
        )}
        {series.approximate && (
          <p>
            <T>
              Plot positions may be approximate. Source values remain exact; calculated averages and floating-point sums
              may be approximate.
            </T>
          </p>
        )}
      </Popup>
    </div>
  );
}
