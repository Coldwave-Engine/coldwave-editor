/**
 * Where a thing is drawn is the engine's to say: the box around all it draws (a picture at
 * its own size, a line of words, a laid-out node, a thing with a pivot or a scale), upright
 * around what is turned. Outlines, handles and the band are placed with these; the editor
 * works none out from a thing's parts.
 */
import { call, commands, type EngineBox } from "@/platform/ipc";
import { afterList } from "./listPages";
import type { EntityBox, Size } from "./model";

/**
 * A thing's box as drawn, whether it covers nearly all the frame (a backdrop, a shade), and
 * what draws its part in front (`Sprite`, `Rect`, `Text`, `Tilemap`) on which layer. A thing
 * of a 3D world is there by its `Collider`, else by its `Mesh`: its box is the one the camera
 * projects its bounds to (`projected`), cut here at the picture's edges.
 */
export interface DrawnBox extends EntityBox {
  fills: boolean;
  kind?: string;
  layer?: number;
  projected?: true;
}

/** What the engine says a thing of a 3D world is in the picture by. */
const SOLID = ["Collider", "Mesh"];

/**
 * Whether a box is of a 3D thing with a collider: its mark on the picture is that collider's
 * own outline (`PictureSolids`), not the upright box around it.
 */
export const outlinedByCollider = (box: EntityBox | DrawnBox): boolean =>
  "projected" in box && box.projected === true && box.kind === "Collider";

/**
 * A projected box as the picture can show it. One that passes the camera (the ground under it)
 * is told many times wider than the picture: it is cut at the picture's edges, and counted as
 * filling it, so a band drawn round things does not take it. None when it is wholly past them.
 */
function cut(box: DrawnBox, frame: Size): DrawnBox | null {
  const [left, right] = [Math.max(0, box.x - box.w / 2), Math.min(frame.width, box.x + box.w / 2)];
  const [low, high] = [Math.max(0, box.y - box.h / 2), Math.min(frame.height, box.y + box.h / 2)];
  if (right <= left || high <= low) return null;
  const passes = box.w > frame.width || box.h > frame.height;
  return {
    ...box,
    x: (left + right) / 2,
    y: (low + high) / 2,
    w: right - left,
    h: high - low,
    fills: box.fills || passes,
    projected: true,
  };
}

/**
 * Every thing that draws something touching a band of the frame (frame units, y up: two
 * opposite corners; the whole frame when none are given), the one in front first. Nothing
 * from an engine that does not say where things are drawn.
 */
export async function drawnIn(frame: Size, x0 = 0, y0 = 0, x1 = frame.width, y1 = frame.height): Promise<DrawnBox[]> {
  // The engine counts whole pixels from the frame's top-left corner.
  const within = (at: number, most: number) => Math.max(0, Math.min(most, at));
  const left = within(Math.floor(Math.min(x0, x1)), frame.width - 1);
  const top = within(Math.floor(frame.height - Math.max(y0, y1)), frame.height - 1);
  const right = within(Math.ceil(Math.max(x0, x1)), frame.width);
  const low = within(Math.ceil(frame.height - Math.min(y0, y1)), frame.height);
  // After the list of things: asked while its pages are read, the rest of them wait for the answer.
  await afterList();
  const said = await call(
    commands.engineBoxes(left, top, Math.max(1, right - left), Math.max(1, low - top), null, null),
  );
  return placed(said ?? [], frame);
}

/**
 * Where the given things are drawn (a picked thing's outline and handles, a held script's thing,
 * a thing parting, the one a press would pick): the one place the editor asks for a few things'
 * boxes. The engine is asked for those things alone, which costs it what they draw and not what
 * the world does (`frame.in`'s `entities`), so it is asked at once, even while the list is read.
 * An engine that cannot be asked so says null, and the whole picture is asked after the list and
 * kept to the things named, as before it could.
 */
export async function boxesOfThings(frame: Size, ids: readonly string[]): Promise<DrawnBox[]> {
  if (!ids.length) return [];
  const few = await call(commands.engineBoxes(0, 0, frame.width, frame.height, null, [...ids]));
  const boxes = few ? placed(few, frame) : await drawnIn(frame);
  return boxes.filter((b) => ids.includes(b.id));
}

/** The engine's boxes (pixels from the top-left corner) as the frame places them, a 3D thing's cut at its edges. */
function placed(said: readonly EngineBox[], frame: Size): DrawnBox[] {
  return said.flatMap(({ entity, x, y, w, h, fills, kind, layer }): DrawnBox[] => {
    if (x === null || y === null || w === null || h === null) return [];
    const box = { id: entity, x: x + w / 2, y: frame.height - y - h / 2, w, h, fills, kind, layer };
    if (!SOLID.includes(kind)) return [box];
    const seen = cut(box, frame);
    return seen ? [seen] : [];
  });
}
