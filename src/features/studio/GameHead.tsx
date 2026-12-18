/**
 * The head of the live game in the column among the files, as the frame's pane head: "Game"
 * and the scene at the left; at the right what the last picture took and the swap: the game in
 * the centre, the text beside it (the Editor tab's Code state, which draws that one mark; what
 * the picture shows is the Game layout's to choose). Numbers are the engine's; none is shown
 * before it says one.
 */
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { tooltipAttrs } from "@/ui";
import { usePause } from "./pause";
import { useStudio } from "./store";
import styles from "./Column.module.css";

const GAME = "studio.layout.studio";

export function GameHead() {
  const tx = useTx();
  const scene = useStudio((s) => s.scene);
  // A script held at a line: the game is part way through a step, and says so.
  const stopped = usePause((s) => s.pause !== null);
  const where = scene?.replace(/\.toml$/, "");
  return (
    <div className={styles.paneTitle} data-testid="studio-game-head">
      <span className={styles.paneName}>{tx("Game")}</span>
      {(where || stopped) && (
        <span className={styles.paneWhere}>{[where, stopped && tx("stopped")].filter(Boolean).join(" · ")}</span>
      )}
    </div>
  );
}

export function GameEnd() {
  const tx = useTx();
  // What a picture cost is not said while a script is held: none is drawn.
  const stopped = usePause((s) => s.pause !== null);
  const ms = useStudio((s) => (s.phase === "ready" && !stopped ? s.frameMs : null));
  const cost = ms === null ? null : `${ms.toFixed(2)} ms`;
  // How many draws the last frame took, when the engine counted them (the catalog's "{value} draws").
  const value = useStudio((s) => s.profile?.draws ?? null);
  const draws = value === null ? null : value === 1 ? tx("1 draw") : tx`${value} draws`;
  const label = tx("The game in the centre, the text beside it");
  return (
    <div className={styles.end}>
      {cost !== null && (
        <span className={styles.paneNumbers} title={tx`One picture took ${cost}`}>
          {draws ? `${cost} · ${draws}` : cost}
        </span>
      )}
      <button
        type="button"
        className={styles.switch}
        aria-label={label}
        {...tooltipAttrs(label, shortcutLabel(GAME))}
        onClick={() => void executeAction(GAME)}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" className={styles.small}>
          <path d="M3 13V9.5M3 13h3.5M3 13l4.3-4.3M13 3v3.5M13 3H9.5M13 3L8.7 7.3" />
        </svg>
      </button>
    </div>
  );
}
