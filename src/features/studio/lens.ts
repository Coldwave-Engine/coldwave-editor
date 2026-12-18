/**
 * How the game's picture is looked at while it is paused: closer, and moved about. The
 * picture itself is the engine's; this only places it in the stage. `zoom` 1 is the whole
 * picture fitted; `x` and `y` move its centre from the stage's, in the stage's pixels.
 */
import { create } from "zustand";

export interface Lens {
  zoom: number;
  x: number;
  y: number;
}

/** The picture as fitted in the stage, in the stage's pixels. */
export interface Fitted {
  width: number;
  height: number;
}

export const FIT: Lens = { zoom: 1, x: 0, y: 0 };
export const MOST_ZOOM = 32;

export const useLens = create<Lens>(() => FIT);

/** Keeps the picture over the stage: it never leaves a gap it could fill. */
export function held(lens: Lens, fitted: Fitted): Lens {
  const zoom = Math.min(MOST_ZOOM, Math.max(1, lens.zoom));
  const reach = (size: number) => (size * (zoom - 1)) / 2;
  // `+ 0`: never a negative zero.
  const within = (at: number, size: number) => Math.min(reach(size), Math.max(-reach(size), at)) + 0;
  return { zoom, x: within(lens.x, fitted.width), y: within(lens.y, fitted.height) };
}

/** Closer or further by `factor`, the point under (`px`, `py`) from the stage's centre staying put. */
export function zoomedAbout(lens: Lens, factor: number, px: number, py: number, fitted: Fitted): Lens {
  const zoom = Math.min(MOST_ZOOM, Math.max(1, lens.zoom * factor));
  const by = zoom / lens.zoom;
  return held({ zoom, x: px - (px - lens.x) * by, y: py - (py - lens.y) * by }, fitted);
}

export function panned(lens: Lens, dx: number, dy: number, fitted: Fitted): Lens {
  return held({ ...lens, x: lens.x + dx, y: lens.y + dy }, fitted);
}

/**
 * The scale the picture is fitted at, given `room` (how many screen pixels to one of the
 * game's would fill the stage): the largest whole one, 1, 2, 3…, so that pixels stay square
 * and every one the same size. A game larger than the stage is fitted to it as it is: at a
 * half it would leave half the stage empty, and it is drawn smoothly there (`smoothBelow`).
 */
export function wholeScale(room: number): number {
  if (!(room > 0)) return 1;
  return room >= 1 ? Math.floor(room) : room;
}

/** The nearest whole scale: 1, 2, 3… at one to one and above; below it, as it is. */
function nearestWhole(scale: number): number {
  return scale >= 1 ? Math.max(1, Math.round(scale)) : scale;
}

/** Where a run of small steps (a pinch, the wheel) wants the scale to be, between whole ones. */
let wanted: { scale: number; zoom: number; x: number; y: number } | null = null;

/**
 * Closer or further by `factor` about (`px`, `py`), landing on whole scales of the game's
 * own pixels (`frameWidth` across): small steps add up until they reach the next one.
 */
export function zoomedWhole(
  lens: Lens,
  factor: number,
  px: number,
  py: number,
  fitted: Fitted,
  frameWidth: number,
): Lens {
  if (!fitted.width || !frameWidth) return zoomedAbout(lens, factor, px, py, fitted);
  const now = (fitted.width * lens.zoom) / frameWidth;
  const same = wanted && wanted.zoom === lens.zoom && wanted.x === lens.x && wanted.y === lens.y;
  const want = (same ? wanted!.scale : now) * factor;
  const next = zoomedAbout(lens, nearestWhole(want) / now, px, py, fitted);
  wanted = { scale: want, ...next };
  return next;
}

/** `lens` as close as it is or less, at a whole scale of the game's own pixels. */
export function atWholeScale(lens: Lens, fitted: Fitted, frameWidth: number): Lens {
  if (!fitted.width || !frameWidth) return lens;
  const now = (fitted.width * lens.zoom) / frameWidth;
  const zoom = (wholeScale(now) * frameWidth) / fitted.width;
  return held({ zoom, x: (lens.x * zoom) / lens.zoom, y: (lens.y * zoom) / lens.zoom }, fitted);
}

/** One pixel of the game on one pixel of the screen, about the stage's centre. */
export function actualSize(lens: Lens, fitted: Fitted, frameWidth: number): Lens {
  if (!fitted.width || !frameWidth) return FIT;
  return zoomedAbout(lens, frameWidth / fitted.width / lens.zoom, 0, 0, fitted);
}

/**
 * Brings a thing to the middle and as close as leaves it half the stage. `box` is where it
 * is on the picture, in percent (left, top, width, height).
 */
export function framed(
  box: { left: number; top: number; width: number; height: number },
  fitted: Fitted,
  stage: Fitted,
): Lens {
  const w = Math.max(1, (box.width / 100) * fitted.width);
  const h = Math.max(1, (box.height / 100) * fitted.height);
  const zoom = Math.min(MOST_ZOOM, Math.max(1, 0.5 * Math.min(stage.width / w, stage.height / h)));
  const cx = ((box.left + box.width / 2) / 100 - 0.5) * fitted.width;
  const cy = ((box.top + box.height / 2) / 100 - 0.5) * fitted.height;
  return held({ zoom, x: -cx * zoom, y: -cy * zoom }, fitted);
}

/** How close, as a share of the game's own pixels: "200%". Nothing while it is just fitted. */
export function zoomText(lens: Lens, fitted: Fitted, frameWidth: number): string | null {
  if (lens.zoom === 1 || !frameWidth) return null;
  return `${Math.round(((fitted.width * lens.zoom) / frameWidth) * 100)}%`;
}

/** The picture as fitted, and the stage around it; nothing while no game is drawn. */
export function measured(): { fitted: Fitted; stage: Fitted; frameWidth: number } | null {
  const stage = document.querySelector<HTMLElement>("[data-stage]");
  const canvas = stage?.querySelector<HTMLCanvasElement>("canvas[role='img']");
  const pic = canvas?.parentElement;
  if (!stage || !canvas || !pic) return null;
  // Its size as fitted: what it is laid out at, without how close the lens is.
  const zoom = useLens.getState().zoom;
  return {
    fitted: { width: pic.offsetWidth / zoom, height: pic.offsetHeight / zoom },
    stage: { width: stage.clientWidth, height: stage.clientHeight },
    frameWidth: canvas.width,
  };
}

/** Whether Space is held over the game: a drag then moves the view. */
let space = false;
export const spaceHeld = () => space;

/**
 * Space over the paused game is two things: held while dragging it moves the view, pressed
 * and let go it plays (the keymap's binding, run here on release so a drag can come first).
 * `mine` says whether a Space keystroke is ours to take; `tap` runs the keymap's action.
 */
export function installSpaceDrag(mine: (e: KeyboardEvent) => boolean, tap: () => void): () => void {
  let dragged = false;
  const down = (e: KeyboardEvent) => {
    if (e.code !== "Space" || e.repeat || !mine(e)) return;
    space = true;
    dragged = false;
  };
  const up = (e: KeyboardEvent) => {
    if (e.code !== "Space" || !space) return;
    space = false;
    if (!dragged) tap();
  };
  const moved = () => {
    if (space) dragged = true;
  };
  const let_go = () => (space = false);
  window.addEventListener("keydown", down, true);
  window.addEventListener("keyup", up, true);
  window.addEventListener("studio-view-dragged", moved);
  window.addEventListener("blur", let_go);
  return () => {
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("studio-view-dragged", moved);
    window.removeEventListener("blur", let_go);
    space = false;
  };
}

/** How close, as it is said in the stage's corner; nothing while the game is just fitted. */
export const useZoomSaid = create<{ text: string | null }>(() => ({ text: null }));

/** Looks through `next`, measured as the picture was fitted. */
export function look(next: Lens, m: { fitted: Fitted; frameWidth: number } | null): void {
  useLens.setState(next);
  useZoomSaid.setState({ text: m ? zoomText(next, m.fitted, m.frameWidth) : null });
}
