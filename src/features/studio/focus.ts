/**
 * The keys stay with the game when the conversation comes up beside it by itself. Upstream's
 * composer takes the focus whenever it is shown; opening a game, or showing the conversation
 * with a key of the game view, is not a person going there to write. A click in the
 * composer, or a shortcut with Cmd or Ctrl (the composer's own), puts the caret there as always.
 */
import { AGENTS_WINDOW, INSPECTOR_WINDOW } from "./model";

const MODIFIERS = new Set(["Control", "Meta", "Shift", "Alt"]);
let stop: (() => void) | null = null;

/**
 * The Inspector and its values: nothing comes up there by itself, so focus there is always
 * the person's (whatever moved it), and a press there is not them going to write. It keeps
 * the focus, and the conversation coming up late does not take it from what they opened
 * from there (the parts to give).
 */
const editing = (target: Element) =>
  target.closest(`[data-studio-field], [data-toolwindow="${INSPECTOR_WINDOW}"]`) !== null;

/** The conversation's side window: the one that reaches for the focus by itself. */
const conversation = (target: Element) => target.closest(`[data-toolwindow="${AGENTS_WINDOW}"]`) !== null;

/**
 * Whether the person has pressed in a side window other than the conversation (the Things list,
 * the Assets tab, the dock): from then on the side windows are theirs to work in, and only the
 * conversation, which comes up by itself, is held back. Kept from every press, whenever the guard
 * is set up: on a slow machine the conversation comes up, and the guard with it, after the person
 * has already clicked a thing in the list.
 */
let worksInSides = false;
if (typeof document !== "undefined")
  document.addEventListener(
    "pointerdown",
    (e) => {
      const side = e.target instanceof Element ? e.target.closest("[data-toolwindow]") : null;
      if (side && !conversation(side)) worksInSides = true;
    },
    true,
  );

/** A place of a side window where focus is not the person's until they go there. */
const guarded = (target: Element) =>
  target.closest("[data-toolwindow]") !== null && !editing(target) && (conversation(target) || !worksInSides);

/**
 * Focus that lands in a side window the person has not gone to is let go, until they go to the
 * conversation themselves (a click there, a shortcut with Cmd or Ctrl, or Tab). It waits on what
 * the person does, not on a clock: on a slow machine the composer comes up, and reaches for the
 * focus, whenever it does, also after the person clicked in another side window (a thing in the
 * list, an asset) and works there: the keys go back to where they work.
 */
export function keepKeysWithGame(): void {
  stop?.();
  // The guard's own hand-back is a focus move too: it is not undone in turn.
  let handing = false;
  const undo = (e: FocusEvent) => {
    const target = e.target;
    if (handing || !(target instanceof HTMLElement) || !guarded(target)) return;
    // Back to where the person was (the game, when its keys were theirs), not to nowhere.
    // A place of the side windows is not that: focus there was let go already, or should have been.
    const from = e.relatedTarget;
    handing = true;
    try {
      if (from instanceof HTMLElement && from.isConnected && !guarded(from)) from.focus({ preventScroll: true });
      // Nowhere to go back to, or a place that could not take it (hidden since): let go, so
      // the keys are the game's and the editor's, and no caret waits where nobody went.
      const now = document.activeElement;
      if (now instanceof HTMLElement && guarded(now)) now.blur();
    } finally {
      handing = false;
    }
  };
  // Only a click in the conversation is the person going there to write.
  const end = (e: PointerEvent) => {
    if (e.target instanceof Element && conversation(e.target)) stop?.();
  };
  // A shortcut is a key pressed with Cmd or Ctrl, not Cmd or Ctrl going down by itself
  // (as it does before a wheel that looks closer).
  const chord = (e: KeyboardEvent) =>
    (((e.metaKey || e.ctrlKey) && !MODIFIERS.has(e.key)) || e.key === "Tab") && stop?.();
  stop = () => {
    document.removeEventListener("focusin", undo, true);
    document.removeEventListener("pointerdown", end, true);
    document.removeEventListener("keydown", chord, true);
    stop = null;
  };
  // Focus already there (the composer was written in beside the code) is let go as well.
  const now = document.activeElement;
  if (now instanceof HTMLElement && guarded(now)) now.blur();
  document.addEventListener("focusin", undo, true);
  document.addEventListener("pointerdown", end, true);
  document.addEventListener("keydown", chord, true);
}

/** The person asked for the composer (a button that puts words there): focus may land in it. */
export function keysMayLeaveGame(): void {
  stop?.();
}

/**
 * A field of the Inspector that takes what was typed when the person leaves it asks here
 * whether they left. The conversation reaching for the focus by itself blurs the field before
 * the guard can hand the keys back, and that is not the person leaving: `left` runs once the
 * move has settled, and only if the focus is not back on the field.
 */
export function whenLeft(field: HTMLElement, left: () => void): void {
  queueMicrotask(() => {
    if (document.activeElement !== field) left();
  });
}
