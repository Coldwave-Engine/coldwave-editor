/**
 * What the dock says while a change on trial is compared (frame F7): where the two runs part,
 * "The two runs part at 0:06.0, where ball's x is 331.0 and was 306.4; the rail is at 0:06.4",
 * the moment a press that goes back there; or that they stand the same so far. The engine's
 * answers (parting.ts); nothing is said while the game plays or before they are asked.
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { numberText } from "./gameSaid";
import { useParting } from "./parting";
import type { Saying } from "./saying";
import { useStudio } from "./store";
import { clock } from "./time";
import { useTrial } from "./trial";
import styles from "./CompareGhosts.module.css";

function PartingWords() {
  const tx = useTx();
  const { parting, same, of } = useParting();
  const step = useStudio((s) => s.step);
  const rail = clock(of ?? step);
  if (same) return <span data-testid="studio-parting">{tx`The two runs stand the same at ${rail}`}</span>;
  if (!parting) return null;
  const at = clock(parting.step);
  const thing = parting.thing;
  const field = parting.field;
  const now = numberText(parting.now);
  const was = numberText(parting.was);
  return (
    <span data-testid="studio-parting" data-step={parting.step}>
      {tx("The two runs part at")}{" "}
      <button
        type="button"
        className={styles.at}
        title={tx`Go back to ${at}, where they part`}
        onClick={() => void executeAction("studio.game.seek", parting.step)}
      >
        {at}
      </button>
      {tx`, where ${thing}'s ${field} is ${now} and was ${was}; the rail is at ${rail}`}
    </span>
  );
}

/** The dock's standing words while the two runs are compared and the engine has answered. */
export function usePartingSaying(): Saying | null {
  const comparing = useTrial((s) => s.comparing);
  const playing = useStudio((s) => s.playing);
  const { parting, same, of } = useParting();
  if (!comparing || playing || of === null || (!parting && !same)) return null;
  return { what: <PartingWords />, kind: `parting:${of}:${parting?.step ?? "same"}` };
}
