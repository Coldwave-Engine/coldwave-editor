import { useEffect, useState, type ReactNode } from "react";
import { executeActionOrThrow } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { Icon } from "@/ui";
import { useToolWindowShown } from "@/workbench/contributions";
import { stopDisplay, useDisplay } from "./displayStore";
import { DisplayDock } from "./DisplayDock";
import { WindowPreview } from "./WindowPreview";
import styles from "./AppWindows.module.css";

export function AppWindows({ children }: { children?: ReactNode }) {
  const { session, busy, error, details } = useDisplay();
  const [fit, setFit] = useState(true);
  const [bezel, setBezel] = useState(true);
  const shown = useToolWindowShown();
  useEffect(() => {
    if (!shown) stopDisplay();
    const hide = () => {
      if (document.hidden) stopDisplay();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      stopDisplay();
    };
  }, [shown]);
  return (
    <section
      className={styles.root}
      aria-label={tx("Device Preview frame")}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.contains(event.target as Node)) {
          event.preventDefault();
          event.stopPropagation();
          void executeActionOrThrow("preview.displayMode", false).catch(() => {});
        }
      }}
    >
      {error && (
        <div className={styles.error} role="alert">
          <p>{error}</p>
          {details && (
            <details>
              <summary>{tx("Details")}</summary>
              <p>{details}</p>
            </details>
          )}
        </div>
      )}
      {session ? (
        <WindowPreview fit={fit} bezel={bezel} />
      ) : (
        <div className={styles.empty}>
          <Icon name="preview-only" size={28} />
          <p>{tx("Choose an app window or running simulator. Input stays off until you enable interaction.")}</p>
          {busy && <p role="status">{tx("Loading Device Preview…")}</p>}
        </div>
      )}
      <DisplayDock
        fit={fit}
        onFit={() => setFit((value) => !value)}
        bezel={bezel}
        onBezel={() => setBezel((value) => !value)}
      >
        {children}
      </DisplayDock>
    </section>
  );
}
