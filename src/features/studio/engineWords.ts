/**
 * Sentences the engine writes in its own words (r185's reasons a test can be placed only in a
 * stretch), said in the language chosen. Only a sentence known word for word is said otherwise,
 * so what is shown is still exactly what the engine said; any other is shown as it came.
 */
import type { tx as Tx } from "@/platform/i18n";

const KNOWN: Record<string, (tx: typeof Tx) => string> = {
  "No earlier game is kept to play beside this one: nothing was accepted and the folder is not a repository.": (tx) =>
    tx("No earlier game is kept to play beside this one: nothing was accepted and the folder is not a repository."),
  "The game's files are as they were accepted or committed, so the earlier game is this one: what changed is the engine or a file read from outside the game's folder.":
    (tx) =>
      tx(
        "The game's files are as they were accepted or committed, so the earlier game is this one: what changed is the engine or a file read from outside the game's folder.",
      ),
};

/**
 * The engine a run was recorded with and the one that played it now, when the engine says the
 * run was written by another ("r294" and "r375"); null when it does not.
 */
export function enginesSaid(said: string): { was: string; now: string } | null {
  const found = /written by engine \S+ (r\d+) and this is \S+ (r\d+)/.exec(said);
  return found ? { was: found[1]!, now: found[2]! } : null;
}

/** What the engine said, in the language chosen when the sentence is known. */
export function engineSaid(said: string, tx: typeof Tx): string {
  return Object.hasOwn(KNOWN, said) ? KNOWN[said]!(tx) : said;
}
