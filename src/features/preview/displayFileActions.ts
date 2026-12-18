import { registerActions } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { editorService, useContributions } from "@/workbench/contributions";
import { displayFileRows } from "./displayFileRoutes";
import { canPreviewProject, capturePreviewScope, previewScopeCurrent, usePreview } from "./store";

export function currentDisplayFiles() {
  if (!canPreviewProject()) return [];
  return displayFileRows(editorService().openTabs?.() ?? [], new Set(useContributions.getState().editorKinds.keys()));
}
export async function openDisplayViewer(key: unknown) {
  const scope = capturePreviewScope();
  if (typeof key !== "string") throw new Error(tx("This preview is no longer available."));
  const editor = editorService();
  const tabs = editor.openTabs?.() ?? [];
  const row = displayFileRows(tabs, new Set(useContributions.getState().editorKinds.keys())).find(
    (item) => item.key === key,
  );
  const tab = tabs.find((item) => item.input.key === key);
  if (!tab || row?.status !== "ready") throw new Error(tx("This preview is no longer available."));
  const controller = new AbortController();
  const check = () => {
    if (!previewScopeCurrent(scope)) controller.abort();
  };
  const off = [useProject.subscribe(check), useRemote.subscribe(check), usePreview.subscribe(check)];
  try {
    check();
    if (controller.signal.aborted) return;
    // Reuse an existing provider-owned input, preserving its data and admission lifecycle.
    await editor.openInput(tab.input, { focus: true, signal: controller.signal });
  } finally {
    off.forEach((dispose) => dispose());
  }
}
export function registerDisplayFileActions() {
  return registerActions([
    {
      id: "preview.openViewer",
      title: "Open Device Preview",
      category: "View",
      hidden: true,
      when: "projectOpen",
      enabled: canPreviewProject,
      run: ({ arg }) => openDisplayViewer(arg),
    },
  ]);
}
