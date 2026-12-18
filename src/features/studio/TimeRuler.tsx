/**
 * The rail's time over the lanes: a mark a second and its time written out where there is room.
 * Beside the text the rail is the frame's small one (the Editor tab's Code state): a tick each
 * half second, a longer one each whole second, and a time at every other mark.
 */
import { useKept, useNewRun } from "./kept";
import { useStudioLayout } from "./layout";
import { timelineEnd } from "./model";
import { share, type Span } from "./span";
import { clock, STEPS_PER_SECOND } from "./time";
import act from "./ActStrip.module.css";
import own from "./CodeGame.module.css";
import styles from "./Surface.module.css";

export function Ruler({ span }: { span: Span }) {
  const seconds = Math.floor((span.to - span.from) / STEPS_PER_SECOND);
  // A second a label while they fit; on a longer rail, every second, fifth or tenth one, or minute.
  const every = seconds <= 12 ? 1 : seconds <= 60 ? 5 : seconds <= 120 ? 10 : seconds <= 720 ? 60 : 300;
  const first = Math.ceil(span.from / (every * STEPS_PER_SECOND));
  const marks: number[] = [];
  for (let k = first; k * every * STEPS_PER_SECOND < span.to; k++) marks.push(k * every);
  // The moments kept to go back by, as the last going back told them, under the ruler of a window.
  const keyframes = useKept((s) => s.keyframes) ?? [];
  const inNewRun = useNewRun((s) => s.run !== null);
  // Shown over a window of a run, and in a new run, where they are remade as it passes them.
  const windowed = span.from > 0 || span.to - span.from < timelineEnd(span.to) || inNewRun;
  const small = useStudioLayout((s) => s.layout) === "code";
  const left = (step: number) => `${share(span, step) * 100}%`;
  // Between two marks, a short tick: the half second, while a mark is a second.
  const halves =
    small || every === 1 ? marks.map((m) => (m + every / 2) * STEPS_PER_SECOND).filter((s) => s < span.to) : [];
  return (
    <div className={styles.ruler} aria-hidden="true" data-ruler={small ? "small" : undefined}>
      {windowed &&
        keyframes
          .filter((k) => k >= span.from && k <= span.to)
          .map((k) => <i key={`key:${k}`} className={act.keyMark} style={{ left: left(k) }} />)}
      {halves.map((step) => (
        <i key={`half:${step}`} className={small ? own.half : styles.rulerHalf} style={{ left: left(step) }} />
      ))}
      {marks.map((second) => (
        <span
          key={second}
          className={small ? own.mark : styles.rulerMark}
          // Every other mark of the small rail says its time.
          data-said={small ? (second / every) % 2 === 0 || undefined : undefined}
          style={{ left: left(second * STEPS_PER_SECOND) }}
        >
          {clock(second * STEPS_PER_SECOND).replace(/\.\d$/, "")}
        </span>
      ))}
    </div>
  );
}
