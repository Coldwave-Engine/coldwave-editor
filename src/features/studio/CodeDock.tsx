/**
 * The Code layout's dock (code frames 1 and 2): one line under the editor, the dock's tabs at
 * its left ("Output · Problems 1 · Tests 3/3 · Profiler") and at its right the cursor's place
 * and the engine's own line; nothing else is drawn under the editor. A tab opened, its panel
 * opens under the line at the frame's 170, the line moving up to sit on it, and the text gives
 * up the room. It stands in the editors' status line (the chrome filter's `editorFoot`).
 */
import { useEditorStatus } from "@/editor/core/controller";
import { useDock } from "./dock";
import css from "./CodeDock.module.css";
import { OpenPanel } from "./OpenPanel";
import { Last } from "./Thread";

export function CodeDock() {
  const panel = useDock((s) => s.panel);
  return (
    <div className={css.dock} data-open={panel ?? undefined} data-testid="studio-code-dock">
      <Last under />
      <OpenPanel panel={panel} className={css.panel} />
    </div>
  );
}

/** Where the cursor is in the editor, "39:27", before the engine's line; nothing without an editor. */
export function CaretPlace() {
  const status = useEditorStatus((s) => s.status);
  if (!status) return null;
  return (
    <span className={css.place} data-testid="studio-caret-place">
      {`${status.line + 1}:${status.col + 1}`}
    </span>
  );
}
