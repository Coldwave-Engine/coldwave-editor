import { create } from "zustand";
import { tx } from "@/platform/i18n";
import { call, commands, isTauri, type AndroidDevice } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { maybeEditorService } from "@/workbench/contributions";
import { previewFiles, type PreviewFile } from "./files";

interface PreviewState {
  scopeGeneration: number;
  files: PreviewFile[];
  devices: AndroidDevice[];
  deviceStatus: "idle" | "loading" | "ready" | "error";
  deviceError: string | null;
}
const empty = (): PreviewState => ({
  scopeGeneration,
  files: [],
  devices: [],
  deviceStatus: "idle",
  deviceError: null,
});
let scopeGeneration = 0;
export const usePreview = create<PreviewState>(empty);
let requestGeneration = 0;

export function canPreviewProject() {
  const { project, opening } = useProject.getState();
  return !!project && !opening && !useRemote.getState().session;
}
export function requireLocalProject() {
  const { project, opening } = useProject.getState();
  if (opening) throw new Error(tx("Wait for the project to finish opening."));
  if (!project || useRemote.getState().session)
    throw new Error(tx("Device Preview is available for local projects only."));
  return project;
}
export function capturePreviewScope() {
  return { project: requireLocalProject(), generation: scopeGeneration };
}
export function previewScopeCurrent(scope: ReturnType<typeof capturePreviewScope>) {
  return scope.generation === scopeGeneration && scope.project === useProject.getState().project && canPreviewProject();
}
export function resetPreview() {
  scopeGeneration++;
  requestGeneration++;
  usePreview.setState(empty());
}
export function refreshPreviewFiles() {
  if (!canPreviewProject()) {
    usePreview.setState({ files: [] });
    return;
  }
  usePreview.setState({ files: previewFiles(maybeEditorService()?.openTabs?.() ?? []) });
}
export async function discoverAndroid() {
  const scope = capturePreviewScope();
  if (!isTauri()) throw new Error(tx("Device discovery requires the desktop app."));
  if (usePreview.getState().deviceStatus === "loading") return;
  const request = ++requestGeneration;
  const current = () => request === requestGeneration && previewScopeCurrent(scope);
  usePreview.setState({ deviceStatus: "loading", deviceError: null, devices: [] });
  try {
    const devices = await call(commands.androidDevices());
    if (current()) usePreview.setState({ devices, deviceStatus: "ready" });
  } catch {
    if (current())
      usePreview.setState({
        deviceStatus: "error",
        deviceError: tx("Could not list Android devices. Check Android SDK platform-tools and try again."),
      });
  }
}
