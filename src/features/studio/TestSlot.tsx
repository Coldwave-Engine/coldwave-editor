/** The game's own test, at the right end of the transport row (`TestSlot`, which the foot places). */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { EngineTest } from "@/platform/ipc";
import kit from "@/ui/kit/Kit.module.css";
import { useCurrentTwoHands } from "./twoHands";
import { useGameTest } from "./gameTest";
import { useLongCheck } from "./problems";
import { ownUnrecorded } from "./testRecorded";
import { grouped } from "./time";
import { useStudio } from "./store";
import { useTrial } from "./trial";
import styles from "./Surface.module.css";
import { StateWords } from "./StateWords";
import words from "./StateWords.module.css";

/** The sign before what the test said: a tick in a circle, or a cross in one. */
function TestSign({ ok }: { ok: boolean }) {
  return (
    <svg className={styles.testSign} viewBox="0 0 16 16" aria-hidden="true">
      <path
        d={
          ok
            ? "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.3 8.2l1.9 1.9 3.6-3.8"
            : "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4"
        }
      />
    </svg>
  );
}

/** The game's own run has no recording (F1 14: "No run recorded yet"). */
function noRecording(result: EngineTest, project: string | null): boolean {
  return ownUnrecorded(result, project?.replace(/^.*[\\/]/, "") ?? null);
}

/**
 * The game's own test, at the end of the transport, in the frame's words: "✓ The run is the test,
 * and it passes" (every test passes), or "⊗ The run differs from step 362", which goes to that
 * step when pressed, or "The run differs between step 0 and step 256" where the engine names only
 * a stretch. When the game's own run passes and another recorded run does not, it says so of the
 * tests as a whole, in the frame's words for several tests: "⊗ 1 of 3 tests pass", which opens
 * the Tests panel. What differs, its line, Go there and Accept are on the card (TestCard).
 */
export function TestSlot() {
  const tx = useTx();
  const phase = useStudio((s) => s.phase);
  const ready = phase === "ready";
  const { running, result, failure } = useGameTest();
  const project = useStudio((s) => s.project);
  const onTrial = useTrial((s) => s.changes.length > 0);
  const group = (children: React.ReactNode, busy = false, noRun = false) => (
    <div
      className={noRun ? `${styles.test} ${words.noRun}` : styles.test}
      role="group"
      aria-label={tx("The game's test")}
      aria-busy={busy || undefined}
      data-no-run={noRun || undefined}
    >
      {children}
    </div>
  );
  // A check that takes long is named while it lasts, with what the engine reads (home.html, w5).
  const checking = useLongCheck();
  const info = useStudio((s) => s.info);
  const together = useCurrentTwoHands()?.together;
  if (together?.passes === false) {
    const step = together.differs?.step;
    return group(
      <span className={styles.testRun} data-ok={false}>
        <TestSign ok={false} />
        <StateWords>
          {step == null ? tx("Together, the run fails") : tx`Together, the run fails at step ${step}`}
        </StateWords>
      </span>,
    );
  }
  if (ready && checking && info) {
    const [count, scripts] = [info.scenes?.length || 1, info.scripts.length];
    const scenes = count === 1 ? tx("1 scene") : tx`${count} scenes`;
    const written = scripts === 1 ? tx("1 script") : tx`${scripts} scripts`;
    return group(<span className={kit.mn}>{tx`Checking ${scenes} · ${written}`}</span>, true);
  }
  if (running && !result) return group(tx("Testing the run"), true);
  if (failure) {
    return group(
      <span className={styles.testSaid} data-ok={false} title={failure}>
        {failure}
      </span>,
    );
  }
  if (!result) return null;
  // A game with no recording: nothing was tested, though the engine counts it passed. No mark;
  // beside the code no line at all (Record's title says what to do).
  if (noRecording(result, project)) {
    return group(<span className={styles.testSaid}>{tx("No run recorded yet")}</span>, false, true);
  }
  // The door tells the game's own run first when it fails: told of another, the own one passed.
  // The game's own run passes and another test does not: said of the tests as a whole, never
  // that all is well; pressed, the Tests panel, where each one is.
  if (!result.passed && !result.own) {
    // The frame's words for several tests ("3 of 3 tests pass"), with the sign that not all do.
    const { runs } = result;
    const passed = runs - result.failed;
    const said = tx`${passed} of ${runs} tests pass`;
    return group(
      <button
        type="button"
        className={styles.testRun}
        data-ok={false}
        title={`${said}\n${result.said}`}
        onClick={() => void executeAction("studio.tests.show")}
      >
        <TestSign ok={false} />
        <StateWords>{said}</StateWords>
      </button>,
    );
  }
  if (result.passed) {
    const passing = tx("The run is the test, and it passes");
    const title = result.passed && result.said !== passing ? `${passing}\n${result.said}` : passing;
    return group(
      <span className={styles.testRun} data-ok title={title}>
        <TestSign ok />
        <StateWords short={tx("passes")}>{passing}</StateWords>
      </span>,
    );
  }
  const step = result.step === null ? null : grouped(result.step);
  const stretch = result.stretch ?? null;
  // With a change on trial the run that was tested is the one with it: said so, as the frame does.
  const said =
    step !== null
      ? onTrial
        ? tx`On trial, the run differs from step ${step}`
        : tx`The run differs from step ${step}`
      : stretch
        ? tx`The run differs between step ${grouped(stretch.from)} and step ${grouped(stretch.to)}`
        : tx("The run differs");
  const what = result.problem?.message ?? result.line;
  const going = step !== null && ready;
  return group(
    going ? (
      <button
        type="button"
        className={styles.testRun}
        data-ok={false}
        title={`${said}\n${what}\n${tx("Press to go to that step of the recorded run")}`}
        onClick={() => void executeAction("studio.test.goToStep")}
      >
        <TestSign ok={false} />
        <StateWords>{said}</StateWords>
      </button>
    ) : (
      <span className={styles.testRun} data-ok={false} title={`${said}\n${what}`}>
        <TestSign ok={false} />
        <StateWords>{said}</StateWords>
      </span>
    ),
  );
}
