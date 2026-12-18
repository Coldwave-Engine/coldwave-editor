/** Settings › Engine, apart from the feature so the Settings window loads the page alone. */
import { registerSettingsPage } from "@/workbench/contributions";
import { lazyComponent } from "@/ui";

export const ENGINE_SETTINGS_PAGE = "engine";

export const CONNECTIONS_SETTINGS_PAGE = "connections";

/** Settings › Engine and Settings › Connections (also used by the Settings window). */
export function activateSettingsPages(): () => void {
  const connections = registerSettingsPage({
    id: CONNECTIONS_SETTINGS_PAGE,
    title: "Connections",
    order: 6,
    keywords: ["connections", "make", "mcp", "stub", "service", "generate", "tools"],
    component: lazyComponent(() => import("./ConnectionsPage").then((m) => m.ConnectionsPage)),
  });
  const engine = registerSettingsPage({
    id: ENGINE_SETTINGS_PAGE,
    title: "Engine",
    order: 5,
    keywords: [
      "frost",
      "coldwave",
      "game",
      "engine tool",
      "path",
      "games folder",
      "display",
      "picture rate",
      "frame rate",
      "fps",
      "mcp",
    ],
    component: lazyComponent(() => import("./EngineSettingsPage").then((m) => m.EngineSettingsPage)),
  });
  return () => {
    connections();
    engine();
  };
}
