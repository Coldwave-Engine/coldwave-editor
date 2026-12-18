/**
 * Where a step is, at the end of its line, where the layout words the conversation: the file a
 * call read or wrote, by its name, opening that file. A step with its own changes counted
 * (+2 −1) says nothing more; one with no place says nothing. Only what the agent reported.
 */
import type { AgentEntry } from "@/bindings";
import { useChromeFilter } from "@/workbench/chromeFilter";
import { editorService } from "@/workbench/contributions";
import styles from "../Session.module.css";

const nameOf = (path: string) => path.split(/[\\/]/).pop() || path;

export function StepPlace({ entry }: { entry: Extract<AgentEntry, { type: "tool" }> }) {
  const worded = useChromeFilter((s) => !!s.filter?.conversation);
  const path = entry.locations[0];
  if (!worded || !path || entry.diffs.length) return null;
  return (
    <button
      type="button"
      className={styles.stepPlace}
      title={path}
      onClick={(e) => {
        e.preventDefault();
        void editorService().openFile(path, { focus: true });
      }}
    >
      {nameOf(path)}
    </button>
  );
}
