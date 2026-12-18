/**
 * How each hand of the Party looks wherever it is drawn (its chip, its tag on a thing, its copy
 * in the grid): its colour, its state in the Party's words, its conversation. One answer for
 * them all, from the Party's rows (PartyPresence.tsx's usePresence) and the hands' tones.
 */
import type { EngineCopy } from "@/bindings";
import type { PartyRow, PartyState } from "./party";

export interface HandLook {
  tone: string | null;
  state: PartyState;
  task: string | null;
  who: string;
}

/** The look of every hand that is in the game, by the engine's number for it. */
export function looksOf(rows: readonly PartyRow[], tone: ReadonlyMap<number, string>): Map<number, HandLook> {
  const looks = new Map<number, HandLook>();
  for (const row of rows)
    if (row.hand !== null)
      looks.set(row.hand, { tone: tone.get(row.hand) ?? null, state: row.state, task: row.task, who: row.who });
  return looks;
}

/**
 * The things a copy's change is about, by name: the parts it says it changes
 * ("bat.Transform.y" is bat; "state:bat.luau" and "entities" name no thing).
 */
export function copyThings(copy: Pick<EngineCopy, "says">): string[] {
  const names = new Set<string>();
  for (const part of copy.says ?? []) {
    if (part.includes(":") || !part.includes(".")) continue;
    const name = part.split(".")[0]!;
    if (name) names.add(name);
  }
  return [...names];
}
