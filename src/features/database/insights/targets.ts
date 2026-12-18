import { notifications } from "@/workbench/contributions";
import { tx } from "@/platform/i18n";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { databaseScopeKey } from "../scope";
import { restoredInsights } from "./restore";
import { insightController } from "./controller";
import type { InsightData } from "./model";
export function useInsightResult(
  data: InsightData | null,
  show: () => void,
  identity: string,
  resultIdentity: string | number,
): string | null {
  const project = useProject((s) => s.project),
    opening = useProject((s) => s.opening),
    remote = useRemote((s) => s.session);
  const analysisKey = JSON.stringify([
    databaseScopeKey(project, remote),
    project?.sessionId,
    identity,
    resultIdentity,
    data?.query,
  ]);
  const context = useMemo(
    () => ({ id: crypto.randomUUID(), data, project, opening, remote, identity, show, analysisKey }),
    [data, project, opening, remote, identity, show, analysisKey],
  );
  const id = context.data && context.project && !context.opening ? context.id : null;
  const ready = useSyncExternalStore(insightController.subscribe, () => {
    try {
      return id ? insightController.get(id).id : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!data || !id) return;
    const target = insightController.register(data, show, id, analysisKey);
    const key = JSON.stringify([data.query.sourceId, data.query.sql]);
    const saved = restoredInsights.get(key);
    if (saved) {
      restoredInsights.delete(key);
      if (JSON.stringify(saved.columns) === JSON.stringify(data.columns)) {
        try {
          insightController.update(target, 1, saved.config);
        } catch (error) {
          notifications().notify({
            level: "error",
            title: tx("Saved chart settings could not be restored"),
            body: String(error),
          });
        }
      } else
        notifications().notify({
          level: "warning",
          title: tx("Result columns changed"),
          body: tx("Choose new chart fields for this saved insight."),
        });
    }
    return () => insightController.remove(target);
    // Identity changes whenever the immutable result page or source changes.
  }, [data, id, show, analysisKey]);
  return ready;
}
