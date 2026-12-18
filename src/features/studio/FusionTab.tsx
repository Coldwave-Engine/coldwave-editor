/** The dock line's Fusion tab (Thread.tsx), which opens the code Fusion made of the game's C# (FusionCode.tsx). */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { toggleDock, useDock } from "./dock";
import { useFusion } from "./fusionStore";
import { useStudioLayout } from "./layout";
import styles from "./Surface.module.css";

/** The dock line's Fusion tab: only for a game with a class marked `[FusionCompile]`. */
export function FusionTab() {
  const tx = useTx();
  const marked = useFusion((s) => (s.game?.marked.length ?? 0) > 0);
  const open = useDock((s) => s.panel === "fusion");
  const layout = useStudioLayout((s) => s.layout);
  if (!marked) return null;
  return (
    <button
      type="button"
      className={styles.dockTab}
      aria-expanded={layout === "studio" ? open : undefined}
      data-on={open || undefined}
      data-dock-fold=""
      onClick={() => (open ? toggleDock("fusion") : void executeAction("studio.fusion.show"))}
    >
      {tx("Fusion")}
    </button>
  );
}
