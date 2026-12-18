/**
 * The moment on screen was played before your edits (time frame 4): gone back to a moment
 * from before edits made by hand, one line over the picture says how many it does not hold,
 * with Bring them forward; brought forward, it says the run from here holds them, with Undo.
 * The count is the engine's (`game.restore`'s `edits_after`, through the host's going back).
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { useWound } from "./scrub";
import { useStudio } from "./store";
import styles from "./EditsLine.module.css";
import { placed } from "./placeNames";

export function EditsLine() {
  const tx = useTx();
  const { step, wound, brought } = useWound();
  // Whether the game stands at the moment gone back to: one answer, so a playing game's steps draw nothing here.
  const here = useStudio((s) => !s.playing && s.step === step);
  if (!here || !wound) return null;
  const count = wound.editsAfter;
  if (brought) {
    return (
      <div className={styles.line} role="status" data-testid="studio-edits-line">
        <Icon name="okc" small className={styles.held} />
        <span>{tx("The run from here holds your edits.")}</span>
        <button
          type="button"
          className={`${kit.btn} ${kit.quiet}`}
          onClick={() => void executeAction("studio.run.leaveBehind")}
        >
          {tx("Undo")}
        </button>
      </div>
    );
  }
  if (count === 0) return null;
  return (
    <div className={styles.line} role="status" data-testid="studio-edits-line">
      <span>
        {tx("This moment was played before")}{" "}
        <b>{count === 1 ? tx("one of your edits") : tx`${count} of your edits`}</b>.
      </span>
      <button
        type="button"
        className={kit.btn}
        title={tx("Put them into this moment; the run goes on from here with them")}
        onClick={() => void executeAction("studio.run.bringForward")}
      >
        {count === 1 ? tx("Bring it forward") : tx("Bring them forward")}
      </button>
    </div>
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ EditsLine });
