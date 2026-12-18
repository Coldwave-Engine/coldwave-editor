import type { EditorInput } from "@/workbench/contributions";
import { tx } from "@/platform/i18n";
import { isLive, usePlugins } from "../store";

export const PLUGIN_VIEW_EDITOR_KIND = "pluginView";
export type ViewTabState = null | boolean | number | string | ViewTabState[] | { [key: string]: ViewTabState };
export interface PluginViewTabData {
  pluginId: string;
  key: string;
  title: string;
  view: string;
  state: ViewTabState;
}

type ViewTabRegistry = Pick<ReturnType<typeof usePlugins.getState>, "plugins" | "ui">;

const invalid = () => new Error(tx("Invalid content editor configuration"));
const text = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= limit && !/[\p{Cc}]/u.test(value);

/** Only an enabled plugin's current packaged view declaration can become an editor. */
function packagedViewAvailable(pluginId: string, view: string, registry: ViewTabRegistry): boolean {
  const { plugins, ui } = registry;
  const plugin = plugins.find((item) => item.id === pluginId);
  return (
    !!plugin?.enabled &&
    isLive(plugin.status) &&
    ui.some((item) => {
      const decl = item.decl as { id?: unknown; web?: unknown } | null;
      return (
        item.pluginId === pluginId &&
        item.point === "views" &&
        decl?.id === view &&
        typeof decl.web === "string" &&
        decl.web.length > 0
      );
    })
  );
}

function jsonState(value: unknown): ViewTabState {
  let nodes = 0;
  const seen = new Set<object>();
  const check = (item: unknown, depth: number): void => {
    if (++nodes > 10000 || depth > 16) throw invalid();
    if (item === null || typeof item === "boolean") return;
    if (typeof item === "number" && Number.isFinite(item)) return;
    if (typeof item === "string" && item.length <= 64 * 1024) return;
    if (!item || typeof item !== "object" || seen.has(item) || Object.getOwnPropertySymbols(item).length)
      throw invalid();
    const prototype = Object.getPrototypeOf(item);
    if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null) throw invalid();
    seen.add(item);
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(item))) {
      if (!Object.hasOwn(descriptor, "value")) throw invalid();
      check(descriptor.value, depth + 1);
    }
    seen.delete(item);
  };
  check(value, 0);
  const encoded = JSON.stringify(value);
  if (encoded.length > 64 * 1024) throw invalid();
  return JSON.parse(encoded) as ViewTabState;
}

export function viewTabKey(pluginId: string, key: string): string {
  return `${PLUGIN_VIEW_EDITOR_KIND}:${JSON.stringify([pluginId, key])}`;
}

/** The source plugin identity comes from its host frame, never from message data. */
export function viewTabData(
  pluginId: string,
  value: unknown,
  length: number,
  registry: ViewTabRegistry = usePlugins.getState(),
): PluginViewTabData {
  if (!value || typeof value !== "object" || Array.isArray(value) || length > 80 * 1024) throw invalid();
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).some((key) => !["op", "key", "title", "view", "state"].includes(key)) ||
    input.op !== "open-view-tab" ||
    !text(input.key, 2048) ||
    !text(input.title, 256) ||
    typeof input.view !== "string" ||
    !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.view) ||
    !packagedViewAvailable(pluginId, input.view, registry)
  )
    throw invalid();
  return { pluginId, key: input.key, title: input.title, view: input.view, state: jsonState(input.state ?? null) };
}

export function viewTabInput(pluginId: string, value: unknown, length: number): EditorInput {
  const data = viewTabData(pluginId, value, length);
  return { kind: PLUGIN_VIEW_EDITOR_KIND, key: viewTabKey(pluginId, data.key), data };
}

export function checkedViewTabInput(
  input: EditorInput,
  registry: ViewTabRegistry = usePlugins.getState(),
): PluginViewTabData {
  const stored = input.data as Partial<PluginViewTabData> | undefined;
  if (!stored || typeof stored.pluginId !== "string" || input.kind !== PLUGIN_VIEW_EDITOR_KIND) throw invalid();
  const data = viewTabData(
    stored.pluginId,
    {
      op: "open-view-tab",
      key: stored.key,
      title: stored.title,
      view: stored.view,
      state: stored.state,
    },
    0,
    registry,
  );
  if (input.key !== viewTabKey(data.pluginId, data.key)) throw invalid();
  return data;
}
