/**
 * The focused field's hand-over: once the agent starts on the game said there, the field (with
 * the words in it) travels to the foot of the panel at the right where the game's conversation
 * stands, and fades there as the game's own composer takes its place. A copy travels, laid over
 * the window, so the start screen can go meanwhile; with less motion asked for, nothing travels.
 */
import { panelOf } from "./room";

/** How long the field travels, and how long it rests there before it fades. */
export const TRAVEL_MS = 460;
const REST_MS = 700;
const FADE_MS = 220;

/** Where the game's composer stands in a window `width` by `height`: 10 in from its panel's edges, at its foot. */
export function handoffTarget(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const panel = panelOf(width);
  return { x: width - panel + 10, y: height - 10 - 70, width: panel - 20, height: 70 };
}

/** Sends `well` to the panel at the right. The copy is left for the window to drop once it has faded. */
export function handOff(well: HTMLElement): HTMLElement | null {
  const from = well.getBoundingClientRect();
  if (!from.width || typeof document === "undefined") return null;
  const to = handoffTarget(window.innerWidth, window.innerHeight);
  const copy = well.cloneNode(true) as HTMLElement;
  // The words as they are typed (a copied field starts empty).
  const typed = well.querySelector("textarea")?.value ?? "";
  const field = copy.querySelector("textarea");
  if (field) field.value = typed;
  copy.setAttribute("data-testid", "start-handoff");
  copy.setAttribute("aria-hidden", "true");
  Object.assign(copy.style, {
    position: "fixed",
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    margin: "0",
    zIndex: "60",
    pointerEvents: "none",
    boxSizing: "border-box",
  });
  document.body.appendChild(copy);
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const travel = copy.animate(
    [
      { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` },
      { left: `${to.x}px`, top: `${to.y}px`, width: `${to.width}px`, height: `${to.height}px` },
    ],
    { duration: still ? 0 : TRAVEL_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" },
  );
  void travel.finished
    .then(
      () =>
        copy.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: still ? 0 : FADE_MS,
          delay: REST_MS,
          fill: "forwards",
        }).finished,
    )
    .catch(() => {})
    .finally(() => copy.remove());
  return copy;
}
