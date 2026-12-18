import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { Button, Select } from "@/ui";
import { runOutput, runSessions, type RunSessionHandle } from "@/workbench/contributions";
import { useBrowsers } from "./store";
import styles from "./Browser.module.css";

const RUN_STATUS: Record<RunSessionHandle["status"], string> = {
  starting: "Starting…",
  running: "Running",
  stopping: "Stopping…",
  finished: "Finished",
  failed: "Failed",
};

function RunLog({ runId }: { runId: RunSessionHandle["runId"] }) {
  const [text, setText] = useState("");
  const [session, setSession] = useState(() => runSessions()?.get(runId));
  useEffect(
    () => runOutput()?.subscribe(runId, (_kind, chunk) => setText((previous) => (previous + chunk).slice(-16_000))),
    [runId],
  );
  useEffect(() => runSessions()?.subscribe(runId, setSession), [runId]);
  return (
    <details className={styles.runLog}>
      <summary>
        {session?.name ?? tx("Run output")} · {session ? tx(RUN_STATUS[session.status]) : tx("Stopped")}
      </summary>
      <pre>{text || tx("No output yet.")}</pre>
    </details>
  );
}

export function RunControls({ browserKey }: { browserKey: string }) {
  const entry = useBrowsers((s) => s.entries[browserKey]);
  const [configs, setConfigs] = useState<readonly { id: string; name: string; local: boolean }[]>([]);
  const [configId, setConfigId] = useState("");
  useEffect(() => {
    let live = true;
    void runSessions()
      ?.configurations()
      .then((items) => {
        if (live) setConfigs(items.filter((item) => item.local));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const preview = entry?.target?.preview;
  const owned = preview?.ownership === "ownedRun";
  const runId = preview?.runId ?? null;
  return (
    <div className={styles.runControls}>
      <div className={styles.runRow}>
        <Select
          aria-label="Preview run configuration"
          placeholder="Choose a run configuration"
          value={configId}
          options={configs.map((config) => ({ value: config.id, label: config.name, verbatim: true }))}
          onChange={setConfigId}
        />
        <Button
          size="small"
          icon="run"
          disabled={!configId || !entry?.target || entry.busy || (owned && preview?.state !== "stopped")}
          onClick={() => void executeAction("browser.run", { key: browserKey, configId })}
        >
          {tx("Run and preview")}
        </Button>
        {owned && runId !== null && (
          <Button
            size="small"
            icon="stop"
            disabled={entry?.busy || preview?.state === "stopped"}
            onClick={() => void executeAction("browser.stopRun", { key: browserKey })}
          >
            {tx("Stop owned run")}
          </Button>
        )}
      </div>
      <span className={styles.muted}>
        {!entry?.target
          ? tx("Enter the preview URL before running.")
          : owned
            ? tx("This preview owns its run.")
            : tx("Attached servers are managed outside this preview.")}
      </span>
      {runId !== null && <RunLog key={runId} runId={runId} />}
    </div>
  );
}
