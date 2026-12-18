import { tx } from "@/platform/i18n";
import {
  defaultConfig,
  drillRows,
  validateConfig,
  type DrillSelection,
  type InsightConfig,
  type InsightData,
} from "./model";
export interface InsightTarget {
  id: string;
  analysisKey?: string;
  revision: number;
  data: InsightData;
  config: InsightConfig;
  selection: DrillSelection | null;
  show: () => void;
  render?: () => SVGSVGElement | null;
}
export class InsightController {
  private targets = new Map<string, InsightTarget>();
  private configurations = new Map<string, { columns: string; config: InsightConfig }>();
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private emit() {
    for (const fn of this.listeners) fn();
  }
  register(data: InsightData, show: () => void, id = crypto.randomUUID(), analysisKey?: string): string {
    if (this.targets.has(id)) throw new Error(tx("Insight target already exists"));
    let config = defaultConfig(data);
    const cached = analysisKey ? this.configurations.get(analysisKey) : null;
    if (cached?.columns === JSON.stringify(data.columns)) {
      try {
        config = validateConfig(cached.config, data);
      } catch {
        /* Changed field types require a fresh mapping. */
      }
    }
    this.targets.set(id, { id, analysisKey, revision: 1, data, config, selection: null, show });
    this.emit();
    return id;
  }
  remove(id: string) {
    const target = this.targets.get(id);
    if (target?.analysisKey) {
      this.configurations.delete(target.analysisKey);
      this.configurations.set(target.analysisKey, {
        columns: JSON.stringify(target.data.columns),
        config: target.config,
      });
      if (this.configurations.size > 100) this.configurations.delete(this.configurations.keys().next().value!);
    }
    this.targets.delete(id);
    this.emit();
  }
  clear() {
    this.configurations.clear();
    this.targets.clear();
    this.emit();
  }
  list() {
    return [...this.targets.values()].map((t) => ({
      id: t.id,
      revision: t.revision,
      title: t.config.title || t.data.query.sourceId,
      columns: t.data.columns,
      coverage: t.data.coverage,
      config: t.config,
    }));
  }
  get(id: string, revision?: number): InsightTarget {
    const t = this.targets.get(id);
    if (!t) throw new Error(tx("Insight result is no longer available"));
    if (revision !== undefined && revision !== t.revision) throw new Error(tx("Insight changed; inspect it again"));
    return t;
  }
  update(id: string, revision: number, patch: Partial<InsightConfig>) {
    const t = this.get(id, revision);
    const config = validateConfig({ ...t.config, ...patch }, t.data);
    const next = { ...t, revision: t.revision + 1, config, selection: null };
    this.targets.set(id, next);
    this.emit();
    return next;
  }
  drill(id: string, revision: number, selection: DrillSelection | null) {
    const t = this.get(id, revision);
    drillRows(t.data, selection);
    const next = { ...t, revision: t.revision + 1, selection };
    this.targets.set(id, next);
    this.emit();
    return next;
  }
  renderer(id: string, render: () => SVGSVGElement | null) {
    const t = this.get(id);
    this.targets.set(id, { ...t, render });
    return () => {
      const current = this.targets.get(id);
      if (current?.render === render) this.targets.set(id, { ...current, render: undefined });
    };
  }
  inspect(id: string, revision?: number, offset = 0, limit = 100) {
    const t = this.get(id, revision);
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 500)
      throw new Error(tx("Invalid insight page"));
    const indices = drillRows(t.data, t.selection);
    return {
      id,
      revision: t.revision,
      config: t.config,
      columns: t.data.columns,
      coverage: t.data.coverage,
      selection: t.selection,
      matchedRows: indices.length,
      rows: indices.slice(offset, offset + limit).map((index) => ({ index, cells: t.data.rows[index] })),
      hasMore: offset + limit < indices.length,
    };
  }
}
export const insightController = new InsightController();
