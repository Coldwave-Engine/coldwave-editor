/**
 * Recording a run and naming it as a test, as the published frame draws it: the button at
 * the end of the transport (Record this run, Stop recording, Record again), the word over
 * the picture while it records, the dialog that names the run (its name, its files, what it
 * replays, its shots, Throw away and Save the test), and the dock line's words for each.
 */
import { useEffect, useRef, type ReactNode } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "./Icon";
import { StateWords } from "./StateWords";
import { nameTest, removeShot, testName, useRecord } from "./record";
import { useGameTest } from "./gameTest";
import { clock, grouped } from "./time";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./RecordRun.module.css";

/** At the end of the transport: start a run, stop it, or start again over a run not yet saved. */
export function RecordButton() {
  const tx = useTx();
  const phase = useRecord((s) => s.phase);
  const recording = phase === "recording";
  return (
    <>
      <span className={styles.sep} aria-hidden="true" />
      <button
        type="button"
        className={clsx(kit.btn, kit.quiet, styles.record)}
        aria-pressed={recording}
        disabled={phase === "saving"}
        title={
          recording
            ? tx("Stop, and name the run to keep it as a test")
            : tx("Record this run; it becomes a test that replays it")
        }
        onClick={() => void executeAction("studio.run.record")}
      >
        <Icon name={recording ? "stop" : "rec"} small solid />
        <StateWords>
          {recording ? tx("Stop recording") : phase === "naming" ? tx("Record again") : tx("Record this run")}
        </StateWords>
      </button>
    </>
  );
}

/** Over the picture while it records: from where, and that the keys are kept. */
export function RecordingTag() {
  const tx = useTx();
  const recording = useRecord((s) => s.phase === "recording");
  if (!recording) return null;
  return (
    <div className={clsx(kit.tag, styles.tag)} data-testid="studio-recording">
      <Icon name="rec" small solid />
      <b className={styles.tagName}>{tx("Recording")}</b>
      <span className={kit.q}>{tx("from step 0 · your keys are kept")}</span>
    </div>
  );
}

/** The dock line's words while a run records or waits for its name; null otherwise. */
export function useRecordSaid(): string | null {
  const phase = useRecord((s) => s.phase);
  const steps = useRecord((s) => s.steps);
  if (phase === "recording") return "recording";
  if (phase === "naming" || phase === "saving") return `recorded:${steps}`;
  return null;
}

export function RecordLine({ said }: { said: string }) {
  const tx = useTx();
  const steps = useRecord((s) => s.steps);
  const count = grouped(steps);
  return said === "recording" ? (
    <span className={styles.line}>
      <b>{tx("Recording")}</b> {tx("from step 0 · every step and every key, as the engine plays them")}
    </span>
  ) : (
    <span className={styles.line}>
      <b>{tx("Recorded")}</b> {tx`${count} steps · name it to keep it as a test`}
    </span>
  );
}

/** What was last done with a run, for a moment in the dock line. */
export function useRecordDone(): { what: ReactNode; kind: string } | null {
  const tx = useTx();
  const done = useRecord((s) => s.done);
  if (!done) return null;
  if (!done.saved) return { what: tx("Thrown away; nothing was saved"), kind: "record:dropped" };
  const { saved, shots } = done;
  const count = grouped(done.steps);
  const pictures = shots === 1 ? tx("1 shot") : tx`${shots} shots`;
  const passes = done.passed ? tx("it passes") : tx("it does not pass");
  return {
    what: (
      <span className={styles.line}>
        <b>{done.source ? tx`Saved ${saved}.toml` : tx`Saved tests/${saved}.run`}</b>{" "}
        {tx`· ${count} steps · ${pictures} · ${passes}`}
      </span>
    ),
    kind: `record:${saved}`,
  };
}

/** The dialog that names a recorded run: above the transport, at the picture's right. */
export function NameTest() {
  const tx = useTx();
  const phase = useRecord((s) => s.phase);
  const steps = useRecord((s) => s.steps);
  const name = useRecord((s) => s.name);
  const source = useRecord((s) => s.source);
  const shots = useRecord((s) => s.shots);
  const end = useRecord((s) => s.end);
  const failure = useRecord((s) => s.failure);
  const runs = useGameTest((s) => s.result?.runs ?? null);
  const field = useRef<HTMLInputElement>(null);
  const open = phase === "naming" || phase === "saving";
  useEffect(() => {
    if (open) field.current?.select();
  }, [open]);
  if (!open) return null;
  const clean = testName(name) || "…";
  const length = clock(steps);
  const count = grouped(steps);

  return (
    <div className={styles.dialog} role="dialog" aria-label={tx("A test from this run")}>
      <div className={styles.head}>
        <b>{tx("A test from this run")}</b>
        <span>{tx`0:00.0 – ${length} · ${count} steps`}</span>
      </div>
      <label className={styles.field}>
        <span>{tx("Name")}</span>
        <input
          ref={field}
          className={styles.input}
          value={name}
          spellCheck={false}
          aria-label={tx("The test's name")}
          onChange={(e) => nameTest(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") void executeAction("studio.run.saveTest");
            if (e.key === "Escape") void executeAction("studio.run.drop");
          }}
        />
      </label>
      <div className={styles.field}>
        <span>{tx("File")}</span>
        <span className={styles.files} data-testid="studio-test-files">
          {`${clean}.toml · ${source ?? `tests/${clean}.run`}`}
        </span>
      </div>
      <div className={clsx(styles.field, styles.top)}>
        <span>{tx("It replays")}</span>
        <span>
          {tx(
            "your keys from step 0, and checks the game against this run at every step. On a difference it names the step, the value and the line.",
          )}
        </span>
      </div>
      <div className={clsx(styles.field, styles.top, styles.shotsRow)}>
        <span>{tx("Shots")}</span>
        <span className={styles.shots}>
          {shots.map((s) => (
            <figure key={s.step}>
              <button
                type="button"
                className={styles.shot}
                title={tx("Leave this shot out")}
                onClick={() => removeShot(s.step)}
              >
                {s.png && <img src={s.png} alt="" />}
              </button>
              <figcaption>{clock(s.step)}</figcaption>
            </figure>
          ))}
          <figure>
            <span className={styles.shot}>{end && <img src={end} alt="" />}</span>
            <figcaption>{tx("the end")}</figcaption>
          </figure>
          <button
            type="button"
            className={styles.add}
            title={tx("A shot at the moment on the rail")}
            aria-label={tx("A shot at the moment on the rail")}
            onClick={() => void executeAction("studio.run.addShot")}
          >
            <Icon name="plus" small />
          </button>
        </span>
      </div>
      {failure && (
        <p className={styles.failure} role="alert">
          {failure}
        </p>
      )}
      <div className={styles.foot}>
        <span className={kit.q}>
          {runs === null
            ? tx("Runs with the other tests")
            : runs === 1
              ? tx("Runs with the other test")
              : tx`Runs with the other ${runs} tests`}
        </span>
        <button
          type="button"
          className={clsx(kit.btn, kit.quiet)}
          disabled={phase === "saving"}
          onClick={() => void executeAction("studio.run.drop")}
        >
          {tx("Throw away")}
        </button>
        <button
          type="button"
          className={clsx(kit.btn, kit.forward)}
          disabled={phase === "saving"}
          aria-busy={phase === "saving" || undefined}
          onClick={() => void executeAction("studio.run.saveTest")}
        >
          {tx("Save the test")}
        </button>
      </div>
    </div>
  );
}
