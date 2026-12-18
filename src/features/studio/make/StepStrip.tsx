/** Kept chain cards occupy the stage, as the chain's own picture. */
import { Fragment } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { ImagePreview } from "../InspectorField";
import { useLibrary } from "../library";
import { useSources } from "../notes";
import { chainOf } from "./chain";
import { stepCost, stepName, stepTime } from "./stepWords";
import styles from "./Make.module.css";

export function StepStrip() {
  const tx = useTx();
  const path = useLibrary((s) => s.picked);
  const notes = useSources((s) => s.notes);
  const chain = path ? chainOf(notes, path) : null;
  if (!chain?.steps.length) return null;
  const count = chain.steps.length;
  return (
    <div
      className={styles.chainStage}
      data-testid="make-chain-stage"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className={`${kit.tag} ${styles.chainTag}`}>
        <b>{chain.name}</b>
        <span>
          {count === 1 ? tx("1 step, a kept file with its note") : tx`${count} steps, each a kept file with its note`}
        </span>
      </div>
      <div className={styles.steps} role="listbox" aria-label={tx("Chain steps")} data-testid="make-steps">
        {chain.steps.map(({ step, path: file, note, earlier }, index) => {
          const time = stepTime(note);
          return (
            <Fragment key={step}>
              {index > 0 && <Icon name="cr" small />}
              <button
                type="button"
                role="option"
                className={styles.stepCard}
                aria-selected={file === path || earlier.some((old) => old.path === path)}
                onClick={() => void executeAction("studio.assets.pick", { path: file })}
              >
                <span className={styles.stepPicture}>
                  <ImagePreview name={file} className={styles.stepImage} />
                </span>
                <b>
                  {step} · {stepName(file)}
                </b>
                <span>
                  {note.service ?? note.by ?? tx("not said")} · {stepCost(note)}
                </span>
                <span className={styles.stepKept}>
                  <Icon name="check" small />
                  {tx`kept, ${time}`}
                </span>
              </button>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
