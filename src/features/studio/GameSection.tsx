/**
 * What every section of the game's card shares: the project file's name, a section's folding
 * head, and a line of a file that opens in Code.
 */
import type { ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { useGame } from "./gameSaid";
import { useStudio } from "./store";
import own from "./GameCard.module.css";
import styles from "./Studio.module.css";

const PROJECT_FILE = "game.toml";

/** The project file's own name, as the head and every line of the card says it. */
export function useProjectFile(): string {
  const project = useStudio((s) => s.project);
  return project?.split(/[\\/]/).pop() ?? PROJECT_FILE;
}

/** A section's head: it folds the section, and folded says it in brief at its end. */
export function SectionHead({
  name,
  title,
  sum,
  at,
}: {
  name: string;
  title: string;
  sum: ReactNode;
  /** The line of the project file the table starts at, from 1: said at the open head's end, and opened in Code. */
  at?: number;
}) {
  const tx = useTx();
  const open = useGame((s) => s.open[name] ?? false);
  const file = useProjectFile();
  const where = `${file}:${at}`;
  return (
    <div className={styles.partHead}>
      <button
        type="button"
        className={styles.partFold}
        aria-expanded={open}
        onClick={() => void executeAction("studio.game.table", { name, open: !open })}
      >
        <Icon name={open ? "cd" : "cr"} small className={styles.partChevron} />
        {title}
      </button>
      {open && at !== undefined && name !== "tuning" ? (
        <button
          type="button"
          className={styles.partAt}
          title={tx`Open ${where} in Code`}
          onClick={() => void executeAction("studio.why.open", { file, line: at })}
        >
          {where}
        </button>
      ) : (
        (name === "tuning" || !open) && <span className={styles.partSum}>{sum}</span>
      )}
    </div>
  );
}

/** A line of a file of the game, opened in Code when pressed. */
export function Place({ file, line }: { file: string; line: number }) {
  const tx = useTx();
  const where = `${file}:${line}`;
  return (
    <button
      type="button"
      className={styles.whyCardLink}
      title={tx`Open ${where} in Code`}
      onClick={() => void executeAction("studio.why.open", { file, line })}
    >
      {where}
    </button>
  );
}

/** A row of a table opened: what it is called, and what the game has there, read only. */
export function Says({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.kv}>
      <span className={styles.kvName}>{label}</span>
      <span className={own.says}>{children}</span>
      <span />
    </div>
  );
}
