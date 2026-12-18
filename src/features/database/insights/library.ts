import { tx } from "@/platform/i18n";
import { INSIGHT_LIMIT, MAX_INSIGHT_BYTES, parseSaved, type SavedInsight } from "./model";

let revision = 0;
const listeners = new Set<() => void>();
export const subscribeInsightLibrary = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const insightLibraryRevision = () => revision;
export class InsightLibrary {
  constructor(
    private storage: Pick<Storage, "getItem" | "setItem">,
    private key: string,
  ) {}
  list(): SavedInsight[] {
    const raw = this.storage.getItem(this.key);
    if (!raw) return [];
    if (raw.length > MAX_INSIGHT_BYTES) throw new Error(tx("Saved insights exceed the storage limit"));
    const values: unknown = JSON.parse(raw);
    if (!Array.isArray(values) || values.length > INSIGHT_LIMIT) throw new Error(tx("Invalid saved insight library"));
    return values.map(parseSaved).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  save(value: SavedInsight) {
    const saved = parseSaved(value);
    const list = this.list();
    const index = list.findIndex((i) => i.id === saved.id);
    if (index >= 0) list[index] = saved;
    else list.push(saved);
    this.write(list);
    return saved;
  }
  remove(id: string) {
    const list = this.list();
    if (!list.some((i) => i.id === id)) throw new Error(tx("Saved insight not found"));
    this.write(list.filter((i) => i.id !== id));
  }
  private write(list: SavedInsight[]) {
    const raw = JSON.stringify(list);
    if (list.length > INSIGHT_LIMIT || raw.length > MAX_INSIGHT_BYTES)
      throw new Error(tx("Saved insights exceed the storage limit"));
    this.storage.setItem(this.key, raw);
    revision++;
    for (const listener of listeners) listener();
  }
}
