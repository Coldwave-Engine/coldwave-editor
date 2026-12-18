/**
 * The letter on the tile of a connection that has no mark of its own in Settings › Connections
 * (`providerMarks.ts` has the ones the engine names): the engine gives no picture of a connection.
 */

/** The letter on the tile: the name's first letter or figure, upper case; "?" when it has none. */
export function initial(name: string): string {
  const first = [...name].find((ch) => /[\p{L}\p{N}]/u.test(ch));
  return first ? first.toLocaleUpperCase() : "?";
}
