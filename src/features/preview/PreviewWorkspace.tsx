import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { AppWindows } from "./AppWindows";
import { AndroidTargets } from "./AndroidTargets";
import { SimulatorTargets } from "./SimulatorTargets";
import { usePreview } from "./store";
import { usePreviewAction } from "./usePreviewAction";
import styles from "./PreviewWorkspace.module.css";

function LocalDisplay() {
  const { open, busy, error } = usePreviewAction();
  return (
    <AppWindows>
      {error && <p role="alert">{error}</p>}
      <SimulatorTargets />
      <details>
        <summary>{tx("Device logs")}</summary>
        <AndroidTargets disabled={busy} open={open} />
      </details>
    </AppWindows>
  );
}
export function PreviewWorkspace() {
  const project = useProject((s) => s.project);
  const scopeGeneration = usePreview((s) => s.scopeGeneration);
  const opening = useProject((s) => s.opening);
  const remote = useRemote((s) => s.session);
  return (
    <section className={styles.workspace} aria-label={tx("Device Preview")}>
      {opening ? (
        <p className={styles.unavailable} role="status">
          {tx("Wait for the project to finish opening.")}
        </p>
      ) : project && !remote ? (
        <LocalDisplay key={scopeGeneration} />
      ) : (
        <p className={styles.unavailable}>{tx("Device Preview is available for local projects only.")}</p>
      )}
    </section>
  );
}
