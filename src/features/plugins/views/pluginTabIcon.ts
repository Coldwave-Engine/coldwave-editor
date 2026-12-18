import { hasIcon } from "@/ui";
import type { EditorInput } from "@/workbench/contributions";
import { pluginIconName } from "../pluginIcon";
import { usePlugins } from "../store";
import { matchesPattern } from "./customEditor";

/** Explicit file/view icons win; otherwise identify the plugin that owns the tab. */
export function pluginTabIcon(input: EditorInput, fallback: string, fileName?: string): string {
  const data = input.data as { pluginId?: string; view?: string } | undefined;
  const state = usePlugins.getState();
  for (const item of state.ui) {
    if (item.pluginId !== data?.pluginId) continue;
    const decl = item.decl as { id: string; patterns?: string[]; icon?: string };
    if (fileName && item.point === "fileIcons" && decl.patterns?.some((pattern) => matchesPattern(pattern, fileName))) {
      const icon = `ext:fileIcon/${item.pluginId}/${decl.id}`;
      if (hasIcon(icon)) return icon;
    }
    if (item.point === "views" && decl.id === data?.view && decl.icon) {
      const icon = decl.icon.endsWith(".svg") ? `ext:${item.pluginId}/view-${decl.id}` : decl.icon;
      if (hasIcon(icon)) return icon;
    }
  }
  const plugin = state.plugins.find((item) => item.id === data?.pluginId);
  return plugin?.icon ? pluginIconName(plugin.id, plugin.icon) : fallback;
}
