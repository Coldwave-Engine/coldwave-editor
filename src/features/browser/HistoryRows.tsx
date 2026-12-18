import { Icon, IconButton } from "@/ui";
import { historyPageIcon } from "./historyIcon";
import type { BrowserHistoryEntry } from "./types";
import styles from "./Browser.module.css";

export function HistoryRows({
  entries,
  disabled,
  compact = false,
  onReopen,
  onDelete,
}: {
  entries: readonly BrowserHistoryEntry[];
  disabled: boolean;
  compact?: boolean;
  onReopen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <ul className={styles.historyList}>
      {entries.map((entry) => {
        const date = new Date(entry.visitedAt);
        return (
          <li key={entry.id}>
            {compact && <Icon name={historyPageIcon(entry.url)} size={16} className={styles.historyIcon} />}
            <button
              type="button"
              className={styles.historyEntry}
              title={entry.url}
              onClick={() => onReopen(entry.id)}
              disabled={disabled}
            >
              <strong>{entry.title.trim() || entry.url}</strong>
              <span>{entry.url}</span>
              {!compact && Number.isFinite(date.getTime()) && (
                <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>
              )}
            </button>
            <IconButton
              icon="trash"
              title="Delete history entry"
              onClick={() => onDelete(entry.id)}
              disabled={disabled}
            />
          </li>
        );
      })}
    </ul>
  );
}
