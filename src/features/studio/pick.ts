/**
 * A press on the picture picks what is seen there. The engine says what is drawn at the
 * pixel, the one in front first and whatever fills the frame last, and where each thing is
 * drawn; the editor does no hit-testing and works out no box of its own for things that are
 * drawn. Things that draw nothing (a trigger, a spawn point, a wholly transparent shade) are
 * in the picture only while "Unseen" is on: then each is marked where it stands, which the
 * editor reads through the camera, and a press reaches them after everything drawn.
 */
import { create } from "zustand";
import { call, commands, type EngineComponentValues } from "@/platform/ipc";
import { boxOnFrame, cameraView, type EntityBox, type Size, type View } from "./model";
import { executeAction } from "@/platform/actions";
import { drawnIn, type DrawnBox } from "./boxes";
import { is3D } from "./space";
import { boxesOf, picked, selectEntities, selectEntity, togglePicked, useStudio } from "./store";

interface PickState {
  /** The box of what a press where the pointer is would pick, on the frame; none when it has none. */
  hover: DrawnBox | EntityBox | null;
  /** Where on the frame the pointer was when that was asked (frame units, y up). */
  near: { x: number; y: number } | null;
  /** Things that draw nothing are outlined in the picture, and a press reaches them. */
  unseen: boolean;
  /** Where each stands on the frame, as the game stands: a mark, as large as its collider when it has one. */
  hidden: EntityBox[];
  /** A field of the picked thing that waits for a press: the thing pressed is written into it by name. */
  link: { entity: string; component: string; field: string } | null;
  /**
   * Where in the world the last press landed on the thing it picked: a 3D game's engine says
   * the point its ray met, at the step the game stood at. None in a 2D game, from an engine
   * that says none, and once another thing is picked.
   */
  landed: { entity: string; point: [number, number, number]; step: number } | null;
}

export const usePick = create<PickState>(() => ({
  hover: null,
  near: null,
  unseen: false,
  hidden: [],
  link: null,
  landed: null,
}));

/** A second press within this many frame units of the last goes one deeper. */
const SAME_SPOT = 3;
/** The size a thing that draws nothing and has no collider is marked at, in the game's units. */
const MARK = 12;

/** Where the last press was, and what it found there. */
let last: { x: number; y: number; order: string[] } | null = null;
/** The newest ask for an outline under the pointer: an older answer is let go. */
let asking = 0;

/**
 * What a press picks: the first of what is there, or, pressed again at the same spot with
 * one of them picked, the next one down, round to the first again.
 */
export function nextPick(order: readonly string[], picked: string | null, again: boolean): string | null {
  const at = again && picked !== null ? order.indexOf(picked) : -1;
  return order[(at + 1) % Math.max(1, order.length)] ?? null;
}

const number = (values: EngineComponentValues[], component: string, field: string): number | null => {
  const value = values.find((c) => c.component === component)?.fields.find((f) => f.name === field)?.value;
  return value && (value.kind === "number" || value.kind === "int") ? value.value : null;
};

/** The parts a thing is drawn with. */
const DRAWS = ["Sprite", "Rect", "Tilemap", "Text"];

/**
 * The mark of a thing that draws nothing, on the frame: one that has a place and no part
 * that draws, or one made wholly transparent. It is as large as its collider (the engine's
 * `Collider`: `w` by `h`, and `w` across for a circle), else a small square; what it would
 * draw is no part of it. Null for a thing that is drawn, one with no place, the camera, a
 * node of the interface, which is laid out and not placed, and a thing of a 3D game.
 */
export function hiddenBox(
  id: string,
  values: EngineComponentValues[],
  view: View | null,
  frame: Size,
): EntityBox | null {
  const has = (component: string) => values.some((c) => c.component === component);
  if (DRAWS.some(has) && number(values, "Opacity", "alpha") !== 0) return null;
  const [x, y] = [number(values, "Transform", "x"), number(values, "Transform", "y")];
  if (x === null || y === null || has("Camera") || has("Node")) return null;
  // A place with depth is a 3D game's: where it is on the picture is the camera's to say, not x and y.
  if (number(values, "Transform", "z") !== null) return null;
  const shape = values.find((c) => c.component === "Collider")?.fields.find((f) => f.name === "shape")?.value;
  const w = number(values, "Collider", "w") || MARK;
  const h = (shape?.value === "circle" ? w : number(values, "Collider", "h")) || MARK;
  // Under `Screen` it is placed on the frame, and the camera does not move it.
  return boxOnFrame({ id, x, y, w, h }, has("Screen") ? null : view, frame);
}

async function readHidden(frame: Size): Promise<EntityBox[]> {
  const entities = useStudio.getState().entities;
  const all = await Promise.all(entities.map((e) => call(commands.engineEntity(e.id)).catch(() => null)));
  let view: View | null = null;
  for (const values of all) if (!view && values) view = cameraView(values);
  return all.flatMap((values, i) => {
    const box = values && hiddenBox(entities[i]!.id, values, view, frame);
    return box ? [box] : [];
  });
}

const touches = (b: EntityBox, left: number, right: number, low: number, high: number) =>
  b.x + b.w / 2 >= left && b.x - b.w / 2 <= right && b.y + b.h / 2 >= low && b.y - b.h / 2 <= high;

/** The marks of what draws nothing at a point of the frame, the smallest first. */
function marksAt(x: number, y: number): string[] {
  const at = usePick.getState().hidden.filter((b) => touches(b, x, x, y, y));
  return at.sort((a, b) => a.w * a.h - b.w * b.h).map((b) => b.id);
}

/** The pixel of a point of the frame (frame units, y up), counted from the picture's top-left corner. */
const pixelOf = (x: number, y: number, picture: Size): [number, number] => [
  Math.max(0, Math.min(picture.width - 1, Math.round(x))),
  Math.max(0, Math.min(picture.height - 1, Math.round(picture.height - y))),
];

/**
 * Where a press at a point of the frame met `entity` in the world: the engine's own answer
 * for that pixel (`frame.at`), which in a 3D game says the point for each thing its ray meets.
 */
async function landedOn(x: number, y: number, entity: string | null): Promise<PickState["landed"]> {
  const { picture, components, step } = useStudio.getState();
  if (!entity || !picture || !is3D(components)) return null;
  const [px, py] = pixelOf(x, y, picture);
  const said = await call(commands.engineRead("frame.at", JSON.stringify({ x: px, y: py }))).catch(() => null);
  if (!said) return null;
  const hits: unknown = (JSON.parse(said) as { hits?: unknown }).hits;
  const hit = (Array.isArray(hits) ? hits : []).find((h: { entity?: unknown }) => h?.entity === entity) as
    | { point?: unknown }
    | undefined;
  const point = hit?.point;
  const three = Array.isArray(point) && point.length === 3 && point.every((n) => typeof n === "number");
  return three ? { entity, point: point as [number, number, number], step } : null;
}

/** Where the last press landed on `entity`, while the game stands at the step it was pressed at. */
export function useLanded(entity: string | null | undefined): [number, number, number] | null {
  const landed = usePick((s) => s.landed);
  const step = useStudio((s) => s.step);
  return landed && landed.entity === entity && landed.step === step ? landed.point : null;
}

/**
 * The things at a point of the frame in the order presses go through them (frame units, y
 * up). Null when the engine cannot say what is drawn there: nothing is picked then.
 */
async function orderAt(x: number, y: number): Promise<string[] | null> {
  const { phase, picture, project } = useStudio.getState();
  if (phase !== "ready" || !picture) return null;
  const [px, py] = pixelOf(x, y, picture);
  const drawn = await call(commands.enginePick(px, py, picture.width, picture.height, null));
  const now = useStudio.getState();
  if (!drawn || now.project !== project || now.phase !== "ready") return null;
  const order = drawn.map((hit) => hit.entity);
  // What draws nothing comes after everything drawn.
  return usePick.getState().unseen ? [...order, ...marksAt(x, y).filter((id) => !order.includes(id))] : order;
}

/**
 * Picks what is seen at a point of the frame; nothing there clears the selection. Pressed
 * again at the same spot it goes one deeper. With `add`, the thing joins the picked ones
 * (or leaves them) and nothing there changes nothing.
 */
export async function pickAt(x: number, y: number, add = false): Promise<void> {
  const order = await orderAt(x, y);
  if (!order) return;
  const { link } = usePick.getState();
  if (link && !add) return void (await linkTo(link, linked(order, link.entity)));
  const again = last !== null && Math.hypot(last.x - x, last.y - y) <= SAME_SPOT;
  last = { x, y, order };
  const hit = nextPick(order, useStudio.getState().selection, again && !add);
  if (!add) selectEntity(hit);
  else if (hit) togglePicked(hit);
  const landed = add ? null : await landedOn(x, y, hit).catch(() => null);
  if (useStudio.getState().selection === (landed?.entity ?? null) || !landed) usePick.setState({ landed });
  // The pointer is still there: what the next press takes is outlined now, not at its next move.
  await outline(order, ++asking, true, { x, y });
}

/** The pointer is over a point of the frame, or (`null`) has left it: what a press would pick is outlined. */
export async function hoverAt(at: { x: number; y: number } | null): Promise<void> {
  const mine = ++asking;
  if (!at || useStudio.getState().playing) {
    if (usePick.getState().hover) usePick.setState({ hover: null });
    return;
  }
  const order = await orderAt(at.x, at.y).catch(() => null);
  if (mine !== asking) return;
  const again = last !== null && Math.hypot(last.x - at.x, last.y - at.y) <= SAME_SPOT;
  await outline(order ?? [], mine, again, at);
}

/** Outlines what the next press takes from `order`; `again`: that press would be one at the last spot. */
async function outline(
  order: readonly string[],
  mine: number,
  again = true,
  near: PickState["near"] = null,
): Promise<void> {
  const { selection, playing } = useStudio.getState();
  const { link } = usePick.getState();
  const would = playing ? null : link ? linked(order, link.entity) : nextPick(order, selection, again);
  // The picked thing is outlined already.
  if (!would || would === selection) return usePick.setState({ hover: null });
  const box =
    usePick.getState().hidden.find((b) => b.id === would) ?? (await boxesOf([would]).catch(() => []))[0] ?? null;
  if (mine === asking) usePick.setState({ hover: useStudio.getState().selection === would ? null : box, near });
}

/**
 * Picks every thing drawn in a band of the frame (two opposite corners, frame units), and
 * with Unseen on the marks it touches. What fills the frame (a backdrop, a shade, the room's
 * tiles) is not taken: a band is drawn round things, and a press reaches those. With `add`,
 * they join the picked ones.
 */
export async function pickIn(x0: number, y0: number, x1: number, y1: number, add = false): Promise<void> {
  const { phase, picture, project } = useStudio.getState();
  if (phase !== "ready" || !picture) return;
  const drawn = await drawnIn(picture, x0, y0, x1, y1);
  const now = useStudio.getState();
  if (now.project !== project || now.phase !== "ready") return;
  const [left, right, low, high] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
  const marks = usePick.getState().hidden.filter((b) => touches(b, left, right, low, high));
  const inside = [...drawn.filter((b) => !b.fills), ...marks].map((b) => b.id);
  selectEntities([...new Set(add ? [...picked(), ...inside] : inside)]);
}

/** What a press names for a field that waits: the first thing there with a name, the field's own thing apart. */
function linked(order: readonly string[], self: string): string | null {
  const named = new Map(useStudio.getState().entities.map((e) => [e.id, e.name]));
  return order.find((id) => id !== self && named.get(id)) ?? null;
}

/** Writes the name of the thing pressed into the field that waited; a press on nothing with a name leaves it waiting. */
async function linkTo(link: NonNullable<PickState["link"]>, target: string | null): Promise<void> {
  const name = useStudio.getState().entities.find((e) => e.id === target)?.name;
  if (!name || useStudio.getState().selection !== link.entity) return;
  usePick.setState({ link: null, hover: null });
  const value = { kind: "text", value: name };
  // As a value typed and kept at once: live in the game and one step in the scene file.
  await executeAction("studio.setField", { component: link.component, field: link.field, value, now: true });
}

/**
 * A field of the picked thing that names another waits for a press on the picture, which
 * fills it; asked again for the same field, or for none, it stops waiting.
 */
export function linkField(component?: string, field?: string) {
  const { selection, phase } = useStudio.getState();
  const was = usePick.getState().link;
  const same = was && was.component === component && was.field === field && was.entity === selection;
  const link =
    !same && selection && phase === "ready" && component && field ? { entity: selection, component, field } : null;
  usePick.setState({ link, hover: null });
}

/** Shows or hides the things that draw nothing. */
export async function showUnseen(on: boolean): Promise<void> {
  const { picture, phase } = useStudio.getState();
  if (!on || phase !== "ready" || !picture) return usePick.setState({ unseen: on, hidden: [] });
  usePick.setState({ unseen: true, hidden: await readHidden(picture).catch(() => []) });
}

/** The same things, in the same order, by their ids. */
const sameThings = (a: readonly { id: string }[], b: readonly { id: string }[]) =>
  a === b || (a.length === b.length && a.every((e, i) => e.id === b[i]!.id));

/** While the unseen are shown, their outlines follow the game: read again when it has moved. */
export function installPick(): () => void {
  return useStudio.subscribe((s, was) => {
    if (s.phase !== "ready" || s.project !== was.project) {
      last = null;
      if (usePick.getState().unseen || usePick.getState().hover || usePick.getState().landed)
        usePick.setState({ unseen: false, hidden: [], hover: null, landed: null });
      if (usePick.getState().link) usePick.setState({ link: null });
      return;
    }
    // The field that waited was the picked thing's: with another picked, nothing waits.
    if (s.selection !== was.selection && usePick.getState().link) usePick.setState({ link: null, hover: null });
    // The place a press landed is that thing's (and of the step it was pressed at: `useLanded`).
    const { landed } = usePick.getState();
    if (landed && landed.entity !== s.selection) usePick.setState({ landed: null });
    // The game moved, or things came or went: the list read again with the same things (after a
    // press reads what is picked) is no move, and a press again at the spot still takes the next.
    if (s.step !== was.step || !sameThings(s.entities, was.entities)) {
      last = null;
      if (usePick.getState().hover) usePick.setState({ hover: null });
      if (usePick.getState().unseen && !s.playing) void showUnseen(true);
    }
  });
}

/** Test helper. */
export function resetPick() {
  last = null;
  asking = 0;
  usePick.setState({ hover: null, near: null, unseen: false, hidden: [], link: null, landed: null });
}
