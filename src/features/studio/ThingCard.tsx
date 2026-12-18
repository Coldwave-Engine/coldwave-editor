import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useLens } from "./lens";
import { useTool } from "./handles";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { T } from "@/ui";
import { ThingValues } from "./InspectorView";
import { useStudio } from "./store";
import { useWhy } from "./why";
import styles from "./Surface.module.css";

/** Where the picked thing is in the picture, in hundredths of it. */
export interface Spot {
  left: number;
  top: number;
  width: number;
  height: number;
}

const GAP = 12;

/**
 * The picked thing's card, beside it in the picture. It is placed where the thing was when
 * it was picked and stays there while the game plays: values are dragged on something that
 * holds still. It is the docked inspector's own content, in brief.
 */
export function ThingCard({
  spot,
  frame,
  stage,
}: {
  spot: Spot | null;
  frame: RefObject<HTMLDivElement | null>;
  stage: RefObject<HTMLDivElement | null>;
}) {
  const tx = useTx();
  const selection = useStudio((s) => s.selection);
  // The answer to "Why?" has its own way into the conversation.
  const why = useWhy((s) => s.ask !== null && s.ask.entity === selection);
  // Its rows come when the engine has answered: the card is as tall as they are then.
  const answered = useWhy(
    (s) => `${s.busy === null} ${s.step} ${s.value?.writer.callers.length ?? 0} ${s.hit !== null}`,
  );
  const ref = useRef<HTMLDivElement>(null);
  const placed = useRef<string | null>(null);
  // The view moving under it moves the thing: the card goes with it.
  const lens = useLens();
  // So does moving the thing itself by hand, once the hand lets go.
  const ended = useTool((s) => s.ended);
  // And an answer is wider than the values: it is placed again for it.
  // A thing whose place is known before its values are (one that draws nothing) is placed
  // again when they come: the card is taller then.
  const read = useStudio((s) => s.values.length > 0);
  const where = selection && `${selection} ${lens.zoom} ${lens.x} ${lens.y} ${ended} ${why && answered} ${read}`;
  const known = spot !== null;
  useLayoutEffect(() => {
    const card = ref.current;
    const picture = frame.current?.getBoundingClientRect();
    const room = stage.current?.getBoundingClientRect();
    if (!card || !picture || !room || !selection) return;
    // Placed once for each pick and each move of the view, as soon as the thing's place is known.
    if (placed.current === where || !spot) return;
    placed.current = where;
    const box = {
      left: picture.left - room.left + (spot.left / 100) * picture.width,
      top: picture.top - room.top + (spot.top / 100) * picture.height,
      width: (spot.width / 100) * picture.width,
      height: (spot.height / 100) * picture.height,
    };
    const { width, height } = card.getBoundingClientRect();
    // To the right of the thing when there is room, else to its left; always inside the stage.
    const right = box.left + box.width + GAP;
    const left = right + width <= room.width - GAP ? right : box.left - GAP - width;
    const top = Math.min(box.top, room.height - height - GAP);
    card.style.left = `${Math.max(GAP, Math.min(left, room.width - width - GAP))}px`;
    card.style.top = `${Math.max(GAP, top)}px`;
    card.dataset.placed = "true";
  }, [selection, where, known, spot, frame, stage]);
  // How to use the card is said the first few times one opens, then never again.
  const [hinted] = useState(cardHintDue);
  if (!selection) return null;
  return (
    <div
      ref={ref}
      key={selection}
      className={styles.card}
      role="group"
      aria-label={tx("The picked thing")}
      data-testid="studio-card"
      data-wide={why || undefined}
    >
      <ThingValues compact />
      {!why && (
        <button type="button" className={styles.cardTalk} onClick={() => void executeAction("studio.context.tag")}>
          <T>Talk about it</T>
        </button>
      )}
      {hinted && !why && (
        <p className={styles.cardNote}>
          <T>Drag a value and the game changes as it plays. Or say it in the conversation.</T>
        </p>
      )}
    </div>
  );
}

/** The hint under a card's values shows for this many cards, counted in this browser profile. */
export const HINTED_CARDS = 3;
const HINT_KEY = "coldwave.cardHints";

function cardHintDue(): boolean {
  try {
    const shown = Number(localStorage.getItem(HINT_KEY)) || 0;
    if (shown >= HINTED_CARDS) return false;
    localStorage.setItem(HINT_KEY, String(shown + 1));
    return true;
  } catch {
    return false;
  }
}
