import { registerActions } from "@/platform/actions";
import type { DisplayInput } from "@/platform/ipc";
import { canPreviewProject } from "./store";
import {
  discoverWindows,
  discoverSimulators,
  displayInput,
  resumeDisplayAgent,
  takeDisplayControl,
  displayMode,
  openDisplay,
  requestDisplayPermission,
  stopDisplay,
} from "./displayStore";
export function registerDisplayActions() {
  return registerActions([
    {
      id: "preview.resumeDisplayAgent",
      title: "Allow agent control of Device Preview",
      category: "View",
      hidden: true,
      enabled: canPreviewProject,
      run: resumeDisplayAgent,
    },
    {
      id: "preview.takeDisplayControl",
      title: "Take control of Device Preview",
      category: "View",
      hidden: true,
      enabled: canPreviewProject,
      run: takeDisplayControl,
    },
    {
      id: "preview.discoverSimulators",
      title: "Discover simulators",
      category: "View",
      when: "projectOpen",
      enabled: canPreviewProject,
      run: discoverSimulators,
    },
    {
      id: "preview.openSimulator",
      title: "Open simulator preview",
      category: "View",
      hidden: true,
      enabled: canPreviewProject,
      run: ({ arg }) => {
        if (typeof arg !== "string") throw new Error("Invalid simulator");
        return openDisplay(arg);
      },
    },
    {
      id: "preview.rotateSimulator",
      title: "Rotate simulator",
      category: "View",
      hidden: true,
      enabled: canPreviewProject,
      run: () => displayInput("rotate"),
    },
    {
      id: "preview.discoverWindows",
      title: "Discover app windows",
      category: "View",
      when: "projectOpen",
      enabled: canPreviewProject,
      run: discoverWindows,
    },
    {
      id: "preview.openWindow",
      title: "Open app-window preview",
      category: "View",
      hidden: true,
      enabled: canPreviewProject,
      run: ({ arg }) => {
        if (typeof arg !== "number" || !Number.isSafeInteger(arg)) throw new Error("Invalid window");
        return openDisplay(arg);
      },
    },
    {
      id: "preview.displayPermission",
      title: "Review Device Preview permission",
      category: "View",
      hidden: true,
      enabled: canPreviewProject,
      run: ({ arg }) => {
        if (arg !== "capture" && arg !== "input") throw new Error("Invalid permission");
        return requestDisplayPermission(arg);
      },
    },
    {
      id: "preview.displayMode",
      title: "Change Device Preview input mode",
      category: "View",
      hidden: true,
      enabled: canPreviewProject,
      run: ({ arg }) => displayMode(arg === true),
    },
    {
      id: "preview.displayInput",
      title: "Send input to Device Preview",
      category: "View",
      hidden: true,
      enabled: canPreviewProject,
      run: ({ arg }) => displayInput(arg as DisplayInput),
    },
    { id: "preview.stopDisplay", title: "Stop app-window preview", category: "View", hidden: true, run: stopDisplay },
  ]);
}
