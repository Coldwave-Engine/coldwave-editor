/**
 * A map to paint where a scene has none: made the way a person would make it by hand (a
 * thing, its Tilemap part, its values, each written to the scene file), then painted.
 */
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { call, commands, type EngineValue } from "@/platform/ipc";
import { loadLibrary, useLibrary } from "./library";
import { addThing } from "./newThing";
import { pickTile, startPaint } from "./paint";
import { setFields, useStudio } from "./store";
import { is3D } from "./space";
import { groupSteps, moveStep, stepsSince, useTrial } from "./trial";
import { noteTweak, writeTweaks } from "./tweaks";

const text = (value: string): EngineValue => ({ kind: "text", value });

/** Waits, a frame at a time and at most `ms`, until `done` holds. */
async function until(done: () => boolean, ms = 4000): Promise<boolean> {
  const by = Date.now() + ms;
  while (!done()) {
    if (Date.now() > by) return false;
    // oxlint-disable-next-line no-await-in-loop -- a poll: waits between checks until the condition holds or time runs out
    await new Promise((go) => setTimeout(go, 16));
  }
  return true;
}

/**
 * A map to paint in a scene that has none: a thing named "tiles" at the frame's corner with a
 * Tilemap cut from the game's tileset (else its first picture), as many cells as fill the
 * frame, all empty; then it is painted with the sheet's first tile. Made the way a person
 * would make it by hand: the thing, its part, its values, each written to the scene file.
 */
export async function newMap(): Promise<void> {
  const { phase, picture, project, components } = useStudio.getState();
  if (phase !== "ready" || !picture || !project || is3D(components)) return;
  await loadLibrary();
  const { files, kinds } = useLibrary.getState();
  const pictures = (files ?? []).filter(
    (f) => kinds[f.path] === "tileset" || kinds[f.path] === "picture" || kinds[f.path] === "sheet",
  );
  const sheet =
    pictures.find((f) => kinds[f.path] === "tileset") ?? pictures.find((f) => /tile/i.test(f.name)) ?? pictures[0];
  if (!sheet) {
    useTrial.setState({ problem: tx("A map is cut from a picture: bring one in first") });
    return;
  }
  const had = new Set(useStudio.getState().entities.map((e) => e.id));
  // The gesture is one step to undo: the steps it makes, counted from how many Undo reaches now.
  const top = async () => (await call(commands.engineSteps()).catch(() => null))?.undo ?? null;
  const from = await top();
  // A write refused part way: what was made goes back, and the engine's words stay said.
  const back = async () => {
    const to = await top();
    if (from === null || to === null) return;
    const words = useTrial.getState().problem;
    // oxlint-disable-next-line no-await-in-loop -- undoes the steps one at a time, newest first, as the game's history requires
    for (let n = to; n > from; n--) await moveStep("undo", true);
    if (words) useTrial.setState({ problem: words });
  };
  await addThing(null, { x: 0, y: 0 }, "tiles");
  const made = () => useStudio.getState().entities.find((e) => !had.has(e.id))?.id ?? null;
  if (!(await until(() => made() !== null && useStudio.getState().selection === made()))) return back();
  await executeAction("studio.part.add", "Tilemap");
  if (!(await until(() => useStudio.getState().values.some((c) => c.component === "Tilemap")))) return back();
  const entity = useStudio.getState().selection;
  if (!entity) return back();
  const across = Math.ceil(picture.width / 16);
  const down = Math.ceil(picture.height / 16);
  const rows = `${Array.from({ length: down }, () => ".".repeat(across)).join("\n")}\n`;
  const writes: [string, EngineValue][] = [
    ["image", text(sheet.path)],
    ["tile", { kind: "int", value: 16 }],
    ["rows", text(rows)],
  ];
  if (!(await setFields(writes.map(([field, value]) => ({ entity, component: "Tilemap", field, value })))))
    return back();
  for (const [field, value] of writes) noteTweak("Tilemap", field, value, null, entity);
  await writeTweaks();
  await startPaint(entity);
  // The sheet's first tile in hand: its character is written into the legend, part of the gesture.
  await pickTile(0);
  if (from !== null) groupSteps(await stepsSince(from));
}

/**
 * A sprite of one cell of a sheet, made where it is let go: the thing with the sheet's
 * picture, then the cell it shows, as the game would draw it. One gesture, one step to undo;
 * the cell refused takes the thing back again and says the engine's words.
 */
export async function addSheetThing(
  image: string,
  at: { x: number; y: number },
  cell: { x: number; y: number; w: number; h: number },
): Promise<void> {
  const top = async () => (await call(commands.engineSteps()).catch(() => null))?.undo ?? null;
  const from = await top();
  const had = new Set(useStudio.getState().entities.map((e) => e.id));
  await addThing(image, at);
  const made = () => useStudio.getState().entities.find((e) => !had.has(e.id))?.id ?? null;
  const back = async () => {
    const to = await top();
    const words = useTrial.getState().problem;
    // oxlint-disable-next-line no-await-in-loop -- undoes the steps one at a time, newest first, as the game's history requires
    if (from !== null && to !== null) for (let n = to; n > from; n--) await moveStep("undo", true);
    if (words) useTrial.setState({ problem: words });
  };
  if (!(await until(() => made() !== null && useStudio.getState().selection === made()))) return back();
  const entity = useStudio.getState().selection!;
  const writes: [string, EngineValue][] = [
    ["src_x", { kind: "int", value: cell.x }],
    ["src_y", { kind: "int", value: cell.y }],
    ["src_w", { kind: "int", value: cell.w }],
    ["src_h", { kind: "int", value: cell.h }],
  ];
  if (!(await setFields(writes.map(([field, value]) => ({ entity, component: "Sprite", field, value })))))
    return back();
  for (const [field, value] of writes) noteTweak("Sprite", field, value, null, entity);
  await writeTweaks();
  if (from !== null) groupSteps(await stepsSince(from));
}
