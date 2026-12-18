/**
 * Under the timeline, at the right of the dock line, what going back to the moment on screen
 * cost, as the published frame says it ("Step 14,212 from the keyframe at 14,100: 112 steps,
 * 10 ms"): the step, where the game was played on from, how many steps the engine played,
 * and the time all of it took, timed by the editor. It stands until the game moves on. A
 * moment put back from a keyframe that does not hold some of the person's edits says which
 * instead (time frame 4: "Step 90 restored from the keyframe at 0 · not in it: …").
 *
 * With it, the timeline's Edits lane (time frame 4): each of the person's edits by hand a
 * diamond at its step, filled when the moment on screen holds it and open when it was played
 * before it, named beside it ("You · hero speed 48"). The edits are the host's (`wound.edits`):
 * what this window made, at the steps the engine names them by.
 */
import type { EngineWound } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { editWords } from "./editWords";
import { useWound } from "./scrub";
import { share, type Span } from "./span";
import { useStudio } from "./store";
import { clock, grouped } from "./time";
import styles from "./Surface.module.css";
import lane from "./EditsLane.module.css";

/** How the moment on screen was reached, while the game stands there; null otherwise. */
export function useSeekShown(): EngineWound | null {
  const at = useStudio((s) => s.step);
  const playing = useStudio((s) => s.playing);
  const step = useWound((s) => s.step);
  const wound = useWound((s) => s.wound);
  return wound && !playing && step === at ? wound : null;
}

/** The line, for a moment gone back to (`useSeekShown`). */
export function SeekLine({ wound }: { wound: EngineWound }) {
  const tx = useTx();
  const at = useStudio((s) => s.step);
  const from = grouped(wound.from);
  const count = grouped(wound.steps);
  const steps = wound.steps === 1 ? tx("1 step") : tx`${count} steps`;
  const shown = grouped(at);
  const ms = Math.max(1, Math.round(wound.ms ?? 0));
  const where =
    wound.start === "keyframe"
      ? tx`from the keyframe at ${from}`
      : wound.start === "here"
        ? tx`from step ${from}`
        : tx("from the start");
  const notHeld = wound.edits.filter((e) => !e.held);
  if (wound.start === "keyframe" && notHeld.length > 0) {
    const which = notHeld.map((e) => editWords(e, tx)).join(", ");
    return (
      <span className={styles.engineLine} data-testid="studio-seek-line" title={which}>
        <b className={styles.seekStep}>{tx`Step ${shown}`}</b> {tx`restored from the keyframe at ${from}`}
        {" · "}
        {tx`not in it: ${which}`}
      </span>
    );
  }
  return (
    <span
      className={styles.engineLine}
      data-testid="studio-seek-line"
      title={tx("The time is the editor's: from asking the engine to the moment reached")}
    >
      <b className={styles.seekStep}>{tx`Step ${shown}`}</b> {tx`${where}: ${steps}, ${ms} ms`}
    </span>
  );
}

/** The lane, under the ruler, while the moment on screen was gone back to and edits were made. */
export function EditsLane({ span }: { span: Span }) {
  const tx = useTx();
  const wound = useSeekShown();
  const edits = wound?.edits ?? [];
  if (edits.length === 0) return null;
  return (
    <div className={styles.row} data-row="edits" role="group" aria-label={tx("Edits")}>
      <span className={styles.rowName}>{tx("Edits")}</span>
      <div className={styles.track}>
        {edits
          .filter((e) => e.step >= span.from && e.step <= span.to)
          .map((e, i) => {
            const said = tx`You · ${editWords(e, tx)}`;
            const how = e.held ? tx("in the run on screen") : tx("not in the run on screen");
            return (
              <span
                key={`${e.step}:${i}`}
                className={lane.mark}
                data-edit={e.step}
                data-held={e.held || undefined}
                style={{ left: `${share(span, e.step) * 100}%` }}
                title={`${clock(e.step)} · ${said} · ${how}`}
              >
                <i className={lane.diamond} />
                <span className={lane.label}>{said}</span>
              </span>
            );
          })}
      </div>
    </div>
  );
}
