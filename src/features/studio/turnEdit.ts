/**
 * Setting a 3D thing's turn by one of its angles: the four numbers the engine keeps of it
 * are worked out again from the three angles, written to the running game together, and kept
 * like any value set by hand (written where the thing is written, and one step to undo, the
 * four of them together). What the engine refuses stays said beside the row.
 */
import { call, commands, type EngineValue } from "@/platform/ipc";
import { errorText } from "./model";
import { TURN_FIELDS } from "./partRows";
import { turnOf, type Quat } from "./project3d";
import { setFields, useStudio } from "./store";
import { withAngle, type Angles } from "./turn3d";
import { noteTweak } from "./tweaks";

/** The field a refusal of a turn is said under, as `refused` of the store names fields. */
export const TURN_KEY = "Transform.turn";

/** The picked thing's turn as the game has it now; null for a thing with none (a 2D game's). */
export function turnNow(): Quat | null {
  const fields = useStudio.getState().values.find((c) => c.component === "Transform")?.fields;
  const [x, y, z, w] = TURN_FIELDS.map((name) => {
    const value = fields?.find((f) => f.name === name)?.value;
    return value?.kind === "number" ? value.value : null;
  });
  return turnOf(x ?? null, y ?? null, z ?? null, w ?? null);
}

let gestures = 0;

/**
 * Writes the picked thing's turn: of the four numbers, the ones that differ from `from`, one
 * after the other, and the game is read and drawn again once. Not half a turn: when the engine
 * refuses one, what was written before it goes back, and its words stay said beside the Turn
 * row. True when the turn is now `next`.
 */
export async function writeTurn(entity: string, from: Quat, next: Quat): Promise<boolean> {
  const done: { field: string; before: EngineValue }[] = [];
  let refused: string | null = null;
  // One after the other: the engine takes each as it comes, and the four stand together after the last.
  for (const [i, field] of TURN_FIELDS.entries()) {
    if (next[i] === from[i]) continue;
    try {
      // oxlint-disable-next-line no-await-in-loop -- the engine takes these writes one at a time, in order, and the first refusal stops the rest
      await call(commands.engineSet(entity, "Transform", field, { kind: "number", value: next[i]! }));
      done.push({ field, before: { kind: "number", value: from[i]! } });
    } catch (e) {
      refused = errorText(e);
      break;
    }
  }
  if (useStudio.getState().selection !== entity) return false;
  if (refused !== null)
    for (const was of done)
      // oxlint-disable-next-line no-await-in-loop -- the fields go back one at a time, in the order they were written
      await call(commands.engineSet(entity, "Transform", was.field, was.before)).catch(() => null);
  // The values are read again and the standing game drawn again, once.
  await setFields([]);
  useStudio.setState({ refused: refused === null ? null : { field: TURN_KEY, message: refused } });
  return refused === null;
}

/**
 * A turn set by hand is kept like any value: the numbers that changed, one step to undo
 * together. Each goes with the whole turn, so a scene that writes it in degrees keeps them.
 */
export function noteTurn(from: Quat, next: Quat): void {
  const gesture = `turn ${++gestures}`;
  for (const [i, field] of TURN_FIELDS.entries()) {
    if (next[i] === from[i]) continue;
    noteTweak(
      "Transform",
      field,
      { kind: "number", value: next[i]! },
      { kind: "number", value: from[i]! },
      undefined,
      gesture,
      next,
    );
  }
}

/** Sets one angle of the picked thing's turn, in degrees; the other two stay as they are. */
export async function setAngle(axis: keyof Angles, degrees: number): Promise<void> {
  const entity = useStudio.getState().selection;
  const turn = turnNow();
  if (!entity || !turn || !Number.isFinite(degrees)) return;
  const next = withAngle(turn, axis, degrees);
  if (next === turn) return;
  if (await writeTurn(entity, turn, next)) noteTurn(turn, next);
}
