/** The local replay uses tries and Keep; its price is the stub's own no-cost quote. */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { useMake } from "./makeStore";
import styles from "./Make.module.css";

export function ReplayControls() {
  const tx = useTx();
  const busy = useMake((s) => s.asking || s.keeping);
  return (
    <div className={styles.replayControls}>
      <span>{tx("Replay")}</span>
      <button
        type="button"
        className={`${kit.btn} ${kit.quiet}`}
        disabled={busy}
        onClick={() => void executeAction("studio.make.replay.this")}
      >
        {tx("This step")}
      </button>
      <button
        type="button"
        className={`${kit.btn} ${kit.quiet}`}
        disabled={busy}
        onClick={() => void executeAction("studio.make.replay.from")}
      >
        {tx("From here · no cost")}
      </button>
    </div>
  );
}
