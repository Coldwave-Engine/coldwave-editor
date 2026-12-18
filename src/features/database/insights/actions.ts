import { lazyWhen } from "@/ui";
import { registerOverlay } from "@/workbench/contributions";
import { useInsightUi } from "./uiState";
import { restoredInsights } from "./restore";
import { registerActions } from "@/platform/actions";
import { registerInsightService } from "@/workbench/insightService";
import { watchDatabaseScope } from "../scope";
import { insightController } from "./controller";
import { runInsightOperation } from "./service";

const InsightLibraryOverlay = lazyWhen(
  () => useInsightUi((s) => s.libraryOpen || s.saveTarget !== null),
  () => import("./LibraryOverlay").then((m) => m.InsightLibraryOverlay),
);
export function registerInsightActions() {
  const titles = {
    capabilities: "Insight Capabilities",
    results: "List Result Insights",
    inspect: "Inspect Insight",
    configure: "Configure Insight",
    drill: "Drill into Insight",
    save: "Save Insight",
    list: "Saved Insights",
    restore: "Restore Insight",
    delete: "Delete Insight",
    export: "Export Insight",
  };
  const offLibraryAction = registerActions([
    {
      id: "db.insights.library",
      title: "Open Saved Insights",
      category: "Tools",
      when: "projectOpen",
      run: () => useInsightUi.setState({ libraryOpen: true }),
    },
  ]);
  const offOverlay = registerOverlay({ id: "database.insights.library", component: InsightLibraryOverlay });
  const offActions = registerActions(
    Object.entries(titles).map(([method, title]) => ({
      id: "db.insights." + method,
      title,
      category: "Tools",
      when: "projectOpen",
      run: async ({ arg }) => {
        await runInsightOperation(method, arg ?? {});
      },
    })),
  );
  const offService = registerInsightService(runInsightOperation);
  const offScope = watchDatabaseScope(() => {
    insightController.clear();
    restoredInsights.clear();
    useInsightUi.setState({ libraryOpen: false, saveTarget: null });
  });
  return () => {
    offOverlay();
    offLibraryAction();
    offScope();
    offService();
    offActions();
    insightController.clear();
  };
}
