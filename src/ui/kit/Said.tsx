/**
 * Plain words first, the engine's own behind a disclosure: the line a person reads says what
 * happened and what to do; "Details" opens the engine's code and sentence as it wrote them.
 */
import type { ReactNode } from "react";
import { T } from "@/ui/T";
import { engineSaid } from "./engineSaid";
import styles from "./Said.module.css";

export function Said({
  plain,
  said,
  className,
  testId,
}: {
  /** The screen's own words: what happened, and what to do when the editor knows. */
  plain: ReactNode;
  /** What the engine said (an error or its text); under Details. */
  said?: unknown;
  className?: string;
  testId?: string;
}) {
  const { code, sentence } = engineSaid(said);
  return (
    <span className={className ? `${styles.said} ${className}` : styles.said} data-testid={testId}>
      <span className={styles.plain}>{plain}</span>
      {sentence || code ? (
        <details className={styles.details}>
          <summary>
            <T>Details</T>
          </summary>
          <span className={styles.sentence} data-part="engine-said">
            {code ? <b className={styles.code}>{code}</b> : null}
            {sentence}
          </span>
        </details>
      ) : null}
    </span>
  );
}
