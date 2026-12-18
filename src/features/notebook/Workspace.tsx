import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { onFileOperation } from "@/platform/fileOps";
import { tx } from "@/platform/i18n";
import { call, commands, onIdeEvent, type FileMatch } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { Button, EmptyState, IconButton, T } from "@/ui";
import { captureNotebookWorkspace, refreshNotebookWorkspace, useNotebookWorkspace } from "./workspaceActions";
import styles from "./Workspace.module.css";

const LIMIT = 200;
function mayAffectNotebooks(path: string): boolean {
  if (/\.ipynb$/i.test(path)) return true;
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  // Directory moves/deletes carry no file extension and may contain notebooks.
  return !!name && !name.includes(".");
}
export function NotebookWorkspace() {
  const project = useProject((state) => state.project);
  const remote = useRemote((state) => state.session);
  const opening = useProject((state) => state.opening);
  const revision = useNotebookWorkspace((state) => state.revision);
  const [result, setResult] = useState<{
    project: typeof project;
    remote: typeof remote;
    revision: number;
    files: FileMatch[];
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!project || opening) return;
    const scope = captureNotebookWorkspace();
    void call(commands.findFiles(".ipynb", LIMIT)).then(
      (files) => {
        if (scope.current())
          setResult({
            project,
            remote,
            revision,
            files: [
              ...new Map(files.filter((file) => /\.ipynb$/i.test(file.path)).map((file) => [file.path, file])).values(),
            ].slice(0, LIMIT),
            error: null,
          });
      },
      (error: unknown) => {
        if (scope.current()) setResult({ project, remote, revision, files: [], error: String(error) });
      },
    );
    return scope.dispose;
  }, [project, remote, opening, revision]);
  useEffect(() => {
    if (!project) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(refreshNotebookWorkspace, 200);
    };
    const offOperation = onFileOperation((op) => {
      if (op.paths.some(mayAffectNotebooks)) refresh();
    });
    const offChanges = onIdeEvent("fsChanged", (event) => {
      if (event.created.some(mayAffectNotebooks) || event.removed.some(mayAffectNotebooks)) refresh();
    });
    return () => {
      clearTimeout(timer);
      offOperation();
      offChanges();
    };
  }, [project]);
  if (!project) return <EmptyState title="Open a project to use notebooks" />;
  const current =
    !opening && result?.project === project && result.remote === remote && result.revision === revision ? result : null;
  return (
    <section className={styles.workspace} aria-label={tx("IPython notebooks")}>
      <div className={styles.toolbar}>
        <Button size="small" onClick={() => void executeAction("notebook.new")}>
          <T>New Notebook…</T>
        </Button>
        <Button size="small" onClick={() => void executeAction("notebook.open")}>
          <T>Open Notebook…</T>
        </Button>
        <IconButton
          size="small"
          icon="refresh"
          title="Refresh Notebooks"
          onClick={() => void executeAction("notebook.refreshWorkspace")}
        />
      </div>
      <p className={styles.hint}>
        <T>Open a notebook, select a Python environment with ipykernel, then run cells when ready.</T>
      </p>
      <h3 className={styles.heading}>
        <T>Project notebooks</T>
      </h3>
      {!current ? (
        <p role="status" className={styles.hint}>
          <T>Loading notebooks…</T>
        </p>
      ) : current.error ? (
        <p role="alert" className={styles.hint}>
          {current.error}
        </p>
      ) : !current.files.length ? (
        <EmptyState title="No indexed notebooks">
          <T>Create a notebook or open an existing .ipynb file.</T>
        </EmptyState>
      ) : (
        <ul className={styles.list}>
          {current.files.map((file) => (
            <li key={file.path}>
              <button
                className={styles.file}
                title={file.path}
                onClick={() => void executeAction("notebook.open", file.path)}
              >
                {file.relPath}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.hint}>
        <T>Lists up to 200 indexed matches. Use Open Notebook for other files.</T>
      </p>
    </section>
  );
}
