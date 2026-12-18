import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Mark } from "@/platform/Mark";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { windowDragRegion } from "@/workbench/window-drag";
import styles from "./Landing.module.css";

/** The window's bar over the landing: the mark, the search in the middle, and a way to open a folder. */
export function LandingBar() {
  const tx = useTx();
  return (
    <span className={styles.bar} {...windowDragRegion}>
      <span className={styles.barMark} title="Coldwave">
        <Mark size={17} />
      </span>
      <button
        type="button"
        className={styles.find}
        data-start-find=""
        onClick={() => void executeAction("start.find")}
        aria-label={tx("Find a game, a template or an action")}
      >
        <Icon name="find" small />
        <span className={styles.findText}>{tx("Find a game, a template or an action")}</span>
        <span className={kit.kbd}>⌘K</span>
      </button>
      <span className={styles.barRight} {...windowDragRegion}>
        <button
          type="button"
          className={`${kit.btn} ${kit.quiet}`}
          onClick={() => void executeAction("file.openProject")}
        >
          <Icon name="folder" small />
          {tx("Open a folder…")}
        </button>
      </span>
    </span>
  );
}
