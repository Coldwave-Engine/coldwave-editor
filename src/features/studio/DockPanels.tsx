/**
 * The dock's Tests panel, over the timeline's lanes in the Game layout, as the frame draws
 * it: a head with the panel's name, what it read and its close button, then one row a run.
 */
import type { ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { EngineTestRun } from "@/bindings";
import { pickTest, useGameTest } from "./gameTest";
import { recordedCount, unrecorded } from "./testRecorded";
import rows from "./TestRows.module.css";
import { grouped } from "./time";
import styles from "./Surface.module.css";

/** A panel's head: its name, what it read, and the close button. */
function DockHead({ name, read, children }: { name: string; read: ReactNode; children?: ReactNode }) {
  const tx = useTx();
  return (
    <div className={styles.profilerHead}>
      <b>{name}</b>
      <span className={styles.profilerQuiet}>{read}</span>
      <span className={styles.profilerGrow} />
      {children}
      <button
        type="button"
        className={styles.profilerClose}
        title={tx("Close")}
        aria-label={tx`Close ${name}`}
        onClick={() => void executeAction("studio.dock.close")}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
        </svg>
      </button>
    </div>
  );
}

/** The sign of a row: a tick in a circle, a cross in one, or the circle alone for a file that played nothing. */
function Sign({ kind }: { kind: "ok" | "error" | "none" }) {
  const circle = "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8z";
  const d =
    kind === "ok"
      ? `${circle}M5.3 8.2l1.9 1.9 3.6-3.8`
      : kind === "error"
        ? `${circle}M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4`
        : circle;
  return (
    <svg className={styles.dockSign} data-kind={kind} viewBox="0 0 16 16" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/**
 * The game's own test: one row a recorded run, and how many pass. A row is a press: its test
 * on screen in the game's own one's place, and pressed again (or the game's own row, or
 * Escape), the game's own again.
 */
export function TestsPanel() {
  const tx = useTx();
  const result = useGameTest((s) => s.result);
  const picked = useGameTest((s) => s.picked) ?? result?.run;
  const running = useGameTest((s) => s.running);
  const failure = useGameTest((s) => s.failure);
  const each = result?.each ?? [];
  // A file with no recording played nothing: it is in no count of what passes.
  const { played: runs, passing } = result ? recordedCount(result) : { played: 0, passing: 0 };
  const read = result
    ? runs === 0
      ? tx("No run recorded yet")
      : tx`${passing} of ${runs} pass on this run`
    : running
      ? tx("Testing the run")
      : (failure ?? "");
  return (
    <div className={styles.profiler} data-testid="studio-tests">
      <DockHead name={tx("Tests")} read={read} />
      <div className={styles.dockRows}>
        {each.map((run) => (
          <button
            key={run.run}
            type="button"
            className={rows.row}
            aria-pressed={run.run === picked}
            onClick={() => pickTest(run.run)}
          >
            <Sign kind={unrecorded(run) ? "none" : run.passed ? "ok" : "error"} />
            <span className={rows.words}>{runWords(tx, run)}</span>
            {/* What differs there, the step being in the words before it. A run placed only in a
                stretch has nothing more to say than its words already do. */}
            {!run.stretch && (
              <span className={styles.dockQuietMono}>
                {run.passed ? run.line : run.line.replace(/^at step \d+: /, "")}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * A recorded run's row: it replays the same, or where it first differs. A project file with no
 * recording passes with nothing played (the engine's "nothing to replay"): it has no run to be
 * the same.
 */
function runWords(tx: ReturnType<typeof useTx>, run: EngineTestRun): string {
  if (unrecorded(run)) return tx`${run.run} has no recorded run`;
  if (run.passed) return tx`${run.run} replays the same`;
  const name = run.run;
  if (typeof run.step === "number") {
    const step = grouped(run.step);
    return tx`${name} differs from step ${step}`;
  }
  if (run.stretch) {
    const from = grouped(run.stretch.from);
    const to = grouped(run.stretch.to);
    return tx`${name} differs somewhere between step ${from} and step ${to}`;
  }
  return tx`${name} differs`;
}
