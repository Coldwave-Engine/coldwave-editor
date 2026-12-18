/**
 * A thing done to the game's files (a rename, a remove), said the calm way: in the dock's line
 * for its seconds, then let pass, as every other thing that just happened is. Its title is the
 * line; the rest of what there is to say is the line's title; its one way on (take the rename
 * back) is a button in the line, and stays in the palette after the line has gone.
 */
import { happened, unsay } from "./saying";
import styles from "./PassingNote.module.css";

export interface Passing {
  title: string;
  body?: string;
  action?: { label: string; run: () => void };
}

let said = 0;

/** Says it in the dock's line; returns its key, for `unsayPassing`. */
export function passingNote({ title, body, action }: Passing): string {
  const key = `passing:${++said}`;
  happened({
    key,
    what: (
      <span title={body}>
        <b>{title}</b>
        {action && (
          <>
            {" · "}
            <button type="button" className={styles.go} onClick={action.run}>
              {action.label}
            </button>
          </>
        )}
      </span>
    ),
  });
  return key;
}

/** The line no longer says what `passingNote` answered `key` for, if it still does. */
export function unsayPassing(key: string): void {
  unsay(key);
}
