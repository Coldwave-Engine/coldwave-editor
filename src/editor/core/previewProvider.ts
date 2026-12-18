import type { EditorSettings } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import type { DocBackend } from "./backend";

type Loader = () => Promise<typeof import("./cm/preview")>;

/** A cold preview stays bound to its invoking project and live owner. */
export function createPreviewProvider(
  settings: () => EditorSettings | undefined,
  backend: DocBackend,
  live: () => boolean,
  load: Loader = () => import("./cm/preview"),
) {
  return async (path: string, editable = false) => {
    if (useProject.getState().opening || !live()) return [];
    const project = useProject.getState().project;
    const remote = useRemote.getState().session;
    const capturedSettings = settings();
    const current = () =>
      live() &&
      !useProject.getState().opening &&
      useProject.getState().project === project &&
      useRemote.getState().session === remote;
    const { previewExtensions } = await load();
    if (!current()) return [];
    const extensions = await previewExtensions(path, capturedSettings, backend, editable);
    return current() ? extensions : [];
  };
}
