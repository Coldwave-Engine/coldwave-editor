import { useBrowserLaunch } from "./useBrowserLaunch";
import { tx } from "@/platform/i18n";
import { Button } from "@/ui";
import styles from "./BrowserStart.module.css";

export function BrowserTools({ disabled = false, browserKey }: { disabled?: boolean; browserKey?: string }) {
  const { launch, busy, error } = useBrowserLaunch();
  return (
    <section className={styles.tools} aria-label={tx("Browser tools")} aria-busy={busy}>
      <h3>{tx("Tools")}</h3>
      <div className={styles.grid}>
        <Button
          variant="ghost"
          size="small"
          icon="browser-preview"
          disabled={disabled || busy}
          onClick={() => void launch("browser.open")}
        >
          {tx("Open Browser")}
        </Button>
        <Button
          variant="ghost"
          size="small"
          icon="eye"
          disabled={disabled || busy}
          onClick={() =>
            void launch(
              browserKey ? "browser.newPrivate" : "browser.open",
              browserKey ? { key: browserKey } : { mode: "private" },
            )
          }
        >
          {tx("New private")}
        </Button>
        <Button
          variant="ghost"
          size="small"
          icon="history"
          disabled={disabled || busy}
          onClick={() =>
            void launch(
              browserKey ? "browser.sessions" : "browser.open",
              browserKey ? { key: browserKey } : { showHistory: true },
            )
          }
        >
          {tx("View all history")}
        </Button>
        <Button
          variant="ghost"
          size="small"
          icon="file"
          disabled={disabled || busy}
          onClick={() => void launch("file.openFile")}
        >
          {tx("Open file…")}
        </Button>
      </div>
      {error && (
        <p role="alert" className={styles.launchError}>
          {error}
        </p>
      )}
    </section>
  );
}
