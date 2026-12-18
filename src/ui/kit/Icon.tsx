/**
 * The editor's icons: one sprite of marks on a 16 px box, one 1.4 px line with round ends,
 * drawn for this editor (`icons.svg`). The sprite is put in the page once; each icon is a
 * use of one of its symbols, drawn in the colour of its text. An icon never stands alone on
 * something that cannot be guessed: a tool carries its name and key on hover, a row its name.
 */
import clsx from "clsx";
import sprite from "./icons.svg?raw";
import kit from "./Kit.module.css";

export const ICONS = [
  "pick",
  "move",
  "turn",
  "size",
  "brush",
  "erase",
  "fill",
  "rect",
  "rule",
  "why",
  "hand",
  "find",
  "play",
  "pause",
  "stepf",
  "stepb",
  "start",
  "loop",
  "stop",
  "rec",
  "undo",
  "redo",
  "plus",
  "x",
  "cr",
  "cd",
  "eye",
  "eyeoff",
  "lock",
  "grid",
  "snap",
  "layers",
  "cam",
  "light",
  "sound",
  "image",
  "tiles",
  "script",
  "body",
  "zone",
  "text",
  "ui",
  "spark",
  "folder",
  "group",
  "scene",
  "thing",
  "check",
  "okc",
  "warn",
  "bars",
  "export",
  "people",
  "send",
  "clip",
  "more",
  "term",
  "desk",
  "side",
  "focus",
  "edit",
  "work",
  "key",
  "knob",
  "reset",
  "wave",
  "over",
  "into",
  "out",
  "pen",
  "fail",
  "file",
  "kept",
  "depth-orbit",
  "depth-axes",
] as const;

export type IconName = (typeof ICONS)[number];

/** The id of the element that holds the sprite. */
const SPRITE = "vx-icons";

/** Puts the sprite in the page, once. */
function placeSprite() {
  if (typeof document === "undefined" || document.getElementById(SPRITE)) return;
  const holder = document.createElement("div");
  holder.id = SPRITE;
  holder.setAttribute("aria-hidden", "true");
  holder.innerHTML = sprite;
  document.body.prepend(holder);
}
placeSprite();

export function Icon({
  name,
  small = false,
  solid = false,
  className,
}: {
  name: IconName;
  /** 14 px, for a row or a bar of words. */
  small?: boolean;
  /** Filled, for the transport's signs. */
  solid?: boolean;
  className?: string;
}) {
  placeSprite();
  return (
    <svg
      className={clsx(kit.i, small && kit.small, solid && kit.solid, className)}
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-icon={name}
    >
      <use href={`#vi-${name}`} />
    </svg>
  );
}

/** The sign of what draws a thing, as the engine names it: a picture, a map, words, else a thing. */
export function kindIcon(kind: string | undefined): IconName {
  return kind === "Sprite" ? "image" : kind === "Tilemap" ? "tiles" : kind === "Text" ? "text" : "thing";
}
