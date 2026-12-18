/**
 * In the bar, after the line past undo and redo and just before the target, the Game layout's
 * arrangement while it is not the one at rest ("Debug ⌄", "Animation ⌄"), as time frame 5 draws it: a press lists the arrangements, the one
 * in use checked, and the way back to the window at rest. Under the code, while a script is
 * held, the text is arranged for the stop and the bar says Debug, as code frame 2 does.
 */
import { showContextMenu } from "@/ui";
import { useTx } from "@/platform/i18n";
import { useArrangement } from "./arrangement";
import { useStudioLayout } from "./layout";
import { usePause } from "./pause";
import { Icon } from "./Icon";
import kit from "@/ui/kit/Kit.module.css";

export function ArrangementButton() {
  const tx = useTx();
  const chosen = useArrangement((s) => s.arrangement);
  const paused = usePause((s) => s.pause !== null);
  const inCode = useStudioLayout((s) => s.layout) === "code";
  const held = paused && inCode;
  const arrangement = chosen === "game" && held ? "debug" : chosen;
  if (arrangement === "game") return null;
  const name = { debug: tx("Debug"), animation: tx("Animation") }[arrangement];
  return (
    <button
      type="button"
      className={`${kit.btn} ${kit.quiet}`}
      aria-haspopup="menu"
      title={tx("Layout")}
      data-testid="studio-arrangement"
      onClick={(e) => {
        const at = e.currentTarget.getBoundingClientRect();
        showContextMenu({ x: at.left, y: at.bottom + 4 }, [
          { kind: "action", action: "studio.arrangement.game", label: tx("Game"), checked: false },
          {
            kind: "action",
            action: "studio.layout.animation",
            label: tx("Animation"),
            checked: arrangement === "animation",
          },
          { kind: "action", action: "studio.layout.debug", label: tx("Debug"), checked: arrangement === "debug" },
        ]);
      }}
    >
      {name}
      <Icon name="cd" small />
    </button>
  );
}
