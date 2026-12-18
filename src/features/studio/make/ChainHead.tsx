/** The Make mode's chain and whole-chain replay belong to the Assets head. */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { useLibrary } from "../library";
import { useSources } from "../notes";
import { chainOf } from "./chain";
import { useMake } from "./makeStore";
import styles from "./Make.module.css";

export function ChainHead() {
  const tx = useTx();
  const path = useLibrary((s) => s.picked);
  const notes = useSources((s) => s.notes);
  const busy = useMake((s) => s.asking || s.keeping || !!(s.made && !s.kept));
  const chain = path ? chainOf(notes, path) : null;
  if (!chain?.steps.length) return null;
  const name = chain.name;
  const count = chain.steps.length;
  return (
    <div className={styles.chainHead} data-testid="make-chain-head">
      <span>
        {count === 1
          ? tx`Chain ${name} · 1 step · replays from the notes`
          : tx`Chain ${name} · ${count} steps · replays from the notes`}
      </span>
      <button
        type="button"
        className={`${kit.btn} ${kit.quiet}`}
        disabled={busy}
        onClick={() => void executeAction("studio.make.replay.all")}
      >
        {tx("Replay all · no cost")}
      </button>
    </div>
  );
}
