import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { splitTarget } from "./model";
import { watchDatabaseScope } from "./scope";

let projectGeneration = 0;
const generations = new Map<string, object>();

watchDatabaseScope(() => {
  projectGeneration++;
  generations.clear();
});

function generation(id: string): object {
  let value = generations.get(id);
  if (!value) generations.set(id, (value = {}));
  return value;
}

/** A return to the same project or target is a new lifetime, too. */
export function projectRequest(): () => boolean {
  const project = projectGeneration;
  const started = !useProject.getState().opening;
  const remote = useRemote.getState().session;
  return () =>
    started &&
    !useProject.getState().opening &&
    project === projectGeneration &&
    useRemote.getState().session === remote;
}

export function databaseRequest(id: string): () => boolean {
  const project = projectRequest();
  const sourceId = splitTarget(id).id;
  const source = generation(sourceId);
  const target = generation(id);
  return () => project() && generations.get(sourceId) === source && generations.get(id) === target;
}

export function invalidateDatabaseRequests(id: string) {
  generations.set(id, {});
}
