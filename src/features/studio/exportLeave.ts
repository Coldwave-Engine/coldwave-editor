/**
 * The way back from the Export view to the game, as plain as its frame draws the view (make
 * frame 5: the Game switch lit in the bar while the export stands where the picture was): Esc
 * leaves it, and so does the bar's Game, the switch that names where the person goes. The
 * Export menu's "Back to the game" stays the third way. Once only the menu did.
 */
import { showExport, useShip } from "./ship";

/** Back to the game from the Export view; nothing when it is not open. */
export function leaveExport(): void {
  if (useShip.getState().open) showExport(false);
}

/** Whether a key went to something that keeps Esc for itself: a field, a menu, a dialog. */
function keptBy(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return true;
  return document.querySelector('[role="menu"], [role="dialog"], [role="listbox"]') !== null;
}

/** Esc leaves the Export view while it is open and nothing else on the page takes the key. */
export function installExportLeave(): () => void {
  const down = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || !useShip.getState().open || keptBy(e.target)) return;
    e.preventDefault();
    leaveExport();
  };
  window.addEventListener("keydown", down);
  return () => window.removeEventListener("keydown", down);
}
