/**
 * What draws each thing, by the parts the engine lists it with (`world.entities {with}`), read
 * with the things themselves: a thing's kind in Things and in Find is known from the first
 * paint and stays what it is. What is in the picture at a moment (`frame.in`) is not asked: a
 * thing off screen, hidden or behind the eye at that moment is still a picture, a text or a
 * solid (kinds that changed while a person looked).
 */
import { call, commands } from "@/platform/ipc";

/** The parts that draw, in the order a thing with more than one is named by. */
const FLAT = ["Tilemap", "Sprite", "Text", "Rect", "Shape", "Node"] as const;
/** A 3D world's: what the engine draws a thing of it by, its model, or its collider's solid. */
const SOLID = ["Mesh", "Collider"] as const;

/** The things that have a part, as the engine lists them; none when it cannot say. */
async function withPart(part: string): Promise<string[]> {
  try {
    const listed = JSON.parse(await call(commands.engineRead("world.entities", JSON.stringify({ with: [part] })))) as {
      entities?: { id?: unknown }[];
    };
    return (listed.entities ?? []).flatMap((e) => (typeof e.id === "string" ? [e.id] : []));
  } catch {
    return [];
  }
}

/** Every thing with a Camera, named or not, as the engine lists them. */
export const readCameras = () => withPart("Camera");

/** The drawing parts of each thing that has one, by id, in the order above. */
async function readDrawers(): Promise<Record<string, string[]>> {
  const parts = [...FLAT, ...SOLID];
  const lists = await Promise.all(parts.map(withPart));
  const drawers: Record<string, string[]> = {};
  lists.forEach((ids, i) => {
    for (const id of ids) (drawers[id] ??= []).push(parts[i]!);
  });
  return drawers;
}

/**
 * The drawing parts of each thing, from the list itself where the engine names each thing's
 * parts in it (r401: nothing more is asked, however many things there are); else asked by the
 * part, one list each.
 */
export async function drawersOf(
  things: readonly { id: string; parts?: string[] | null }[],
): Promise<Record<string, string[]>> {
  if (things.length === 0 || things.some((thing) => !thing.parts)) return things.length ? readDrawers() : {};
  const parts = [...FLAT, ...SOLID] as readonly string[];
  const drawers: Record<string, string[]> = {};
  for (const thing of things) {
    const drawn = parts.filter((part) => thing.parts!.includes(part));
    if (drawn.length) drawers[thing.id] = drawn;
  }
  return drawers;
}

/**
 * The part a thing is drawn by, as `frame.in` names it: its first flat part; in a 3D world its
 * model or its collider. A collider of a flat game draws nothing (a zone), so it is not one.
 */
export function drawerOf(parts: readonly string[] | undefined, solid: boolean): string | undefined {
  return parts?.find(
    (part) => (FLAT as readonly string[]).includes(part) || (solid && (SOLID as readonly string[]).includes(part)),
  );
}
