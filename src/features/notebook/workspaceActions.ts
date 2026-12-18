import { create } from "zustand";
import { executeActionOrThrow, registerActions } from "@/platform/actions";
import { open } from "@/platform/dialog";
import type { FileTemplate } from "@/platform/fileTemplates";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { editorService, notifications } from "@/workbench/contributions";

export const useNotebookWorkspace = create<{ revision: number }>(() => ({ revision: 0 }));
export function refreshNotebookWorkspace() {
  useNotebookWorkspace.setState((state) => ({ revision: state.revision + 1 }));
}

export function captureNotebookWorkspace() {
  const project = useProject.getState().project;
  const remote = useRemote.getState().session;
  let valid = !!project && !useProject.getState().opening;
  const offProject = useProject.subscribe((state, previous) => {
    if (state.project !== previous.project || (state.opening && !previous.opening)) valid = false;
  });
  const offRemote = useRemote.subscribe((state, previous) => {
    if (state.session !== previous.session) valid = false;
  });
  return {
    current: () =>
      valid &&
      !useProject.getState().opening &&
      useProject.getState().project === project &&
      useRemote.getState().session === remote,
    dispose: () => {
      valid = false;
      offProject();
      offRemote();
    },
  };
}

export function notebookTemplate(): FileTemplate {
  return {
    id: "ipython-notebook",
    name: tx("IPython Notebook"),
    icon: "file",
    extension: "ipynb",
    nameStyle: "asis",
    kinds: [
      {
        id: "notebook",
        label: tx("IPython Notebook"),
        body:
          JSON.stringify(
            {
              cells: [
                { cell_type: "code", execution_count: null, id: "cell-1", metadata: {}, outputs: [], source: [] },
              ],
              metadata: {
                kernelspec: { display_name: "Python 3", language: "python", name: "python3" },
                language_info: { name: "python" },
              },
              nbformat: 4,
              nbformat_minor: 5,
            },
            null,
            2,
          ) + "\n",
      },
    ],
  };
}

export function registerNotebookWorkspaceActions(): () => void {
  return registerActions([
    {
      id: "notebook.new",
      title: "New Notebook…",
      category: "File",
      icon: "plus",
      when: "projectOpen",
      run: async () => {
        const root = useProject.getState().project?.root;
        if (!root) return;
        try {
          await executeActionOrThrow("templates.newFromTemplate", { directory: root, template: notebookTemplate() });
        } catch (error) {
          notifications().notify({ level: "error", title: "Cannot create notebook", body: String(error) });
        }
      },
    },
    {
      id: "notebook.open",
      title: "Open Notebook…",
      category: "File",
      icon: "folder-open",
      when: "projectOpen",
      run: async ({ arg }) => {
        const project = useProject.getState().project;
        if (!project) return;
        const scope = captureNotebookWorkspace();
        if (!scope.current()) {
          scope.dispose();
          return;
        }
        try {
          const path =
            typeof arg === "string"
              ? arg
              : await open({
                  title: tx("Open Notebook…"),
                  defaultPath: project.root,
                  multiple: false,
                  filters: [{ name: tx("IPython Notebook"), extensions: ["ipynb"] }],
                });
          if (!path || !scope.current()) return;
          if (!/\.ipynb$/i.test(path)) throw new Error(tx("Choose an .ipynb notebook file."));
          await editorService().openFile(path, { focus: true });
        } catch (error) {
          if (scope.current())
            notifications().notify({ level: "error", title: "Cannot open notebook", body: String(error) });
        } finally {
          scope.dispose();
        }
      },
    },
    {
      id: "notebook.refreshWorkspace",
      title: "Refresh Notebooks",
      category: "File",
      when: "projectOpen",
      run: refreshNotebookWorkspace,
    },
  ]);
}
