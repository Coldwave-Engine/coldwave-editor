/**
 * The game beside the conversation alone: a small live picture of it at the window's top
 * right, with play and pause, the moment it stands at, and the way back to Game mode (the
 * picture, the button, the title bar's switch or the key). The picture is the same one the
 * game's window shows, drawn again here; nothing about the game is kept here.
 */
import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { attachMirror, lastShown, onShown } from "./frames";
import { useStudio } from "./store";
import { clock } from "./time";
import styles from "./Focus.module.css";

const ALONE = "studio.layout.focus";

/** The game's own name: its folder's, and the scene it is in without its ending. */
function useGameName(): string {
  const project = useStudio((s) => s.project);
  const scene = useStudio((s) => s.scene);
  const folder =
    project
      ?.replace(/\\/g, "/")
      .replace(/\/[^/]*$/, "")
      .replace(/^.*\//, "") ?? "";
  const room = scene?.replace(/^.*\//, "").replace(/\.toml$/, "");
  return room ? `${folder} · ${room}` : folder;
}

export function FocusCard() {
  const tx = useTx();
  const ready = useStudio((s) => s.phase === "ready");
  const picture = useStudio((s) => s.picture);
  const playing = useStudio((s) => s.playing);
  const stood = useStudio((s) => s.step);
  // While it plays, the moment is the picture's own: each one shown says its step.
  const [drawn, setDrawn] = useState(() => lastShown()?.step ?? stood);
  useEffect(() => onShown((shown) => setDrawn(shown.step)), []);
  const step = playing ? drawn : stood;
  const name = useGameName();
  const key = shortcutLabel(ALONE);
  if (!ready || !picture) return null;
  const moment = clock(step);
  return (
    <aside className={styles.card} aria-label={tx("The game, live")} data-testid="studio-focus-card">
      <button
        type="button"
        className={styles.picture}
        title={tx("Open in Game mode")}
        aria-label={tx("Open in Game mode")}
        onClick={() => void executeAction(ALONE)}
      >
        <canvas ref={attachMirror} width={picture.width} height={picture.height} />
      </button>
      <div className={styles.bar}>
        <button
          type="button"
          className={kit.ib}
          title={playing ? tx("Pause") : tx("Play")}
          aria-label={playing ? tx("Pause") : tx("Play")}
          onClick={() => void executeAction("studio.game.playPause")}
        >
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <span className={styles.moment}>{tx`${moment} · step ${step}`}</span>
        <span className={kit.grow} />
        <button type="button" className={styles.back} onClick={() => void executeAction(ALONE)}>
          {tx("Back to the game")}
          {key && <span className={kit.kbd}>{key}</span>}
        </button>
      </div>
      <p className={styles.note}>
        <b>{name}</b>
        {tx(
          ", live. It plays here while you talk; press the picture, the switch in the bar or the key and you are in Game mode at this step.",
        )}
      </p>
    </aside>
  );
}
