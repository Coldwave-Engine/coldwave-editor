/**
 * The game's problems in the dock, over the lanes, as the frame's dock panel draws them: what
 * the engine's check found in the scene and its scripts, an error or a warning a row. A row is
 * the engine's sentence, wrapped as long as it is, then where it is ("race.luau:31") as a link
 * that opens the line, then the engine's code. A failing test of the game's own recorded run is
 * a row too; its link goes to the step the run first differs at.
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { useGameTest } from "./gameTest";
import { said } from "./problems";
import { useStudio } from "./store";
import { grouped } from "./time";
import { Words } from "./Words";
import styles from "./Surface.module.css";

/** A file's place as a person reads it: its name, and its line counted from 1. */
export function problemPlace(file: string | null, line: number | null): string | null {
  if (!file) return null;
  const name = file.split(/[\\/]/).pop() ?? file;
  return line === null ? name : `${name}:${line + 1}`;
}

export function ProblemsPanel() {
  const tx = useTx();
  const check = useStudio((s) => s.check);
  const scene = useStudio((s) => s.scene);
  const scripts = useStudio((s) => s.info?.scripts.length ?? null);
  const test = useGameTest((s) => s.result);
  const failing = test && !test.passed ? test : null;
  const sceneName = scene?.replace(/^.*\//, "").replace(/\.toml$/, "") ?? null;
  return (
    <div className={styles.problems} data-testid="studio-problems">
      <div className={styles.problemsHead}>
        <b>{tx("Problems")}</b>
        {sceneName && scripts !== null && (
          <span className={styles.problemsPlace}>
            {scripts === 1 ? tx`${sceneName} and its script` : tx`${sceneName} and its ${scripts} scripts`}
          </span>
        )}
        <span className={kit.grow} />
        <button
          type="button"
          className={kit.ib}
          aria-label={tx("Close the problems")}
          title={tx("Close")}
          onClick={() => void executeAction("studio.problems.close")}
        >
          <Icon name="x" small />
        </button>
      </div>
      <ul className={styles.problemRows} aria-label={tx("Problems")}>
        {check.length === 0 && !failing && (
          <li className={styles.problemRow}>
            <Icon name="okc" small className={styles.problemOk} />
            <span className={styles.problemSays}>{tx("No problems.")}</span>
          </li>
        )}
        {check.map((problem, i) => {
          const at = problemPlace(problem.file, problem.line);
          return (
            <li
              key={`${problem.file}:${problem.line}:${i}`}
              className={styles.problemRow}
              data-error={problem.error || undefined}
            >
              {/* An error's mark is the red ✕; a warning's the kit's warning mark, in amber. */}
              <Icon
                name={problem.error ? "x" : "warn"}
                small
                className={problem.error ? styles.problemError : styles.problemWarning}
              />
              <span className={styles.problemSays}>
                <Words text={said(problem)} />
                {at && (
                  <>
                    {" "}
                    <button
                      type="button"
                      className={styles.problemAt}
                      title={tx("Open the line")}
                      onClick={() =>
                        void executeAction("studio.problems.open", { file: problem.file, line: problem.line ?? 0 })
                      }
                    >
                      {at}
                    </button>
                  </>
                )}
                {problem.code && (
                  <>
                    {" "}
                    <span className={styles.problemCode}>{problem.code}</span>
                  </>
                )}
              </span>
            </li>
          );
        })}
        {failing && (
          <li className={styles.problemRow} data-error="">
            <Icon name="x" small className={styles.problemError} />
            <span className={styles.problemSays}>
              {failing.line} {/* Where the test's value was written, else the step the run first differs at. */}
              {failing.problem?.file ? (
                <button
                  type="button"
                  className={styles.problemAt}
                  title={tx("Open the line")}
                  onClick={() =>
                    void executeAction("studio.problems.open", {
                      file: failing.problem!.file,
                      line: failing.problem!.line ?? 0,
                    })
                  }
                >
                  {problemPlace(failing.problem.file, failing.problem.line)}
                </button>
              ) : (
                <GoToStep to={failing.step ?? failing.stretch?.from ?? null} />
              )}
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}

/**
 * Where a failing test with no line to open is gone to, named as the Why? card names it:
 * "Go to step 131", or a stretch's start, "Go to step 0".
 */
function GoToStep({ to }: { to: number | null }) {
  const tx = useTx();
  const step = to === null ? null : grouped(to);
  return (
    <button type="button" className={styles.problemAt} onClick={() => void executeAction("studio.test.goToStep")}>
      {step === null ? tx("Go to the step") : tx`Go to step ${step}`}
    </button>
  );
}
