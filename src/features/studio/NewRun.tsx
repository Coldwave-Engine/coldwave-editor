/**
 * A script saved while the game stands back in a kept run, as the published frame draws it
 * (time frame 4b, "A script saved while you are dragged back"): the dock's one line says the
 * run is new from that step, or that the moment on screen is from before the change, as
 * recorded; the transport's test answer says it is from before the change, with Test again;
 * the ruler marks the save with a diamond and the new run's length with a line.
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { newRunSaid, useNewRun, type NewRun } from "./kept";
import { useGameTest } from "./gameTest";
import { useLoop } from "./loop";
import { share, type Span } from "./span";
import { TestSlot } from "./TestSlot";
import { grouped } from "./time";
import surface from "./Surface.module.css";
import styles from "./NewRun.module.css";

/** The dock's line in a new run. */
export function NewRunLine({ run, at }: { run: NewRun; at: number }) {
  const tx = useTx();
  const said = newRunSaid(run, at);
  if (said.kind === "new") {
    const from = grouped(said.from);
    return (
      <span className={surface.engineLine} data-testid="studio-new-run">
        <b className={surface.seekStep}>{tx`From step ${from}: a new run`}</b>
        {tx(", with your change")}
      </span>
    );
  }
  const shown = grouped(said.at);
  return (
    <span className={surface.engineLine} data-testid="studio-new-run">
      <b className={surface.seekStep}>{tx`Step ${shown}`}</b> {tx("· before your change, as recorded")}
    </span>
  );
}

/** What the dock says of a new run: one made by a key pressed along a run kept (Loop's or
 *  not), else one made by a script saved while back in a run; none. */
export type RunSaidOf = { keys: number } | { run: NewRun };

export function useRunSaid(): RunSaidOf | null {
  const keys = useLoop((s) => s.keysFrom);
  const run = useNewRun((s) => s.run);
  return keys !== null ? { keys } : run ? { run } : null;
}

export function RunSaid({ said, at }: { said: RunSaidOf; at: number }) {
  return "keys" in said ? <KeysLine from={said.keys} /> : <NewRunLine run={said.run} at={at} />;
}

/** A key pressed along a run kept: the run is new from that step, said as a change's is. */
export function KeysLine({ from }: { from: number }) {
  const tx = useTx();
  const step = grouped(from);
  return (
    <span className={surface.engineLine} data-testid="studio-new-run">
      <b className={surface.seekStep}>{tx`From step ${step}: a new run`}</b>
      {tx(", with your keys")}
    </span>
  );
}

/** In the test's place: it passed, before this change; and the way to test again. */
/** `step`: a key made the run new from there. The test plays the recorded run, which no key
 *  changes, so there is nothing to test again: recording from there makes the run a test. */
function PassedBefore({ step }: { step?: number }) {
  const tx = useTx();
  return (
    <div className={surface.test} role="group" aria-label={tx("The game's test")}>
      <span className={styles.before}>
        <svg className={styles.sign} viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.3 8.2l1.9 1.9 3.6-3.8" />
        </svg>
        {step === undefined ? tx("Passed before this change") : tx`Passed before step ${grouped(step)}`}
      </span>
      {step === undefined && (
        <button type="button" className={styles.go} onClick={() => void executeAction("studio.game.test")}>
          {tx("Test again")}
        </button>
      )}
    </div>
  );
}

/** The transport's test, or in its place what it said before the run on screen became a new
 *  one: after a key at step N, "Passed before step N"; after a script saved while back,
 *  "Passed before this change · Test again". Gone back before N, the test's own line again. */
export function TestPlace() {
  const run = useNewRun((s) => s.run);
  const keys = useLoop((s) => s.keysFrom);
  const passed = useGameTest((s) => s.result?.passed === true);
  if (keys !== null && passed) return <PassedBefore step={keys} />;
  return run && !run.tested && run.passedBefore ? <PassedBefore /> : <TestSlot />;
}

/** On the ruler: a diamond at the save, and a line along the ruler's foot to where the new run has come. */
export function NewRunMarks({ run, span, at }: { run: NewRun; span: Span; at: number }) {
  const tx = useTx();
  const place = (step: number) => Math.max(0, Math.min(100, share(span, step) * 100));
  const reached = Math.max(run.furthest, at);
  const from = place(run.from);
  const script = run.script;
  const step = grouped(run.from);
  return (
    <>
      <i
        className={styles.length}
        aria-hidden="true"
        style={{ left: `${from}%`, width: `${Math.max(0, place(reached) - from)}%` }}
      />
      <i
        className={styles.save}
        data-saved-at={run.from}
        style={{ left: `${from}%` }}
        title={tx`You saved ${script} at step ${step}`}
      />
    </>
  );
}

/** Across the lanes under Input: where the new run has come to; nothing is played past it yet. */
export function NewRunEnd({ run, span, at }: { run: NewRun; span: Span; at: number }) {
  const reached = Math.max(run.furthest, at);
  if (reached < span.from || reached > span.to) return null;
  return <i className={styles.end} aria-hidden="true" style={{ left: `${share(span, reached) * 100}%` }} />;
}
