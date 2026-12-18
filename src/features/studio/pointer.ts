/**
 * Playing with the mouse or a finger. While the playing game has the keys, the pointer is the
 * game's: where it is goes to the two actions the project names under `pointer` (each -1 to 1
 * across the frame, y up), and its buttons are the keys MouseLeft, MouseMiddle and MouseRight
 * of the key map. On a paused game a press picks, as ever.
 */
import { call, commands } from "@/platform/ipc";
import { keyChanged, useStudio } from "./store";

/** The keys the engine names a pointer's buttons by, in `PointerEvent.button` order. */
const BUTTONS = ["MouseLeft", "MouseMiddle", "MouseRight"];

/** Where a point of the frame is, as the pointer's actions take it: -1 to 1 across, y up. */
export function pointerPlace(at: { x: number; y: number }, frame: { width: number; height: number }) {
  const across = (value: number, size: number) => Math.max(-1, Math.min(1, (value / size) * 2 - 1));
  return { x: across(at.x, frame.width), y: across(at.y, frame.height) };
}

/** Whether the pointer is the game's now: the game plays and has the keys. */
export function pointerIsTheGames(): boolean {
  const { playing, keyboard } = useStudio.getState();
  return playing && keyboard;
}

let waiting: { x: number; y: number } | null = null;

/** The pointer is over a point of the frame (frame units, y up): the game is told, once a frame at most. */
export function pointerMoved(at: { x: number; y: number }) {
  const { pointer, picture } = useStudio.getState();
  if (!pointer || !picture || !pointerIsTheGames()) return;
  const first = waiting === null;
  waiting = pointerPlace(at, picture);
  if (!first) return;
  requestAnimationFrame(() => {
    const place = waiting;
    waiting = null;
    if (!place || !pointerIsTheGames()) return;
    const { player, x, y } = pointer;
    void call(commands.engineSetInput(player, x, place.x)).catch(() => {});
    void call(commands.engineSetInput(player, y, place.y)).catch(() => {});
  });
}

/**
 * A pointer button went down or up over the game: the key of that name, as the key map binds
 * it. Letting go always reaches the game, so no button stays held.
 */
export function pointerPressed(button: number, down: boolean) {
  const key = BUTTONS[button];
  if (key && (pointerIsTheGames() || !down)) keyChanged(key, down);
}

/** Test helper. */
export function resetPointer() {
  waiting = null;
}
