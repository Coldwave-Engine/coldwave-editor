/**
 * The picture that travels when a game is opened from the landing (home frame 4, "Half way"):
 * where the pressed card's picture stood, and the picture, kept until the editor's picture is
 * there to arrive in (features/studio/arrival.ts). Neither side knows the other's parts.
 */

export interface Departure {
  /** The source, used to lift its picture out of the held window. */
  element: Element;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The picture as the card drew it; null when it had none to give. */
  src: string | null;
  /** When it left, in `performance.now()`'s time. */
  at: number;
}

let departure: Departure | null = null;
const waiting = new Set<() => void>();

/** The picture in `from` (a card's well) leaves for the editor. */
export function departFrom(from: Element | null): void {
  if (!from) return;
  const at = from.getBoundingClientRect();
  if (!at.width || !at.height) return;
  const img = from.querySelector("img");
  let src: string | null = img?.currentSrc || img?.src || null;
  const canvas = from.querySelector("canvas");
  if (!src && canvas) {
    try {
      src = canvas.toDataURL();
    } catch {
      src = null;
    }
  }
  departure = { element: from, x: at.x, y: at.y, width: at.width, height: at.height, src, at: performance.now() };
  for (const told of waiting) told();
}

/** The picture on its way, if it left within `within` ms; taken, so it arrives once. */
export function takeDeparture(within: number): Departure | null {
  const leaving = departure;
  departure = null;
  return leaving && performance.now() - leaving.at <= within ? leaving : null;
}

/** Told each time a picture leaves. */
export function onDeparture(told: () => void): () => void {
  waiting.add(told);
  return () => waiting.delete(told);
}

/** An opening was cancelled or failed; the last frame must no longer cover its explanation. */
export function cancelDeparture(): void {
  departure = null;
  for (const told of waiting) told();
}
