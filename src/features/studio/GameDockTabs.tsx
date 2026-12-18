/**
 * The Game dock's own tabs after Profiler: Saves, State and Assets (the rest and assets frames).
 * Under the code the dock has the code frames' tabs only (Output, Problems, Tests, Profiler, and
 * Stopped while a script is held), so these stay out of it and a stop's Ask keeps its words.
 * In a window under 760 (make frame 10) the dock keeps Output, Problems and Tests: Profiler and
 * these fold under a "…" at its end, which lists them.
 */
import { showContextMenu } from "@/ui";
import { useTx } from "@/platform/i18n";
import { AssetsTab } from "./AssetsDock";
import { SavesTab } from "./SavesPanel";
import { StateTab } from "./StatePanel";
import surface from "./Surface.module.css";
import styles from "./GameDockTabs.module.css";

export function GameDockTabs() {
  const tx = useTx();
  return (
    <>
      <span className={styles.folds}>
        <SavesTab />
        <StateTab />
        <AssetsTab />
      </span>
      <button
        type="button"
        className={`${surface.dockTab} ${styles.more}`}
        aria-label={tx("More of the dock")}
        aria-haspopup="menu"
        onClick={(e) => {
          const at = e.currentTarget.getBoundingClientRect();
          showContextMenu({ x: at.left, y: at.top - 4 }, [
            { kind: "action", action: "studio.profiler.show", label: tx("Profiler") },
            { kind: "action", action: "studio.saves.show", label: tx("Saves") },
            { kind: "action", action: "studio.state.show", label: tx("State") },
            { kind: "action", action: "studio.assets.show", label: tx("Assets") },
          ]);
        }}
      >
        …
      </button>
    </>
  );
}
