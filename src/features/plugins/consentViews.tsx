import type { PluginInfo } from "@/bindings";
import { Button, EmptyState, T } from "@/ui";
import { registerToolWindow } from "@/workbench/contributions";
import { pluginIconName } from "./pluginIcon";
import { grantPlugin, usePlugins } from "./store";
import { pluginToolWindowId } from "./views/viewStore";

function ConsentView({ pluginId }: { pluginId: string }) {
  const plugin = usePlugins((s) => s.plugins.find((p) => p.id === pluginId));
  const busy = usePlugins((s) => !!s.busy[pluginId]);
  if (!plugin?.enabled || plugin.status !== "needsConsent") return null;
  return (
    <EmptyState
      title="Needs permission"
      actions={
        <Button size="small" variant="primary" disabled={busy} onClick={() => void grantPlugin(pluginId)}>
          <T>Review Permissions…</T>
        </Button>
      }
    />
  );
}

/** Pending packages have no live declarations; expose only a host-owned review entry. */
export function createConsentViewProjection() {
  const entries = new Map<string, { signature: string; dispose: () => void }>();
  return {
    sync(plugins: readonly PluginInfo[], projectLive: () => void) {
      const wanted = new Set<string>();
      for (const plugin of plugins) {
        if (!plugin.enabled || plugin.status !== "needsConsent") continue;
        const view = plugin.activation
          .map((event) => /^on-view:([a-z0-9][a-z0-9._-]{0,63})$/.exec(event)?.[1])
          .find((id) => id !== undefined);
        if (!view) continue;
        const id = pluginToolWindowId(plugin.id, view);
        wanted.add(id);
        const icon = pluginIconName(plugin.id, plugin.icon);
        const signature = JSON.stringify([plugin.id, plugin.name, icon]);
        if (entries.get(id)?.signature === signature) continue;
        const dispose = registerToolWindow({
          id,
          title: plugin.name,
          verbatim: true,
          icon,
          headerIcon: icon,
          anchor: "left",
          order: 900,
          stripe: "shown",
          component: () => <ConsentView pluginId={plugin.id} />,
        });
        entries.get(id)?.dispose();
        entries.set(id, { signature, dispose });
      }
      // Replace before withdrawal in either direction, preserving the same sidebar slot.
      projectLive();
      for (const [id, entry] of entries) {
        if (!wanted.has(id)) {
          entry.dispose();
          entries.delete(id);
        }
      }
    },
    dispose() {
      for (const entry of entries.values()) entry.dispose();
      entries.clear();
    },
  };
}
