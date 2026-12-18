/**
 * A finished request as one line, and older requests as one line together. The layout a
 * conversation sits in asks for this (its chrome filter) and may say what came of a
 * request: for a game, whether its change was kept and at what moment of the game.
 */
import type { ReactNode } from "react";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui";
import { useChromeFilter } from "@/workbench/chromeFilter";
import styles from "./RequestFolds.module.css";
import type { ConversationRow, RequestRow } from "./conversationRows";
import { Fold } from "./Folds";

/** The first line of what was asked, without the tags' sigils. */
export const requestTitle = (text: string) =>
  (text.split("\n").find((line) => line.trim()) ?? "").trim().replace(/(^|\s)[@#](?=\S)/g, "$1");

export function RequestFold({ row, offset, children }: { row: RequestRow; offset: number; children: ReactNode }) {
  const note = useChromeFilter((s) => s.filter?.conversation?.requestNote)?.(row.sentMs, row.untilMs);
  return (
    <Fold
      id={`request:${row.index + offset}`}
      className={styles.request}
      summary={
        <summary className={styles.line} data-request={row.sentMs ?? ""} onClick={() => note?.open?.()}>
          <Icon name="chevron-right" size={12} className={styles.chevron} />
          <span className={styles.title}>{requestTitle(row.text)}</span>
          {note && <span className={styles.note}>{note.text}</span>}
        </summary>
      }
    >
      <div className={styles.body}>{children}</div>
    </Fold>
  );
}

export function EarlierFold({
  row,
  offset,
  children,
}: {
  row: Extract<ConversationRow, { kind: "earlier" }>;
  offset: number;
  children: ReactNode;
}) {
  const tx = useTx();
  const noteOf = useChromeFilter((s) => s.filter?.conversation?.requestNote);
  const count = row.requests.length;
  const notes = noteOf ? row.requests.map((r) => noteOf(r.sentMs, r.untilMs)) : [];
  const kept = notes.filter((n) => n?.kept).length;
  const back = notes.filter((n) => n && !n.kept).length;
  // "{at} kept" and "{file} put back" are one catalog entry each, whatever is put in them.
  const at = kept;
  const file = back;
  return (
    <Fold
      id={`earlier:${row.index + offset}`}
      className={styles.request}
      summary={
        // What it spans, so a mark on the game's rail can open it for a request inside.
        <summary
          className={styles.line}
          data-earlier-from={row.requests[0]?.sentMs ?? ""}
          data-earlier-until={row.requests.at(-1)?.untilMs ?? ""}
        >
          <Icon name="chevron-right" size={12} className={styles.chevron} />
          <span className={styles.title}>{tx`Earlier, ${count} requests`}</span>
          {(kept > 0 || back > 0) && (
            <span className={styles.note}>
              {[kept > 0 ? tx`${at} kept` : null, back > 0 ? tx`${file} put back` : null].filter(Boolean).join(", ")}
            </span>
          )}
        </summary>
      }
    >
      <div className={styles.body}>{children}</div>
    </Fold>
  );
}
