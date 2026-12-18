/**
 * A 3D game's corner, as the depth frame draws it: whose eye the picture is drawn from and how
 * wide it sees ("Perspective · 60°"), or how many of the pane's pixels a metre is in a flat
 * view ("Top · 61 px a metre"), with a ⌄; pressed, the frame's view menu: Perspective, Top,
 * Front, Side and the game's camera, each with what it is and its key (5, 7, 1, 3, 0), the
 * one shown checked, and under a rule that F frames the selection. With an engine that draws
 * from the game's camera only (before r188) there is nothing to choose: the corner is the
 * camera's name alone.
 */
import { useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Popup } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { moveFocus } from "./GameMenu";
import { flatOf, useOwnEye } from "./ownEye";
import { useStudio } from "./store";
import menu from "./GameMenu.module.css";
import own from "./ViewMenu.module.css";
import styles from "./Surface.module.css";

/** A view of the menu: its action, its name, what it is and its key, as the frame lists them. */
type View = "perspective" | "top" | "front" | "side" | "game";
const VIEWS: [View, string, string, string][] = [
  ["perspective", "Perspective", "Orbit, pan and dolly freely", "5"],
  ["top", "Top", "Flat, from above", "7"],
  ["front", "Front", "Flat, from the front", "1"],
  ["side", "Side", "Flat, from the right", "3"],
  ["game", "The game's camera", "What the player sees, with the interface", "0"],
];

export function ViewCorner() {
  const tx = useTx();
  const game = useOwnEye((s) => s.game);
  const eye = useOwnEye((s) => s.eye);
  const has = useOwnEye((s) => s.has === true);
  // A flat view's pixels a metre are the pane's: the picture fills it, whatever its own pixels.
  const tall = useOwnEye((s) => s.pane?.height ?? null);
  const playing = useStudio((s) => s.playing);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const seen = eye ?? game;
  if (!seen) return null;
  const wide = Math.round(seen.fov * 10) / 10;
  const flat = flatOf(eye);
  const metre = flat && tall && eye?.ortho ? Math.round(tall / eye.ortho) : "?";
  const named = {
    top: tx`Top · ${metre} px a metre`,
    front: tx`Front · ${metre} px a metre`,
    side: tx`Side · ${metre} px a metre`,
  };
  const shown: View = eye ? (flat ?? "perspective") : "game";
  const words = eye ? (flat ? named[flat] : tx`Perspective · ${wide}°`) : tx`The game's camera · ${wide}°`;
  if (!has) {
    return (
      <span
        className={styles.zoomCorner}
        data-over-picture=""
        data-testid="studio-picture-tag"
        data-view="game"
        title={tx("The picture is what the game's camera sees")}
      >
        {words}
      </span>
    );
  }
  const choose = (view: View) => {
    setOpen(false);
    void executeAction(`studio.eye.${view}`);
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className={own.corner}
        data-over-picture=""
        data-testid="studio-picture-tag"
        data-view={shown}
        aria-haspopup="menu"
        aria-expanded={open}
        title={tx("The view: perspective, top, front, side or the game's camera")}
        onClick={() => setOpen((was) => !was)}
      >
        {words}
        <Icon name="cd" className={own.mark} />
      </button>
      <Popup open={open} onClose={() => setOpen(false)} anchor={button} placement="bottom-start" offset={6} unstyled>
        <div
          className={`${menu.menu} ${own.menu}`}
          role="menu"
          aria-label={tx("The view")}
          onKeyDown={moveFocus}
          ref={(el) => el?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true })}
        >
          {VIEWS.map(([view, name, what, key]) => (
            <button
              key={view}
              type="button"
              role="menuitemradio"
              aria-checked={view === shown}
              tabIndex={-1}
              disabled={playing}
              data-view={view}
              onClick={() => choose(view)}
            >
              <span className={own.check}>{view === shown && <Icon name="check" small />}</span>
              <span className={menu.words}>
                {tx(name)}
                <small>{tx(what)}</small>
              </span>
              <kbd className={kit.kbd}>{key}</kbd>
            </button>
          ))}
          <div className={menu.rule} role="separator" />
          <div className={menu.sec}>
            {tx("Frame the selection")}
            <span>F</span>
          </div>
        </div>
      </Popup>
    </>
  );
}
