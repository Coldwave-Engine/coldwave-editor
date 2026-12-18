/**
 * The keys of a place: the one reading of them. The keys list ("Keys of the editor") draws
 * its rows and its head's count from here, and Find anything's row of that name says the same
 * count from here, for the place Find was opened from. One name, one count.
 *
 * A row is an action offered in the place (its `when` holds there) that a person can read:
 * one with a sentence, or one of the picture's switches (Grid, Snap to the tiles, Bodies and
 * zones, The camera's frame) once it has a key, under its setting's name, as Find lists it.
 */
import { isActionEnabled, type Action } from "@/platform/actions";
import type { ContextKeys } from "@/platform/context";
import type { tx as Tx } from "@/platform/i18n";
import { bindingsFor, useKeymap } from "@/platform/keymap";
import { FIND_SWITCHES } from "./findSwitches";

export type Listed = Action & { sentence?: string | false };

export interface KeyRow {
  id: string;
  /** What the row says: the action's sentence, or a switch's setting name. */
  sentence: string;
  /** Its keys in the keymap in use, a person's own rebinding included. */
  keys: string[];
}

export interface PlaceKeys {
  /** Those with keys first, then by what they say. */
  rows: KeyRow[];
  /** How many keys the rows hold: the count the list's head and Find's row both say. */
  keys: number;
  /** How many of the rows' actions have keys the person set themselves. */
  yours: number;
}

/** The keys of the place whose context is `context`. */
export function keysOfPlace(actions: Iterable<Listed>, context: ContextKeys): PlaceKeys {
  const switches = new Map(FIND_SWITCHES.map((s) => [s.action, s.title]));
  const rows = [...actions]
    .filter((a) => a.id.startsWith("studio.") && !a.hidden)
    // Offered in the place, as Find offers it.
    .filter((a) => isActionEnabled(a, context))
    .flatMap((a): KeyRow[] => {
      const keys = bindingsFor(a.id);
      const name = switches.get(a.id);
      // A switch is a setting, not a sentence: it is a row only while a key turns it.
      if (name !== undefined) return keys.length ? [{ id: a.id, sentence: name, keys }] : [];
      return typeof a.sentence === "string" ? [{ id: a.id, sentence: a.sentence, keys }] : [];
    })
    .sort((a, b) => Number(b.keys.length > 0) - Number(a.keys.length > 0) || a.sentence.localeCompare(b.sentence));
  const { overrides } = useKeymap.getState();
  return {
    rows,
    keys: rows.reduce((n, r) => n + r.keys.length, 0),
    yours: rows.filter((r) => overrides[r.id] !== undefined).length,
  };
}

/** The count as the list's head says it: "1 key", "32 keys". */
export function keysCount(tx: typeof Tx, place: PlaceKeys): string {
  const editorKeys = place.keys;
  return editorKeys === 1 ? tx("1 key") : tx`${editorKeys} keys`;
}

/** The count as Find's row says it: the head's, and how many are the person's own when some are. */
export function keysCountInFind(tx: typeof Tx, place: PlaceKeys): string {
  const { keys: editorKeys, yours } = place;
  return yours && editorKeys !== 1 ? tx`${editorKeys} keys, ${yours} of them yours` : keysCount(tx, place);
}
