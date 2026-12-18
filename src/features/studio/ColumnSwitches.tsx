import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { tooltipAttrs } from "@/ui";
import { useToolWindowLayout } from "@/workbench/toolwindows/store";
import { useStudioLayout } from "./layout";
import styles from "./Column.module.css";

const COLUMN = "studio.conversation.toggle";
const ALONE = "studio.layout.focus";

/**
 * At the right of the title bar, the column's two switches: the column itself (what is
 * picked, or the game among the files, over the conversation) and the conversation alone.
 */
export function ColumnSwitches() {
  const tx = useTx();
  const layout = useStudioLayout((s) => s.layout);
  const shown = useToolWindowLayout((s) => !!(s.visible.right || s.visible["right-split"]));
  if (!layout) return null;
  const column = layout === "code" ? tx("The game and the conversation") : tx("Inspector and conversation");
  return (
    <div className={styles.switches}>
      <button
        type="button"
        className={styles.switch}
        aria-label={column}
        aria-pressed={layout !== "focus" && shown}
        {...tooltipAttrs(column, shortcutLabel(COLUMN))}
        onClick={() => void executeAction(COLUMN)}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 3h11v10h-11zM10 3v10" />
        </svg>
      </button>
      <AloneSwitch />
    </div>
  );
}

/**
 * The conversation alone: it takes the window, and the same control gives it back. In the
 * title bar and at the end of the conversation's own head; the key is said when it is pointed at.
 * Its glyph does not turn inward when on: the pressed square says it is on.
 */
export function AloneSwitch() {
  const tx = useTx();
  const alone = useStudioLayout((s) => s.layout === "focus");
  const label = alone ? tx("Give the window back") : tx("Only the conversation");
  return (
    <button
      type="button"
      className={styles.switch}
      aria-label={tx("Only the conversation")}
      aria-pressed={alone}
      {...tooltipAttrs(label, shortcutLabel(ALONE))}
      onClick={() => void executeAction(ALONE)}
    >
      {/* One glyph in both states, as the frame's: on, the switch is pressed. */}
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3" />
      </svg>
    </button>
  );
}
