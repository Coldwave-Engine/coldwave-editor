import { useRef, useState, type ReactNode } from "react";
import { executeActionOrThrow } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { isTauri } from "@/platform/ipc";
import { Button, Icon } from "@/ui";
import { Popup } from "@/ui/Popup";
import { useDisplay } from "./displayStore";
import { DisplayFiles } from "./DisplayFiles";
import styles from "./AppWindows.module.css";

export function DisplayTargets({ children }: { children?: ReactNode }) {
  const { permissions, windows, session, busy } = useDisplay();
  const [openedFor, setOpenedFor] = useState<{ id: string | undefined } | null>(null);
  const open = openedFor !== null && openedFor.id === session?.id;
  const anchor = useRef<HTMLButtonElement>(null);
  const run = (id: string, arg?: unknown) => void executeActionOrThrow(id, arg).catch(() => {});
  const label = session
    ? `${session.window.app} · ${session.window.title || tx("Untitled window")}`
    : tx("Choose target");
  return (
    <>
      <Button
        ref={anchor}
        size="small"
        variant="ghost"
        className={styles.target}
        aria-label={tx("Choose target")}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        onClick={() => setOpenedFor(open ? null : { id: session?.id })}
      >
        <span>{label}</span>
        <Icon name="chevron-down" size={12} />
      </Button>
      <Popup
        open={open}
        anchor={anchor}
        placement="top-start"
        trapFocus
        className={styles.picker}
        aria-label={tx("Device Preview targets & previews")}
        onClose={(reason) => {
          setOpenedFor(null);
          if (reason === "escape") run("preview.displayMode", false);
        }}
      >
        <header className={styles.pickerHeader}>
          <h3>{tx("App windows")}</h3>
          <Button
            size="small"
            variant="ghost"
            icon="refresh"
            disabled={!isTauri() || busy}
            onClick={() => run("preview.discoverWindows")}
          >
            {tx("Discover windows")}
          </Button>
        </header>
        {!permissions && (
          <p>{tx("Choose an app window or running simulator. Input stays off until you enable interaction.")}</p>
        )}
        {permissions && !permissions.supported && <p>{tx("App-window display requires macOS 14 or newer.")}</p>}
        {permissions?.supported && !permissions.capture && (
          <div>
            <p>{tx("Screen Recording permission is required to show app windows. No recording is saved.")}</p>
            <Button size="small" disabled={busy} onClick={() => run("preview.displayPermission", "capture")}>
              {tx("Allow Screen Recording")}
            </Button>
            <p>{tx("After changing system permissions, discover windows again.")}</p>
          </div>
        )}
        {busy && <p role="status">{tx("Loading Device Preview…")}</p>}
        {permissions?.capture && (
          <>
            {!busy && !windows.length && (
              <p role="status">{tx("No app windows found. Open another app window, then try again.")}</p>
            )}
            <ul className={styles.windows}>
              {windows.map((window) => (
                <li key={window.id}>
                  <button
                    type="button"
                    disabled={busy}
                    aria-current={session?.window.id === window.id ? "true" : undefined}
                    onClick={() => {
                      setOpenedFor(null);
                      run("preview.openWindow", window.id);
                    }}
                  >
                    <strong>{window.app}</strong>
                    <span>{window.title || tx("Untitled window")}</span>
                    <small>
                      {window.width} × {window.height}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {children}
        <DisplayFiles />
      </Popup>
    </>
  );
}
