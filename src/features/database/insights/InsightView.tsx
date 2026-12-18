import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Select, Icon, Popup } from "@/ui";
import { tx } from "@/platform/i18n";
import { saveInsightArtifact } from "./saveFile";
import { captureDatabaseScope } from "../scope";
import { InsightCanvas } from "./Canvas";
import { insightController } from "./controller";
import { runInsightOperation } from "./service";
import { drillRows, type DrillSelection, type InsightConfig } from "./model";
import type { InsightArtifact } from "./export";
import { useInsightUi } from "./uiState";
import styles from "./Insights.module.css";

export function InsightView({ targetId }: { targetId: string }) {
  const target = useSyncExternalStore(insightController.subscribe, () => {
    try {
      return insightController.get(targetId);
    } catch {
      return null;
    }
  });
  const svg = useRef<SVGSVGElement | null>(null);
  const actionsAnchor = useRef<HTMLButtonElement>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [format, setFormat] = useState<"csv" | "svg" | "png">("png");
  useEffect(() => {
    try {
      return insightController.renderer(targetId, () => svg.current);
    } catch {
      return;
    }
  }, [targetId]);
  if (!target) return <div className={styles.empty}>{tx("Insight result is no longer available")}</div>;
  const perform = async (method: string, params: Record<string, unknown>) => {
    setError("");
    try {
      return await runInsightOperation(method, { targetId, revision: target.revision, ...params });
    } catch (e) {
      setError(String(e));
      return null;
    }
  };
  const configure = (config: Partial<InsightConfig>) => void perform("configure", { config });
  const drill = (selection: DrillSelection | null) => void perform("drill", { selection });
  const indices = drillRows(target.data, target.selection);
  const exportFile = async () => {
    setBusy(true);
    const scope = captureDatabaseScope();
    try {
      const artifact = (await perform("export", { format })) as InsightArtifact | null;
      if (!artifact || !scope.current()) return;
      await saveInsightArtifact(artifact, format, scope.current);
    } catch (e) {
      setError(String(e));
    } finally {
      scope.dispose();
      setBusy(false);
    }
  };
  return (
    <div className={styles.workspace}>
      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}
      <div className={target.selection ? styles.withDrill : styles.canvas}>
        <InsightCanvas
          columns={target.data.columns}
          rows={target.data.rows}
          coverage={target.data.coverage}
          identity={target.id}
          config={target.config}
          title={target.config.title || undefined}
          onConfig={configure}
          onDrill={drill}
          svgRef={svg}
          actions={
            <>
              <Button
                ref={actionsAnchor}
                variant="ghost"
                icon="more"
                aria-label={tx("Insight actions")}
                title={tx("Insight actions")}
                aria-haspopup="dialog"
                aria-expanded={actionsOpen}
                onClick={() => setActionsOpen(!actionsOpen)}
              />
              <Popup
                open={actionsOpen}
                onClose={() => setActionsOpen(false)}
                anchor={actionsAnchor}
                placement="bottom-end"
                aria-label={tx("Insight actions")}
                trapFocus
                closeOnDeactivate={false}
                className={styles.actionsPanel}
              >
                <Button
                  icon="save"
                  disabled={!target.data.query.sql.trim()}
                  title={!target.data.query.sql.trim() ? tx("This result has no saved query definition") : undefined}
                  onClick={() => {
                    setActionsOpen(false);
                    useInsightUi.setState({ saveTarget: targetId });
                  }}
                >
                  {tx("Save insight")}
                </Button>
                <button
                  className={styles.libraryButton}
                  onClick={() => {
                    setActionsOpen(false);
                    useInsightUi.setState({ libraryOpen: true });
                  }}
                >
                  <Icon name="history" size={16} />
                  {tx("Saved insights")}
                </button>
                <div className={styles.exportControls}>
                  <Select
                    aria-label="Export format"
                    variant="ghost"
                    value={format}
                    onChange={setFormat}
                    options={[
                      { value: "png", label: "PNG image" },
                      { value: "svg", label: "SVG image" },
                      { value: "csv", label: "CSV data" },
                    ]}
                  />
                  <Button icon="export" disabled={busy} onClick={() => void exportFile()}>
                    {tx("Export")}
                  </Button>
                </div>
              </Popup>
            </>
          }
        />
        {target.selection && (
          <aside className={styles.drill} aria-label={tx("Drill-down records")}>
            <header>
              <div>
                <span className={styles.secondary}>{tx("Loaded records")}</span>
                <h3>{target.selection.value ?? tx("SQL NULL")}</h3>
              </div>
              <Button variant="ghost" aria-label={tx("Close drill-down")} onClick={() => drill(null)}>
                ×
              </Button>
            </header>
            <p className={styles.secondary}>
              {indices.length} {tx("matching rows")} · {tx("Current page")} {target.data.coverage.pageIndex + 1}
            </p>
            <div className={styles.drillTable} tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    {target.data.columns.map((c, i) => (
                      <th key={i}>{c.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {indices.map((index) => (
                    <tr key={index}>
                      {target.data.rows[index]!.map((cell, i) => (
                        <td key={i}>{cell === null ? <em>{tx("SQL NULL")}</em> : cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={styles.secondary}>
              {tx("These records come from the loaded result. No additional query was run.")}
            </p>
          </aside>
        )}
      </div>
    </div>
  );
}
