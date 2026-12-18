import { useEffect, useRef } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import type { EngineSaidLine } from "@/bindings";
import { saidText, toggleSaid, unseenMore, useSaid } from "./said";
import styles from "./SaidLine.module.css";

const open = (line: EngineSaidLine) => () => void executeAction("studio.said.open", line.number);

/**
 * The last thing the game said, under the transport: a press opens the line that printed
 * it. When more came since the list was looked at, how many, and a press on that opens
 * the list over the rail: the latest lines, the newest last.
 */
export function SaidLine() {
  const tx = useTx();
  const said = useSaid();
  const last = said.lines.at(-1);
  const more = unseenMore(said);
  useEffect(() => {
    if (!said.open) return;
    const shut = (e: KeyboardEvent) => e.key === "Escape" && toggleSaid(false);
    window.addEventListener("keydown", shut);
    return () => window.removeEventListener("keydown", shut);
  }, [said.open]);
  if (!last) return null;
  return (
    <span className={styles.said} data-testid="studio-said">
      <button type="button" className={styles.line} disabled={!last.file} title={last.text} onClick={open(last)}>
        {saidText(last)}
      </button>
      {(more > 0 || said.open || said.lines.length > 1) && (
        <button type="button" className={styles.more} aria-expanded={said.open} onClick={() => toggleSaid()}>
          {more > 0 ? tx`· ${more} more` : tx("· all")}
        </button>
      )}
    </span>
  );
}

/** The latest lines the game said, the newest last, over the rail. */
export function SaidList() {
  const tx = useTx();
  const said = useSaid();
  const list = useRef<HTMLOListElement>(null);
  // The newest is the last, and that is what is looked for.
  useEffect(() => {
    if (said.open) list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [said.open, said.lines]);
  if (!said.open) return null;
  return (
    <ol ref={list} className={styles.list} aria-label={tx("What the game said")} data-testid="studio-said-list">
      {said.lines.map((line) => (
        <li key={line.number}>
          <button type="button" className={styles.row} disabled={!line.file} onClick={open(line)}>
            <span className={styles.place}>
              {line.name && line.line !== null ? `${line.name}:${line.line}` : tx("warning")}
            </span>
            <span className={styles.text}>{line.text.replace(/\t/g, " ")}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** What the list stands over. */
export const saidAnchor = styles.anchor;
