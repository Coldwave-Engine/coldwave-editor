/** Asks for the name of the game about to be made: on the start screen, and over a project that is open. */
import { useId } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { T } from "@/ui";
import { namingPath, TEMPLATE_INFO, tildify, useStart } from "./model";
import styles from "./Start.module.css";

export function NamePanel() {
  const tx = useTx();
  const { naming, busy, home } = useStart();
  const opening = useProject((s) => s.opening);
  const nameId = useId();
  const blocked = !!busy || opening;
  if (!naming) return null;
  return (
    <form
      className={styles.naming}
      aria-label={tx("Name the game")}
      onSubmit={(e) => {
        e.preventDefault();
        void executeAction("start.createNamed");
      }}
    >
      <label htmlFor={nameId} className={styles.namingLabel}>
        <T>Name the game</T>
        <span className={styles.chip}>{tx(TEMPLATE_INFO[naming.template]?.name ?? naming.template)}</span>
      </label>
      <div className={styles.namingRow}>
        <input
          id={nameId}
          className={styles.name}
          value={naming.name}
          disabled={blocked}
          spellCheck={false}
          autoComplete="off"
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => void executeAction("start.nameGame", e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              void executeAction("start.cancelNaming");
            }
          }}
        />
        <button type="submit" className={styles.go} disabled={blocked || !naming.name.trim() || !!naming.problem}>
          <T>Create</T>
        </button>
        <button
          type="button"
          className={styles.ghost}
          disabled={blocked}
          onClick={() => void executeAction("start.cancelNaming")}
        >
          <T>Cancel</T>
        </button>
      </div>
      <p className={styles.where}>
        <span className={styles.mono} data-testid="start-game-path">
          {tildify(namingPath(naming), home)}
        </span>
        <button
          type="button"
          className={styles.link}
          disabled={blocked}
          onClick={() => void executeAction("start.chooseFolder")}
        >
          <T>Choose folder…</T>
        </button>
      </p>
      {naming.problem && (
        <p className={styles.error} role="alert">
          {naming.problem}
        </p>
      )}
    </form>
  );
}

/** The same question over an open project, where there is no start screen to ask it on. */
export function NameDialog() {
  const naming = useStart((s) => s.naming);
  const open = useProject((s) => s.project !== null);
  if (!naming || !open) return null;
  return (
    <div
      className={styles.scrim}
      onMouseDown={(e) => e.target === e.currentTarget && void executeAction("start.cancelNaming")}
    >
      <div className={styles.dialog} role="dialog" aria-modal="true">
        <NamePanel />
      </div>
    </div>
  );
}
