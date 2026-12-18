import { tx } from "@/platform/i18n";
import { registerActions } from "@/platform/actions";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { lazyComponent } from "@/ui";
import { editorService, toolWindowService } from "@/workbench/contributions";
import { registerNativePluginView } from "@/workbench/nativePluginViews";
import { registerDisplayActions } from "./displayActions";
import { resetDisplay } from "./displayStore";
import { startDisplayAgentLifecycle } from "./displayAgentLifecycle";
import { registerDisplayFileActions } from "./displayFileActions";
import { localFilePath } from "./files";
import { canPreviewProject, discoverAndroid, refreshPreviewFiles, requireLocalProject, resetPreview } from "./store";

export function activate(): () => void {
  resetDisplay();
  resetPreview();
  const disposers = [
    registerNativePluginView(
      "preview.workspace",
      lazyComponent(() => import("./PreviewWorkspace").then((m) => m.PreviewWorkspace)),
    ),
    registerDisplayActions(),
    registerDisplayFileActions(),
    startDisplayAgentLifecycle(),
    registerActions([
      {
        id: "preview.openFile",
        title: "Open file preview",
        category: "View",
        hidden: true,
        when: "projectOpen",
        enabled: canPreviewProject,
        run: async ({ arg }) => {
          requireLocalProject();
          if (typeof arg !== "string" || !localFilePath(arg)) throw new Error(tx("Invalid preview file path."));
          await editorService().openFile(arg, { focus: true });
        },
      },
      {
        id: "preview.refreshFiles",
        title: "Refresh preview files",
        category: "View",
        hidden: true,
        when: "projectOpen",
        enabled: canPreviewProject,
        run: refreshPreviewFiles,
      },
      {
        id: "preview.discoverAndroid",
        title: "Discover Android devices",
        category: "View",
        when: "projectOpen",
        enabled: canPreviewProject,
        run: discoverAndroid,
      },
      {
        id: "preview.openLogcat",
        title: "Open Logcat",
        category: "View",
        when: "projectOpen",
        enabled: canPreviewProject,
        run: () => {
          requireLocalProject();
          toolWindowService().show("logcat", true);
        },
      },
    ]),
    useProject.subscribe((state, previous) => {
      if (state.project !== previous.project || (state.opening && !previous.opening)) {
        resetDisplay();
        resetPreview();
      }
    }),
    useRemote.subscribe((state, previous) => {
      if (state.session !== previous.session) {
        resetDisplay();
        resetPreview();
      }
    }),
  ];
  return () => {
    disposers.reverse().forEach((dispose) => dispose());
    resetDisplay();
    resetPreview();
  };
}
