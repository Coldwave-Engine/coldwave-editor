import { useEffect, type FormEvent } from "react";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { Button, IconButton, Input } from "@/ui";
import { useBrowserSessions } from "./sessions";
import { HistoryRows } from "./HistoryRows";
import { useHistoryQuery } from "./useHistoryQuery";
import { useHistoryRefresh } from "./useHistoryRefresh";
import type { BrowserProfileMode } from "./types";
import styles from "./Browser.module.css";

const run = (id: string, key: string, extra: Record<string, unknown> = {}) => void executeAction(id, { key, ...extra });

export function SessionPanel({
  browserKey,
  mode,
  active = true,
}: {
  browserKey: string;
  mode: BrowserProfileMode | null;
  active?: boolean;
}) {
  useHistoryRefresh(active);
  const sessions = useBrowserSessions();
  const [query, setQuery] = useHistoryQuery();
  useEffect(() => {
    if (active) run("browser.refreshHistory", browserKey);
  }, [browserKey, active]);
  function search(event: FormEvent) {
    event.preventDefault();
    run("browser.searchHistory", browserKey, { query });
  }
  return (
    <aside className={styles.sessions} aria-label={tx("Sessions and history")}>
      <header>
        <strong>{tx("Sessions and history")}</strong>
        <IconButton
          icon="refresh"
          title="Refresh history"
          action="browser.refreshHistory"
          actionArg={{ key: browserKey }}
          disabled={sessions.changing}
        />
        <IconButton
          icon="close"
          title="Close sessions and history"
          action="browser.sessions"
          actionArg={{ key: browserKey }}
        />
      </header>
      <div className={styles.sessionBody}>
        <div className={styles.sessionMode}>
          <strong>
            {mode === "workspace"
              ? tx("Remembered preview")
              : mode === "private"
                ? tx("Private preview")
                : tx("Preview session")}
          </strong>
          <p>
            {mode === "workspace"
              ? tx("Cookies and site storage are remembered for this workspace.")
              : tx(
                  "Private previews do not save browsing history. Their cookies and site storage are discarded when the preview closes.",
                )}
          </p>
          <div className={styles.sessionButtons}>
            <Button
              size="small"
              onClick={() => run("browser.newRemembered", browserKey)}
              disabled={sessions.persistentProfiles !== true}
            >
              {tx("New remembered")}
            </Button>
            <Button size="small" onClick={() => run("browser.newPrivate", browserKey)}>
              {tx("New private")}
            </Button>
          </div>
          {sessions.persistentProfiles === false && (
            <p>
              {tx(
                "Remembered sessions require macOS 14 or later. Private previews are available on supported desktop systems.",
              )}
            </p>
          )}
        </div>
        <form className={styles.historySearch} onSubmit={search}>
          <Input
            aria-label="Search browsing history"
            placeholder="Search title or URL"
            maxLength={256}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            disabled={sessions.changing}
          />
          <IconButton icon="search" title="Search browsing history" type="submit" disabled={sessions.changing} />
        </form>
        {sessions.error && (
          <p role="alert" className={styles.historyError}>
            {sessions.error}
          </p>
        )}
        {sessions.notice && (
          <p role="status" className={styles.muted}>
            {sessions.notice}
          </p>
        )}
        <div className={styles.historyHeading}>
          <strong>{sessions.query ? tx("Search results") : tx("Recent pages")}</strong>
          {sessions.loading && <span role="status">{tx("Loading history…")}</span>}
        </div>
        <HistoryRows
          entries={sessions.history}
          disabled={sessions.changing}
          onReopen={(entryId) => run("browser.reopenHistory", browserKey, { entryId })}
          onDelete={(entryId) => run("browser.deleteHistory", browserKey, { entryId })}
        />
        {!sessions.loading && !sessions.history.length && (
          <p className={styles.muted}>{sessions.query ? tx("No matching pages.") : tx("No remembered pages yet.")}</p>
        )}
        <p className={styles.muted}>{tx("Showing up to 100 recent pages. Private previews are not recorded.")}</p>
      </div>
      <footer className={styles.sessionFooter}>
        <strong>{tx("This workspace · all time")}</strong>
        <div className={styles.sessionButtons}>
          <Button
            size="small"
            variant="ghost"
            onClick={() => run("browser.clearHistory", browserKey)}
            disabled={sessions.changing}
          >
            {tx("Clear history")}
          </Button>
          <Button
            size="small"
            variant="ghost"
            onClick={() => run("browser.clearSiteData", browserKey)}
            disabled={sessions.changing || sessions.persistentProfiles !== true}
          >
            {tx("Clear site data")}
          </Button>
        </div>
        <span>{tx("Clearing site data closes remembered previews. Private previews stay open.")}</span>
      </footer>
    </aside>
  );
}
