import { useEffect, useState } from "react";
import { tx } from "@/platform/i18n";
import { Button } from "@/ui";
import { editorService, useContributions } from "@/workbench/contributions";
import { currentDisplayFiles } from "./displayFileActions";
import type { DisplayFileStatus } from "./displayFileRoutes";
import { usePreviewAction } from "./usePreviewAction";
import styles from "./DisplayFiles.module.css";

function statusLabel(status: DisplayFileStatus) {
  switch (status) {
    case "ready":
      return tx("Open preview");
    case "browser":
      return tx("Open web content in Browser");
    case "pdf-unavailable":
      return tx("PDF preview is not available in this build.");
    case "video-unavailable":
      return tx("Video preview is not available in this build.");
    default:
      return tx("No preview viewer is available for this file.");
  }
}
export function DisplayFiles() {
  const [rows, setRows] = useState(currentDisplayFiles);
  const { open, busy, error } = usePreviewAction();
  const refresh = () => setRows(currentDisplayFiles());
  useEffect(() => {
    const off = editorService().onActiveInputChange?.(refresh);
    const kinds = useContributions.subscribe(refresh);
    return () => {
      off?.();
      kinds();
    };
  }, []);
  return (
    <section className={styles.section} aria-label={tx("Files & generated previews")}>
      <header>
        <h3>{tx("Files & generated previews")}</h3>
        <Button size="small" variant="ghost" onClick={() => void open("preview.refreshFiles").then(refresh)}>
          {tx("Refresh")}
        </Button>
      </header>
      <p>{tx("Open images, diagrams and generated files with their existing viewers.")}</p>
      {error && <p role="alert">{error}</p>}
      {!rows.length && <p role="status">{tx("Open a previewable file in the editor to show it here.")}</p>}
      <ul>
        {rows.map((row) => (
          <li key={row.key}>
            <span className={styles.title} title={row.path}>
              {row.title}
            </span>
            {row.status === "ready" ? (
              <Button size="small" disabled={busy} onClick={() => void open("preview.openViewer", row.key)}>
                {tx("Open preview")}
              </Button>
            ) : row.status === "browser" ? (
              <Button size="small" disabled={busy} onClick={() => void open("browser.previewFile", row.path)}>
                {tx("Open in Browser")}
              </Button>
            ) : (
              <small>{statusLabel(row.status)}</small>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
