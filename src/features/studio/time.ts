/** The game's time as people read it. */

/** Steps the engine runs in a second of the game. */
export const STEPS_PER_SECOND = 60;

/** A step as time of the game: `0:30.9`. */
export function clock(step: number): string {
  const tenths = Math.floor((step * 10) / STEPS_PER_SECOND);
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${minutes}:${String(seconds).padStart(2, "0")}.${tenths % 10}`;
}

/** A count as people read it, its digits grouped in threes: 14,212. */
export function grouped(count: number): string {
  return count.toLocaleString("en-US");
}
