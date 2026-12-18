/**
 * A game opened with "Only read its files": its folder is not trusted, so nothing of it runs
 * (`unrun.ts` has what the editor shows of it then).
 */
import { useProject } from "@/platform/project";

/** The open folder was opened to read: its scripts may not run. */
export const onlyRead = (): boolean => useProject.getState().project?.trusted === false;

/** The same, for a component. */
export const useOnlyRead = (): boolean => useProject((s) => s.project?.trusted === false);
