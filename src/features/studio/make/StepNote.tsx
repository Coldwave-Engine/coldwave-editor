/** The engine's parsed note, as numbered source lines; keys and values stay as saved. */
import { useTx } from "@/platform/i18n";
import type { SourceNote } from "../notes";
import styles from "./Make.module.css";

export function StepNote({ note }: { note: SourceNote }) {
  const tx = useTx();
  return (
    <div className={styles.stepNote} role="region" aria-label={tx("Saved note")}>
      {Object.entries(note)
        .filter(([, value]) => value !== undefined)
        .map(([key, value], index) => (
          <div className={styles.noteLine} key={key}>
            <span aria-hidden="true">{index + 1}</span>
            <code>
              {key} ={" "}
              <span data-string={typeof value === "string" || Array.isArray(value) || undefined}>
                {JSON.stringify(value)}
              </span>
            </code>
          </div>
        ))}
    </div>
  );
}
