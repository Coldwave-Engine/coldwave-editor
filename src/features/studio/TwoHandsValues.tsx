/** Histories from the three test runs, on one scale; gaps remain gaps. */
import type { EngineComparisonRun } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { aloneComparison, comparisonField, comparisonValue } from "./twoHandsCompare";
import { useCurrentTwoHands } from "./twoHands";
import { share, type Span } from "./span";
import surface from "./Surface.module.css";
import own from "./TwoHandsLanes.module.css";

const TALL = 96;
/** A label's line. */
const LINE = 16;
function numeric<T extends { present?: boolean | null; value?: unknown }>(s: T): s is T & { value: number } {
  return s.present === true && typeof s.value === "number" && Number.isFinite(s.value);
}
/** Where a value stands in the lane's height: the lowest 12 from its foot, the highest 12 from its top. */
const heightOf = (value: number, low: number, high: number) => 84 - ((value - low) / (high - low || 1)) * 72;

function segments(run: EngineComparisonRun | undefined, span: Span, low: number, high: number) {
  const lines: string[][] = [[]];
  for (const sample of run?.samples ?? []) {
    if (!numeric(sample)) {
      lines.push([]);
      continue;
    }
    lines.at(-1)!.push(`${share(span, sample.step) * 1000},${heightOf(sample.value, low, high)}`);
  }
  return lines.filter((line) => line.length).map((line) => line.join(" "));
}
export function TwoHandsValues({ span }: { span: Span }) {
  const tx = useTx();
  const result = useCurrentTwoHands();
  const differs = result?.together?.differs;
  const comparison = differs?.comparison;
  if (!comparison || !result) return null;
  const runs = [...result.copies.map((c) => aloneComparison(comparison, c.copy)), comparison.together];
  const numbers = runs.flatMap((r) => r?.samples.flatMap((s) => (numeric(s) ? [s.value] : [])) ?? []);
  if (!numbers.length) return null;
  const low = Math.min(...numbers),
    high = Math.max(...numbers);
  const names = [
    ...result.copies.map((c) => {
      const who = c.who ?? c.copy;
      return tx`${who}'s alone`;
    }),
    tx("together"),
  ];
  // Each run's last reported value is said beside its line (agents frame 8: "together: stops at 247.0");
  // two alone runs that end on the same value share one label.
  const ends = runs.flatMap((run, i) => {
    const last = run?.samples.filter(numeric).at(-1);
    return last ? [{ i, step: last.step, value: last.value }] : [];
  });
  const [one, two] = [ends.find((e) => e.i === 0), ends.find((e) => e.i === 1)];
  const same = one && two && one.value === two.value && one.step === two.step;
  // Labels of values that stand close keep a line each, in the order of their heights.
  const labels = ends
    .filter((e) => !(same && e.i === 1))
    .map((e) => ({
      ...e,
      name: same && e.i === 0 ? tx("alone, each") : names[e.i]!,
      top: heightOf(e.value, low, high),
    }))
    .sort((a, b) => a.top - b.top || a.i - b.i);
  labels.forEach((label, n) => {
    if (n > 0) label.top = Math.max(label.top, labels[n - 1]!.top + LINE);
  });
  const over = Math.max(0, (labels.at(-1)?.top ?? 0) - (TALL - LINE / 2));
  for (const label of labels) label.top -= over;
  return (
    <div className={`${surface.row} ${own.values}`} data-row="two-hands-values">
      <span className={surface.rowName}>
        {comparisonField(differs)}
        <small>
          {differs?.value ?? comparisonValue(comparison.together)}
          {differs?.was != null && ` ← ${differs.was}`}
        </small>
      </span>
      <div className={surface.track}>
        <svg viewBox={`0 0 1000 ${TALL}`} preserveAspectRatio="none" role="img" aria-label={tx("Value history")}>
          {runs.map((run, i) =>
            segments(run, span, low, high).map((points, n) => (
              <polyline key={`${i}:${n}`} points={points} data-together={i === 2} data-run={i}>
                <title>{names[i]}</title>
              </polyline>
            )),
          )}
        </svg>
        {labels.map((label) => {
          const at = share(span, label.step);
          const value = comparisonValue({ present: true, value: label.value });
          const name = label.name;
          return (
            <span
              key={label.i}
              className={own.end}
              data-together={label.i === 2}
              data-end={at > 0.65}
              style={{ left: `${at * 100}%`, top: label.top }}
            >
              {tx`${name}: ${value}`}
            </span>
          );
        })}
      </div>
    </div>
  );
}
