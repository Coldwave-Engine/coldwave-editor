import { useState } from "react";
import { useProject } from "@/platform/project";
import { useBrowserSessions } from "./sessions";

export function useHistoryQuery() {
  const project = useProject((state) => state.project);
  const applied = useBrowserSessions((state) => state.query);
  const [draft, setDraft] = useState({ project, applied, value: applied });
  const changed = draft.project !== project || draft.applied !== applied;
  const value = draft.project !== project ? "" : applied;
  if (changed) setDraft({ project, applied, value });
  return [changed ? value : draft.value, (next: string) => setDraft({ project, applied, value: next })] as const;
}
