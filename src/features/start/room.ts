/**
 * How the start screen shares its room. At the right, the full height, the panel where you say
 * the game you want: the place and width of a game's conversation (340, and 420 from 1860 wide,
 * as the game's window has it). At the left, a page: the game in front (its words beside its
 * stage, 16:9), the finished games as one row of pictures under it, and your games under them.
 * The stage takes what the page leaves, as wide as the width allows and as tall as leaves the
 * finished games and a row of your games whole under it, up to the picture's own 1280. Narrow
 * (1200 and under, beside a panel of 320) the page is one column, the stage over its words, and it scrolls.
 */
import { useEffect, useState, type RefObject } from "react";

/** The start screen's measures, as CSS variables of its own (Landing.module.css). */
export interface Room {
  /** The stage's picture, in pixels wide; its height is a 16:9 of it. */
  stage: number;
  /** The game in front's words, beside the stage. */
  meta: number;
  /** The panel at the right where the game is said. */
  panel: number;
  /** One column, scrolling: 1200 wide and under. */
  narrow: boolean;
}

/** At or under this width the page is one column. */
export const NARROW = 1200;
/** From this width a game's conversation is 420 wide in its window, and so is the panel here. */
const WIDE_PANEL = 1860;

/** The page's side margins and the gap between the words and the stage. */
const SIDE = 32;
const GAP = 32;

/**
 * Heights besides the stage's on a page `page` wide: its top and foot (24 each), the line under
 * the stage, the finished games' head and row of pictures (eight, 10 apart, with their names),
 * your games' head and one row of cards (156 and wider, 16 apart, with two lines), the gaps
 * between them (24 each), and the dock (28).
 */
export function besideStage(page: number): number {
  const tile = ((page - 7 * 10) / 8) * (9 / 16);
  const columns = Math.max(1, Math.floor((page + 16) / (156 + 16)));
  const card = ((page - (columns - 1) * 16) / columns) * (9 / 16);
  return 24 + 24 + 34 + (24 + 8 + tile + 6 + 16) + (34 + card + 46) + 2 * 24 + 28;
}

export const FRAME: Room = { stage: 640, meta: 264, panel: 340, narrow: false };

/** The panel's width in a window `width` wide. */
export const panelOf = (width: number) => (width >= WIDE_PANEL ? 420 : width <= NARROW ? 320 : 340);

/**
 * Focused (the default): the short field, centred, with air over it and its quiet line under it,
 * then a band the page's full width (to 1480, 40 in from the window's sides): the stage with the
 * game's words beside it, the finished games as a strip of pictures in a well of their own, and
 * your games as a shelf. The stage is as tall as leaves the strip whole in the window (your
 * games start under it, a scroll away on a short window), up to 1280 wide; the words take what is left, 300 to 560.
 */
export const FOCUSED = 88 + 22 + 10 + 76 + 8 + 16 + 40;

export function focusedRoomOf(width: number, height: number): Room {
  if (width <= NARROW) {
    // Narrow, the stage keeps its words beside it, as wide as leaves them 280.
    const inside = Math.max(600, width) - 2 * 24;
    const stage = Math.round(Math.max(320, Math.min(560, inside - 24 - 280)));
    return { stage, meta: inside - 24 - stage, panel: 0, narrow: true };
  }
  const page = Math.min(1480, width - 2 * 40);
  const tile = ((page - 20 - 7 * 10) / 8) * (9 / 16);
  const strip = 24 + 8 + 20 + tile + 6 + 16;
  const fixed = FOCUSED + 34 + 24 + strip + 24 + 28;
  const tall = ((height - fixed) * 16) / 9;
  // A short window gives up stage before field: down to 400 wide.
  const stage = Math.round(Math.max(400, Math.min(page - GAP - 300, tall, 1280)));
  const meta = Math.round(Math.min(560, Math.max(300, page - GAP - stage)));
  return { stage, meta, panel: 0, narrow: false };
}

/**
 * The landing (the default; home.html, w1): the finished games' column at the right with the
 * composer at its foot, 414 at the frame's 1442 and growing to 520; the game in front's words
 * (282) 40 in from the left, the stage 31 after them and 35 before the column, as the frame draws
 * them; the stage as wide as that leaves and as tall as leaves your games' head and a row of
 * their covers under it, to 1440. Narrow, the panel's narrow room.
 */
export function landingRoomOf(width: number, height: number, extra = 0): Room {
  if (width <= NARROW) return narrowRoomOf(width, panelOf(width));
  const column = Math.round(Math.min(520, Math.max(414, 414 + (width - 1442) * 0.3)));
  const meta = 282;
  // From the column's edge to the stage's picture, 35, its 1 px lines included (home.html: 353 + 640 + 35).
  const wide = width - column - 40 - meta - 31 - 35;
  const page = meta + 31 + wide;
  const columns = Math.max(1, Math.floor((page + 16) / (156 + 16)));
  const card = ((page - (columns - 1) * 16) / columns) * (9 / 16);
  // `extra`: what stands between the stage and your games (While you were away), its gap with it.
  const tall = ((height - (24 + 34 + 24 + 34 + card + 46 + 24 + 28) - extra) * 16) / 9;
  const stage = Math.round(Math.max(480, Math.min(wide, tall, 1440)));
  return { stage, meta, panel: column, narrow: false };
}

/**
 * The room of a start screen `width` by `height` (the window's, the panel's included). `focused`:
 * no panel at the right; the short field stands over the stage and takes `FOCUSED` of the height.
 */
export function roomOf(width: number, height: number, focused = false, landing = false, extra = 0): Room {
  if (!width || !height) return FRAME;
  if (landing) return landingRoomOf(width, height, extra);
  if (focused) return focusedRoomOf(width, height);
  const panel = panelOf(width);
  if (width <= NARROW) return narrowRoomOf(width, panel);
  const meta = width >= 1600 ? 288 : 264;
  const wide = width - panel - 2 * SIDE - meta - GAP;
  // The taller the stage, the narrower the page: settle on the widest stage whose page fits the height.
  let stage = Math.min(wide, 1280);
  for (let i = 0; i < 6; i++) {
    const tall = ((height - besideStage(meta + GAP + stage)) * 16) / 9;
    stage = Math.min(wide, 1280, tall);
  }
  stage = Math.round(Math.max(400, stage));
  return { stage, meta, panel, narrow: false };
}

/** Narrow: the stage as wide as the page, its words under it. */
export function narrowRoomOf(width: number, panel = panelOf(width)): Room {
  const stage = Math.round(Math.max(320, Math.max(600, width) - panel - 2 * 24));
  return { stage, meta: stage, panel, narrow: true };
}

/**
 * The room of the start screen in `at`, followed as the window changes: as wide as it is, less
 * any scroll bar its page (`page`) keeps; as tall as it is.
 */
export function useRoom(
  at: RefObject<HTMLElement | null>,
  page: RefObject<HTMLElement | null>,
  focused = false,
  landing = false,
  extra = 0,
): Room {
  // The window's own size until the start screen is measured: the first paint is already the right shape.
  const [room, setRoom] = useState<Room>(() =>
    typeof window === "undefined"
      ? FRAME
      : roomOf(window.innerWidth, Math.max(0, window.innerHeight - 36), focused, landing, extra),
  );
  useEffect(() => {
    const element = at.current;
    if (!element) return;
    const read = () => {
      const bar = page.current ? page.current.offsetWidth - page.current.clientWidth : 0;
      const next = roomOf(element.clientWidth - bar, element.clientHeight, focused, landing, extra);
      setRoom((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    read();
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    watcher?.observe(element);
    return () => watcher?.disconnect();
  }, [at, page, focused, landing, extra]);
  return room;
}
