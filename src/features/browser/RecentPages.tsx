import { useEffect, useMemo, type FormEvent } from "react";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { Button, IconButton, Input } from "@/ui";
import { HistoryRows } from "./HistoryRows";
import { useHistoryQuery } from "./useHistoryQuery";
import { useHistoryRefresh } from "./useHistoryRefresh";
import { useBrowserSessions } from "./sessions";
import type { BrowserProfileMode } from "./types";
import styles from "./Browser.module.css";

export function RecentPages({ mode, active = true }: { mode: BrowserProfileMode | null; active?: boolean }) {
  const project = useProject((state) => state.project);
  if (!active || mode !== "workspace" || !project) return null;
  return <RememberedRecents project={project} />;
}

function RememberedRecents({ project }: { project: object }) {
  useHistoryRefresh();
  const sessions = useBrowserSessions();
  const [query, setQuery] = useHistoryQuery();
  useEffect(() => {
    void executeAction("browser.searchHistory", { query: "" });
  }, [project]);
  const entries = useMemo(
    () => [...sessions.history].sort((a, b) => b.visitedAt - a.visitedAt).slice(0, sessions.query ? 100 : 6),
    [sessions.history, sessions.query],
  );
  function search(event: FormEvent) {
    event.preventDefault();
    void executeAction("browser.searchHistory", { query });
  }
  return (
    <section className={styles.recents} aria-label={tx("Recent pages")}>
      <header className={styles.recentsHeader}>
        <strong>{sessions.query ? tx("Search results") : tx("Recent pages")}</strong>
        <Button
          size="small"
          variant="ghost"
          onClick={() => void executeAction("browser.clearHistory")}
          disabled={sessions.changing}
        >
          {tx("Clear history")}
        </Button>
      </header>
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
      <div className={styles.recentsList}>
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
        {sessions.loading ? (
          <p role="status" className={styles.muted}>
            {tx("Loading history…")}
          </p>
        ) : (
          <HistoryRows
            entries={entries}
            compact
            disabled={sessions.changing}
            onReopen={(entryId) => void executeAction("browser.reopenHistory", { entryId })}
            onDelete={(entryId) => void executeAction("browser.deleteHistory", { entryId })}
          />
        )}
        {!sessions.loading && !entries.length && (
          <p className={styles.muted}>{sessions.query ? tx("No matching pages.") : tx("No remembered pages yet.")}</p>
        )}
      </div>
      <footer>
        <Button size="small" variant="ghost" onClick={() => void executeAction("browser.open", { showHistory: true })}>
          {tx("View all history")}
        </Button>
      </footer>
    </section>
  );
}
