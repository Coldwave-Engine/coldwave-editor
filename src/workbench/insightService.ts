import { tx } from "@/platform/i18n";
export type InsightService = (method: string, params: unknown, signal?: AbortSignal) => Promise<unknown>;
let service: InsightService | null = null;
export function registerInsightService(next: InsightService) {
  service = next;
  return () => {
    if (service === next) service = null;
  };
}
export function insightService(): InsightService {
  if (!service) throw new Error(tx("Insight tools are not ready"));
  return service;
}
