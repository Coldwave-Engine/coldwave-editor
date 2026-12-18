import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { restoreInsight } from "./restore";
import { captureDatabaseScope, databaseScopeKey } from "../scope";
import { insightController } from "./controller";
import { InsightLibrary } from "./library";
import { insightArtifact } from "./export";
import { parseSaved, type DrillSelection, type InsightConfig, type SavedInsight } from "./model";
export const insightLibrary = () =>
  new InsightLibrary(localStorage, "openidea.database.insights.v1:" + databaseScopeKey());
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(tx("Invalid insight request"));
  return value as Record<string, unknown>;
};
const str = (p: Record<string, unknown>, key: string) => {
  if (typeof p[key] !== "string" || !p[key]) throw new Error(tx("Invalid insight request"));
  return p[key] as string;
};
function target(p: Record<string, unknown>) {
  if (!Number.isInteger(p.revision)) throw new Error(tx("Inspect the insight before changing it"));
  return insightController.get(str(p, "targetId"), p.revision as number);
}
export async function runInsightOperation(method: string, raw: unknown = {}, signal?: AbortSignal): Promise<unknown> {
  const scope = captureDatabaseScope();
  const check = () => {
    if (!scope.current() || signal?.aborted) throw new Error(tx("Insight project changed"));
  };
  try {
    check();
    if (!useProject.getState().project?.trusted) throw new Error(tx("Trust this project to use insight tools"));
    const p = object(raw);
    if (method === "capabilities")
      return {
        version: 1,
        chartTypes: ["bar", "line", "table"],
        aggregates: ["none", "sum", "avg", "count", "min", "max"],
        exports: ["csv", "svg", "png"],
        drillScope: "loaded-result-rows",
        executesQueries: false,
      };
    if (method === "results") return insightController.list();
    if (method === "list") return insightLibrary().list();
    if (method === "inspect")
      return insightController.inspect(
        str(p, "targetId"),
        undefined,
        (p.offset as number | undefined) ?? 0,
        (p.limit as number | undefined) ?? 100,
      );
    if (method === "configure") {
      const t = target(p);
      const next = insightController.update(t.id, t.revision, object(p.config) as Partial<InsightConfig>);
      next.show();
      return insightController.inspect(t.id);
    }
    if (method === "drill") {
      const t = target(p);
      insightController.drill(
        t.id,
        t.revision,
        p.selection === null ? null : (object(p.selection) as unknown as DrillSelection),
      );
      t.show();
      return insightController.inspect(t.id);
    }
    if (method === "save") {
      const t = target(p);
      if (!t.data.query.sql.trim()) throw new Error(tx("This result has no saved query definition"));
      const name = str(p, "name").trim();
      if (!name || name.length > 160) throw new Error(tx("Name the insight using at most 160 characters"));
      const saved: SavedInsight = {
        version: 1,
        id: crypto.randomUUID(),
        name,
        updatedAt: new Date().toISOString(),
        query: structuredClone(t.data.query),
        columns: structuredClone(t.data.columns),
        config: { ...t.config, title: name },
      };
      return insightLibrary().save(saved);
    }
    if (method === "delete") {
      insightLibrary().remove(str(p, "id"));
      return { deleted: true };
    }
    if (method === "restore") {
      const saved = insightLibrary()
        .list()
        .find((i) => i.id === str(p, "id"));
      if (!saved) throw new Error(tx("Saved insight not found"));
      return restoreInsight(parseSaved(saved), signal);
    }
    if (method === "export") {
      const t = target(p);
      const format = str(p, "format");
      if (!["csv", "svg", "png"].includes(format)) throw new Error(tx("Unsupported insight export format"));
      t.show();
      if (format !== "csv") {
        const ready = () =>
          insightController.get(t.id, t.revision).render?.()?.getAttribute("data-insight-config") ===
          JSON.stringify(t.config);
        for (let attempt = 0; attempt < 30 && !ready(); attempt++) {
          // oxlint-disable-next-line no-await-in-loop -- a poll: waits between checks until the condition holds or time runs out
          await new Promise((r) => setTimeout(r, 30));
          check();
        }
        if (!ready()) throw new Error(tx("Chart is not ready to export"));
      }
      const artifact = await insightArtifact(insightController.get(t.id, t.revision), format as "csv" | "svg" | "png");
      check();
      insightController.get(t.id, t.revision);
      if (artifact.base64.length > 900000) throw new Error(tx("Export exceeds the agent artifact limit"));
      return artifact;
    }
    throw new Error(tx("Unknown insight operation"));
  } finally {
    scope.dispose();
  }
}
