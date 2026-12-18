import { useEffect, useState } from "react";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { loadSources, useDatabase } from "./store";
import { watchDatabaseScope } from "./scope";

/** Resume mounted source views after a project transition settles. */
export function useLoadSources(enabled = true) {
  const project = useProject((state) => state.project);
  const opening = useProject((state) => state.opening);
  const remote = useRemote((state) => state.session);
  const loaded = useDatabase((state) => state.loaded);
  const error = useDatabase((state) => state.sourcesError);
  // A short transition can begin and end before React renders either state.
  const [revision, setRevision] = useState(0);
  useEffect(() => watchDatabaseScope(() => setRevision((value) => value + 1)), []);
  useEffect(() => {
    if (enabled && !opening && !loaded && !error) void loadSources();
  }, [enabled, opening, project, remote, loaded, error, revision]);
  return revision;
}
