import { editorService, type EditorInput } from "@/workbench/contributions";
import { useProject } from "@/platform/project";
import type { DbNamespace } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { sourceById } from "./store";
import { databaseScopeKey } from "./scope";

export const DATA_WORKSPACE_KIND = "database-workspace";
export interface DataWorkspaceRef {
  sourceId: string | null;
  root: string;
  scope?: string;
  namespace?: DbNamespace;
}
export function workspaceTitle(input: EditorInput): string {
  const { sourceId, namespace } = input.data as DataWorkspaceRef;
  const name = sourceId ? sourceById(sourceId)?.name || tx("Ledger") : tx("Ledger");
  return namespace ? `${name} / ${namespace.path.join(" / ")}` : name;
}
export function openWorkspace(
  sourceId: string | null = null,
  namespace?: DbNamespace,
  signal?: AbortSignal,
): Promise<void> {
  const root = useProject.getState().project?.root ?? "";
  const scope = databaseScopeKey();
  return editorService().openInput(
    {
      kind: DATA_WORKSPACE_KIND,
      key: JSON.stringify([DATA_WORKSPACE_KIND, scope, sourceId, ...(namespace ? [namespace.path] : [])]),
      data: { sourceId, root, scope, ...(namespace ? { namespace } : {}) },
    },
    { focus: true, signal },
  );
}
