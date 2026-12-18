/**
 * Looking past the camera while paused. Further out than the whole picture, or moved while
 * it is fitted, the game view asks the engine for a wider part of the world in place of the
 * camera's (drawn at the camera's own scale, picked in as it is drawn); closer again, it comes
 * back to the camera's size, and the lens magnifies from there. Playing, the picture is the
 * camera's own again. The fit action brings back the camera's view.
 */
import { call, commands } from "@/platform/ipc";
import { FIT, look, measured, panned, useLens, zoomedWhole } from "./lens";
import { game, useStudio } from "./store";
import { fromPicture, known, type Rect, useView } from "./view";

/** How much more of the world than the camera's a picture shows at most, across. */
export const MOST_WIDE = 4;
/** A run of wheel steps asks the engine once, this long after the last. */
const SETTLE_MS = 60;

let asked: Rect | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let sent = 0;

/** The part of the world asked for now: the wider one, else the picture's own. */
function shownNow(): Rect | null {
  return asked ?? known(useStudio.getState().picture ? useView.getState().camera : null);
}

/** Asks for `rect` in place of the camera's (null: the camera's own again), after the run of steps settles. */
export function setView(rect: Rect | null): void {
  const was = asked;
  asked = rect;
  useView.setState({ wide: rect !== null });
  clearTimeout(timer);
  if (rect === null && was === null) return;
  timer = setTimeout(() => {
    const mine = ++sent;
    void call(commands.engineSetView(rect))
      .then((frame) => {
        if (mine === sent && !useStudio.getState().playing) game.showFrame(frame);
      })
      .catch(() => {});
  }, SETTLE_MS);
}

/** `rect` grown by `by` (shrunk below 1) about the world point (`x`, `y`), which stays where it is on the picture. */
export function scaledAbout(rect: Rect, by: number, x: number, y: number): Rect {
  return {
    left: x - (x - rect.left) * by,
    right: x + (rect.right - x) * by,
    bottom: y - (y - rect.bottom) * by,
    top: y + (rect.top - y) * by,
  };
}

/** `rect` no smaller than `camera` and no more than MOST_WIDE times it, about its own middle. */
export function bounded(rect: Rect, camera: Rect): Rect {
  const width = rect.right - rect.left;
  const least = camera.right - camera.left;
  const by = Math.min(least * MOST_WIDE, Math.max(least, width)) / width;
  if (by === 1) return rect;
  return scaledAbout(rect, by, (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
}

/** The same rectangle, to the engine's own rounding: it is the camera's. */
function same(a: Rect, b: Rect): boolean {
  const near = (p: number, q: number) => Math.abs(p - q) < 1e-6 * Math.max(1, Math.abs(p), Math.abs(q));
  return near(a.left, b.left) && near(a.right, b.right) && near(a.top, b.top) && near(a.bottom, b.bottom);
}

/** Closer (`factor` above 1) or further about (`px`, `py`), stage pixels from the picture's middle. */
export function zoomView(factor: number, px: number, py: number): void {
  const m = measured();
  if (!m) return;
  const lens = useLens.getState();
  const camera = useView.getState().camera;
  const shown = shownNow();
  const paused = !useStudio.getState().playing;
  const widening = factor < 1 && lens.zoom <= 1;
  if (paused && camera && shown && (asked || widening)) {
    // Closer than the camera's size is the lens's again, from the picture as it stands.
    if (factor > 1 && same(shown, bounded(shown, camera)) && shown.right - shown.left <= camera.right - camera.left) {
      look(zoomedWhole(lens, factor, px, py, m.fitted, m.frameWidth), m);
      return;
    }
    const at = fromPicture(0.5 + px / m.fitted.width, 0.5 + py / m.fitted.height, shown);
    const next = bounded(scaledAbout(shown, 1 / factor, at.x, at.y), camera);
    look(FIT, null);
    setView(same(next, camera) ? null : next);
    return;
  }
  look(zoomedWhole(lens, factor, px, py, m.fitted, m.frameWidth), m);
}

/** Moved by (`dx`, `dy`) stage pixels: the lens while closer than the whole picture, else the part of the world asked for. */
export function panView(dx: number, dy: number): void {
  const m = measured();
  if (!m) return;
  const lens = useLens.getState();
  const camera = useView.getState().camera;
  const shown = shownNow();
  if (lens.zoom > 1 || useStudio.getState().playing || !camera || !shown) {
    look(panned(lens, dx, dy, m.fitted), m);
    return;
  }
  const per = (shown.right - shown.left) / m.fitted.width;
  const next = {
    left: shown.left - dx * per,
    right: shown.right - dx * per,
    top: shown.top + dy * per,
    bottom: shown.bottom + dy * per,
  };
  setView(same(next, camera) ? null : next);
}

/** The whole of the camera's picture again. */
export function fitView(): void {
  look(FIT, null);
  setView(null);
}

/** Playing, or another game: the picture is the camera's own again (the engine's play forgets the view itself). */
export function installWideView(): () => void {
  return useStudio.subscribe((s, was) => {
    if ((s.playing && !was.playing) || s.project !== was.project) {
      clearTimeout(timer);
      asked = null;
      sent++;
      if (useView.getState().wide) useView.setState({ wide: false });
    }
  });
}
