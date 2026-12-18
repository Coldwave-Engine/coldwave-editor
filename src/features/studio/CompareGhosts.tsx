/**
 * While a change on trial is compared (frame F7): each thing that stands elsewhere in the kept
 * game is outlined there, dashed, the size it is drawn now, and named "ball before" over it. Where
 * it stands is the kept game's answer (parting.ts); the picture's view turns the world's units
 * into the picture's pixels. Nothing is drawn while the game plays.
 */
import type { RefObject } from "react";
import { useTx } from "@/platform/i18n";
import { boxOnPicture } from "./model";
import { useParting } from "./parting";
import { usePlaced, useShownView } from "./Rulers";
import { useStudio } from "./store";
import { useTrial } from "./trial";
import styles from "./CompareGhosts.module.css";

/** The ghosts, there only while a comparison stands still: a playing game reads nothing of them. */
export function CompareGhosts(props: Parameters<typeof GhostsOn>[0]) {
  const comparing = useTrial((s) => s.comparing);
  const playing = useStudio((s) => s.playing);
  return comparing && !playing ? <GhostsOn {...props} /> : null;
}

function GhostsOn({ stage, pic }: { stage: RefObject<HTMLDivElement | null>; pic: RefObject<HTMLDivElement | null> }) {
  const tx = useTx();
  const comparing = useTrial((s) => s.comparing);
  const playing = useStudio((s) => s.playing);
  const picture = useStudio((s) => s.picture);
  const step = useStudio((s) => s.step);
  const { ghosts, boxes, of } = useParting();
  const placed = usePlaced(stage, pic);
  const view = useShownView();
  if (!comparing || playing || of !== step || !picture || !placed || !view || !ghosts.length) return null;
  const { left, right, top, bottom } = view;
  if (left == null || right == null || top == null || bottom == null || right === left || top === bottom) return null;
  const perX = placed.width / (right - left);
  const perY = placed.height / (top - bottom);
  return (
    <div className={styles.ghosts} aria-hidden="true" data-testid="studio-compare-ghosts">
      {ghosts.map((ghost) => {
        const box = boxes.find((b) => b.id === ghost.id);
        if (!box) return null;
        const at = boxOnPicture(box, picture);
        const style = {
          left: placed.left + (at.left / 100) * placed.width + ghost.dx * perX,
          top: placed.top + (at.top / 100) * placed.height - ghost.dy * perY,
          width: (at.width / 100) * placed.width,
          height: (at.height / 100) * placed.height,
        };
        return (
          <div key={ghost.id} className={styles.ghost} style={style} data-ghost={ghost.id}>
            <span className={styles.tag}>{tx`${ghost.name} before`}</span>
          </div>
        );
      })}
    </div>
  );
}
