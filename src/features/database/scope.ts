import type { ProjectInfo } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";

/** Renaming a live project does not change its backend session or authority. */
function sameDatabaseProject(a: ProjectInfo | null, b: ProjectInfo | null): boolean {
  return (
    a === b ||
    !!(a?.sessionId && b?.sessionId && a.sessionId === b.sessionId && a.root === b.root && a.trusted === b.trusted)
  );
}

/** Retire pending work as soon as a project transition starts or the route changes. */
export function watchDatabaseScope(changed: () => void): () => void {
  const offProject = useProject.subscribe((state, previous) => {
    if (!sameDatabaseProject(state.project, previous.project) || (state.opening && !previous.opening)) changed();
  });
  const offRemote = useRemote.subscribe((state, previous) => {
    if (state.session !== previous.session) changed();
  });
  return () => {
    offProject();
    offRemote();
  };
}

export function captureDatabaseScope() {
  const project = useProject.getState().project;
  const remote = useRemote.getState().session;
  let valid = !useProject.getState().opening;
  const dispose = watchDatabaseScope(() => {
    valid = false;
  });
  return {
    project,
    remote,
    current: () =>
      valid &&
      !useProject.getState().opening &&
      sameDatabaseProject(useProject.getState().project, project) &&
      useRemote.getState().session === remote,
    dispose,
  };
}

export function databaseScopeKey(
  project = useProject.getState().project,
  remote = useRemote.getState().session,
): string {
  return JSON.stringify([remote?.target ?? null, project?.root ?? ""]);
}
