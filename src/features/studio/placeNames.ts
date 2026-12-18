/**
 * The names "The editor's own speed" gives the places parts are drawn again at. The count
 * (src-tauri/src/measure_probe.js) names a place by its first element's test id and its part's
 * label, never by the function's name: the production build renames every function (`ve`, `Ve`),
 * and keeping the names would ship the whole table of them. So the few parts that draw again most
 * carry a short label of their own, set here, which the build keeps as it is.
 *
 *     placed({ Clock, Time, Keys, Last });
 *
 * labels each part by the name it is written under; only the names below are taken.
 */

/** Each place a person knows, and the test ids and labels found there. */
export const PLACES = {
  view: ["studio-surface", "Stage", "GameSurround", "PictureCamera", "PictureEye"],
  timeline: ["Time", "Last", "Clock", "Keys", "CostLane", "CostLabel", "InputLane", "EventsLane", "EditsLine"],
  things: ["ThingsList", "SceneView"],
  inspector: ["ThingValues", "Field", "PairRow", "FlatParts"],
  foot: ["studio-stats", "Stats"],
  card: ["studio-game-card"],
} as const;

export type Place = keyof typeof PLACES;
type Word = (typeof PLACES)[Place][number];
/** A label a part may carry: a word of a place that is not a test id. */
export type Label = Exclude<Word, `studio-${string}`>;

/** Labels each part by the name it is passed under. */
export function placed(parts: Partial<Record<Label, object>>): void {
  for (const [label, part] of Object.entries(parts)) (part as { displayName?: string }).displayName = label;
}

/**
 * The place a counted name (its test id, then its label) is in; null when none. The label says
 * more than the test id above it: the timeline is drawn inside the game's view (`studio-surface Time`).
 */
export function placeOf(code: string): Place | null {
  for (const word of code.split(" ").reverse())
    for (const place of Object.keys(PLACES) as Place[])
      if ((PLACES[place] as readonly string[]).includes(word)) return place;
  return null;
}
