/**
 * Loop, in the transport before the speed, as the frame draws it: the editor's setting, on
 * unless turned off; on, the kept run plays again from its start each time it ends
 * (`studio.game.loop`), and the button is filled. While a breakpoint can stop the game, the game plays live to stop there, never
 * along a kept run: Loop is disabled then, and says why.
 */
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { useBreaking } from "./breakpoints";
import { useLoop } from "./loop";
import { useOnlyRead } from "./onlyRead";
import { useLongCheck } from "./problems";
import { useStudio } from "./store";
import styles from "./LoopButton.module.css";
import surface from "./Surface.module.css";

export function LoopButton() {
  const tx = useTx();
  // Dim only while the game loads, as the loading frame draws it; pressed from the first picture.
  const unrun = useOnlyRead();
  const checking = useLongCheck();
  const loading = (useStudio((s) => s.phase === "none" || s.phase === "starting") && !unrun) || checking;
  const looping = useLoop((s) => s.on);
  const breaking = useBreaking();
  return (
    <button
      type="button"
      className={clsx(surface.key, surface.fold, styles.loop)}
      aria-label={tx("Loop")}
      title={
        breaking
          ? tx("Again from the start when the run ends · not while a breakpoint is set")
          : tx("Again from the start when the run ends")
      }
      aria-pressed={looping}
      disabled={loading || breaking}
      data-testid="studio-loop"
      onClick={() => void executeAction("studio.game.loop")}
    >
      <Icon name="loop" />
    </button>
  );
}
