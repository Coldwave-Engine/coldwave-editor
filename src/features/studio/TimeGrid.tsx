/**
 * The timeline's grid (the frame draws it under every lane): a faint line down the lanes at each
 * time the ruler writes, and on the ruler a short tick between two of them and a mark at the
 * run's end. The times are the ruler's own (TimeRuler.tsx): a second each while they fit, then
 * every fifth or tenth second, or minute.
 */
import { share, type Span } from "./span";
import { STEPS_PER_SECOND } from "./time";
import styles from "./TimeGrid.module.css";

/** The seconds the ruler writes over a span, and the seconds between them that get a tick. */
export function gridMarks(span: Span): { marks: number[]; ticks: number[] } {
  const seconds = Math.floor((span.to - span.from) / STEPS_PER_SECOND);
  const every = seconds <= 12 ? 1 : seconds <= 60 ? 5 : seconds <= 120 ? 10 : seconds <= 720 ? 60 : 300;
  // Between two times: the half second of a short run, each second between fives, else the half.
  const part = every === 5 ? 1 : every / 2;
  const marks: number[] = [];
  const ticks: number[] = [];
  const first = Math.ceil(span.from / (every * STEPS_PER_SECOND));
  for (let k = first; k * every * STEPS_PER_SECOND < span.to; k++) marks.push(k * every);
  const start = Math.ceil(span.from / (part * STEPS_PER_SECOND));
  for (let k = start; k * part * STEPS_PER_SECOND < span.to; k++) {
    const at = k * part;
    if (at % every !== 0) ticks.push(at);
  }
  return { marks, ticks };
}

const left = (span: Span, second: number) => `${share(span, second * STEPS_PER_SECOND) * 100}%`;

/** The lines down the lanes: one at each time the ruler writes, but the run's first step. */
export function GridLines({ span, underAct }: { span: Span; underAct: boolean }) {
  const { marks } = gridMarks(span);
  return (
    <div className={styles.lines} aria-hidden="true" data-grid="" data-under-act={underAct || undefined}>
      {marks
        .filter((second) => second * STEPS_PER_SECOND > span.from)
        .map((second) => (
          <i key={second} style={{ left: left(span, second) }} />
        ))}
    </div>
  );
}

/** The ruler's short ticks, and the mark at the run's end. */
export function GridTicks({ span }: { span: Span }) {
  const { ticks } = gridMarks(span);
  return (
    <div className={styles.ticks} aria-hidden="true" data-grid-ticks="">
      {ticks.map((second) => (
        <i key={second} style={{ left: left(span, second) }} />
      ))}
      <i data-end="" />
    </div>
  );
}
