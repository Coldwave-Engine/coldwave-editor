import { useMemo, useState, useSyncExternalStore } from "react";
import { Button, Dialog, Input } from "@/ui";
import { tx } from "@/platform/i18n";
import { subscribeInsightLibrary, insightLibraryRevision } from "./library";
import { useInsightUi } from "./uiState";
import { insightLibrary, runInsightOperation } from "./service";
import { insightController } from "./controller";
import styles from "./Insights.module.css";
export function InsightLibraryOverlay() {
  const { libraryOpen, saveTarget } = useInsightUi();
  if (!libraryOpen && !saveTarget) return null;
  return <LibraryDialog key={saveTarget ?? "library"} saveTarget={saveTarget} />;
}
function LibraryDialog({ saveTarget }: { saveTarget: string | null }) {
  const libraryOpen = !saveTarget;
  const revision = useSyncExternalStore(subscribeInsightLibrary, insightLibraryRevision);
  const library = useMemo(() => {
    try {
      return { revision, items: insightLibrary().list(), error: "" };
    } catch (e) {
      return { revision, items: [], error: String(e) };
    }
  }, [revision]);
  const items = library.items;
  const [name, setName] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const close = () => useInsightUi.setState({ libraryOpen: false, saveTarget: null });
  const perform = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      title={tx(saveTarget ? "Save insight" : "Saved insights")}
      onClose={close}
      width="min(660px, calc(100vw - 32px))"
    >
      <div className={styles.library}>
        {saveTarget ? (
          <>
            <label>
              {tx("Insight name")}
              <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={160} />
            </label>
            <p className={styles.secondary}>
              {tx("Saves the query, parameters and chart settings. Result rows are not saved.")}
            </p>
            <Button
              variant="primary"
              disabled={busy || !name.trim()}
              onClick={() =>
                void perform(async () => {
                  const target = insightController.get(saveTarget);
                  await runInsightOperation("save", { targetId: target.id, revision: target.revision, name });
                  close();
                })
              }
            >
              {tx("Save insight")}
            </Button>
          </>
        ) : items.length ? (
          <div className={styles.savedList}>
            {items.map((item) => (
              <article key={item.id} className={styles.saved}>
                <div>
                  <strong>{item.name}</strong>
                  <div className={styles.secondary}>
                    {item.query.driver} · {item.config.kind} · {item.query.sourceId}
                  </div>
                </div>
                <div className={styles.savedButtons}>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        await runInsightOperation("restore", { id: item.id });
                        close();
                      })
                    }
                  >
                    {tx("Open query")}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        await runInsightOperation("delete", { id: item.id });
                      })
                    }
                  >
                    {tx("Delete")}
                  </Button>
                </div>
                <details>
                  <summary>{tx("Query details")}</summary>
                  <pre>{item.query.sql || tx("This result has no saved query definition")}</pre>
                </details>
              </article>
            ))}
          </div>
        ) : (
          <p>{tx("Save a chart to return to its analysis later.")}</p>
        )}
        {libraryOpen && (
          <p className={styles.secondary}>
            {tx("Opening an insight restores its query and settings. Run it explicitly to load fresh results.")}
          </p>
        )}
        {(error || library.error) && (
          <p role="alert" className={styles.error}>
            {error || library.error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
