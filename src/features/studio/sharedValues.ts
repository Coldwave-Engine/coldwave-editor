/**
 * The picked thing's values as the engine sent them again, keeping what did not change: a part
 * whose fields are all as they were is the same object as before, and so is each field that is
 * as it was, and the whole list is the one held when nothing changed. What reads the values
 * then draws again only where a value changed: an Inspector edit redraws its own field and
 * part, not every part of the thing, and a read that changed nothing redraws nothing.
 */
import type { EngineComponentValues, EngineFieldValue } from "@/platform/ipc";
import { sameData } from "./settled";

/** Any other answer read again (the profile): the one held while it is the same data. */
export { kept } from "./settled";

const same = (a: EngineFieldValue, b: EngineFieldValue) =>
  a.name === b.name && JSON.stringify(a.value) === JSON.stringify(b.value);

export function sharedValues(
  held: readonly EngineComponentValues[],
  came: EngineComponentValues[],
): EngineComponentValues[] {
  let changed = held.length !== came.length;
  const parts = came.map((part, i) => {
    const was = held.find((p) => p.component === part.component);
    if (!was) {
      changed = true;
      return part;
    }
    if (held[i] !== was) changed = true;
    let partChanged = was.fields.length !== part.fields.length;
    // A field is matched by its name: an answer may list a part's fields in another order.
    const fields = part.fields.map((field, j) => {
      const old = was.fields[j]?.name === field.name ? was.fields[j] : was.fields.find((f) => f.name === field.name);
      if (old && same(old, field)) return old;
      partChanged = true;
      return field;
    });
    // The same fields, in any order, are the part held, shown as it was.
    if (!partChanged) return was;
    changed = true;
    return { ...part, fields };
  });
  return changed ? parts : (held as EngineComponentValues[]);
}

/**
 * The picked things' boxes read again, each one the same object as before when it did not
 * move, and the whole list the one held when none did: a read while the game stands, or while
 * a thing stands still, draws nothing again.
 */
export function sharedBoxes<B extends object>(held: readonly B[], came: B[]): B[] {
  let changed = held.length !== came.length;
  const boxes = came.map((box, i) => {
    const was = held[i];
    if (was && sameData(was, box)) return was;
    changed = true;
    return box;
  });
  return changed ? boxes : (held as B[]);
}
