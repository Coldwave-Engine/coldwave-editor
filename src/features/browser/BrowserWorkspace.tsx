import { useEffect, useState, type FormEvent } from "react";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { IconButton, Input } from "@/ui";
import { useToolWindowShown } from "@/workbench/contributions";
import { RecentPages } from "./RecentPages";
import { useBrowserSessions } from "./sessions";
import { useBrowserLaunch } from "./useBrowserLaunch";
import { BrowserTools } from "./BrowserTools";
import styles from "./BrowserStart.module.css";

export function BrowserWorkspace() {
  const { launch, busy, error } = useBrowserLaunch();
  const [url, setUrl] = useState("");
  const shown = useToolWindowShown();
  const project = useProject((state) => state.project);
  const remote = useRemote((state) => state.session);
  const persistentProfiles = useBrowserSessions((state) => state.persistentProfiles);
  useEffect(() => {
    if (shown && project && !remote) void executeAction("browser.loadSessions");
  }, [project, remote, shown]);
  const disabled = !project || !!remote;
  function open(event: FormEvent) {
    event.preventDefault();
    if (!disabled && url.trim()) void launch("browser.open", { url: url.trim() });
  }
  return (
    <section className={styles.workspace} aria-label={tx("Browser")}>
      <form className={styles.address} onSubmit={open} aria-busy={busy}>
        <Input
          aria-label="Local preview URL"
          placeholder="http://localhost:5173"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          disabled={disabled}
        />
        <IconButton icon="arrow-right" title="Open URL" type="submit" disabled={disabled || busy || !url.trim()} />
      </form>
      {error && (
        <p role="alert" className={styles.launchError}>
          {error}
        </p>
      )}
      <p className={styles.guidance}>
        {remote
          ? tx("Browser Preview is available for local projects only.")
          : project
            ? tx("Enter a localhost URL to open an isolated preview.")
            : tx("Open a local project to preview your app.")}
      </p>
      <BrowserTools disabled={disabled} />
      {!disabled && <RecentPages mode={persistentProfiles ? "workspace" : null} active={shown} />}
    </section>
  );
}
