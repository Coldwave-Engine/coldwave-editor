import React, { useId } from "react";
import { DefaultSidebar } from "@excalidraw/excalidraw";
import styles from "./LibraryImport.module.css";

export function LibraryImport({ tx, busy = false, disabled = false, onImport }) {
  const hintId = useId();
  return (
    <DefaultSidebar.TabTriggers>
      <button
        type="button"
        className={styles.importButton}
        aria-label={tx.libraryImport}
        aria-describedby={hintId}
        aria-busy={busy}
        title={tx.libraryImportHint}
        disabled={busy || disabled}
        onClick={onImport}
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M8 2v8 m-3-3 3 3 3-3 M3 10v4h10v-4" />
        </svg>
      </button>
      <span className={styles.srOnly} id={hintId}>
        {tx.libraryImportHint}
      </span>
    </DefaultSidebar.TabTriggers>
  );
}

export function LibraryImportNotice({
  tx,
  error = null,
  pending = false,
  busy = false,
  retryLabel,
  onRetry,
  onReload,
}) {
  return (
    <div
      className={`${styles.notice} ${error ? styles.error : ""}`}
      onPointerDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
    >
      <p role={error ? "alert" : pending ? "status" : undefined}>
        {error ?? (pending ? tx.librarySaving : tx.libraryLocalOnly)}
      </p>
      {error && (onRetry || onReload) && (
        <div className={styles.actions}>
          {onRetry && (
            <button type="button" disabled={busy} onClick={onRetry}>
              {retryLabel}
            </button>
          )}
          {onReload && (
            <button type="button" disabled={busy} onClick={onReload}>
              {tx.libraryReload}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
