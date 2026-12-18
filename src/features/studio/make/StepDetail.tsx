/** A saved step's head, ask and numbered note, beside the plain replay controls. */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { useLibrary } from "../library";
import { useSources } from "../notes";
import { useMake } from "./makeStore";
import { ReplayControls } from "./ReplayControls";
import { StepNote } from "./StepNote";
import { stepName, stepTime } from "./stepWords";
import styles from "./Make.module.css";

export function StepDetail() {
  const tx = useTx();
  const path = useLibrary((s) => s.picked);
  const notes = useSources((s) => s.notes);
  const problem = useMake((s) => s.problem);
  const note = path ? notes[path]?.note : null;
  if (!note?.chain || typeof note.step !== "number" || !path) return null;
  const step = note.step;
  const name = stepName(path);
  const time = stepTime(note);
  return (
    <div className={styles.stepDetail} role="group" aria-label={tx("Step detail")} data-testid="make-step-detail">
      <div className={styles.stepHead}>
        <b>{tx`Step ${step} · ${name}`}</b>
        <span>
          {note.service ?? note.by ?? tx("not said")} · {tx`kept ${time}`}
        </span>
        <ReplayControls />
      </div>
      {problem && (
        <p className={styles.note} role="status">
          {problem}
        </p>
      )}
      <div className={styles.stepBody}>
        <div className={styles.ask}>
          <div className={styles.kv}>
            <span>{tx("Asked")}</span>
            <span>{note.asked ?? tx("not said")}</span>
          </div>
          <div className={styles.kv}>
            <span>{tx("In")}</span>
            <span className={styles.inputs}>
              {note.in === undefined
                ? tx("not said")
                : note.in.length === 0
                  ? tx("nothing shown")
                  : note.in.map((file) => {
                      const input = notes[file]?.note;
                      const step = input?.chain === note.chain ? input?.step : undefined;
                      return (
                        <span key={file}>
                          <button
                            type="button"
                            className={styles.link}
                            onClick={() => void executeAction("studio.assets.pick", { path: file })}
                          >
                            {file}
                          </button>
                          {step !== undefined && <span className={styles.inputStep}> · {tx`step ${step}`}</span>}
                        </span>
                      );
                    })}
            </span>
          </div>
          <div className={styles.kv}>
            <span>{tx("Out")}</span>
            <span>{path}</span>
          </div>
          <div className={styles.kv}>
            <span>{tx("Replay")}</span>
            <span>{tx("no cost")}</span>
          </div>
        </div>
        <StepNote note={note} />
      </div>
    </div>
  );
}
