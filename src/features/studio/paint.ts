/**
 * Painting a tilemap in the game's own picture. The map is text in the running game
 * (`Tilemap.rows`): every move of a stroke writes it there, so the game draws it, and the
 * end of a stroke writes the scene file as one step to undo. Brush, erase, fill, rectangle;
 * Alt picks what is under the pointer. One map at a time, left with Escape.
 */
import { create } from "zustand";
import { call, commands, type EngineComponentValues, type EngineValue } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { cameraView, projectPath } from "./model";
import { selectEntity, setFields, useStudio } from "./store";
import { is3D } from "./space";
import {
  BRUSH_SIZES,
  brushCells,
  cellAt,
  changed,
  countOf,
  charAt,
  emptyChar,
  fillCells,
  frameToWorld,
  legendWith,
  lineCells,
  rectCells,
  rowsLine,
  rowsText,
  tileMap,
  withCells,
  type Cell,
  type Change,
  type TileMap,
  type View,
} from "./tiles";
import { noteTweak, writeTweaks } from "./tweaks";

export type PaintTool = "brush" | "erase" | "fill" | "rect";

/** A stroke as it is said after it: its tool and what it changed. */
export interface Stroke extends Change {
  tool: PaintTool;
  /** Counts the strokes since the editor opened: a new one is said afresh. */
  number: number;
  /** The top row it changed, before and after. */
  was: string;
  now: string;
}

let strokes = 0;

interface PaintState {
  /** The thing whose map is being painted; null when nothing is. */
  entity: string | null;
  map: TileMap | null;
  /** The sheet the map names, as the scene writes it. */
  image: string;
  /** The characters the map's collider takes for solid ground and for one-way ledges. */
  solid: string;
  oneWay: string;
  /** The camera, when the game has one and the map is in the world. */
  view: View | null;
  tool: PaintTool;
  /** The character the brush, the fill and the rectangle write. */
  char: string;
  /** How many cells across the brush is. */
  size: number;
  /** The rows as they were when the stroke under way began; null between strokes. */
  before: string[] | null;
  /** The stroke before this one, and what it changed. */
  last: Stroke | null;
  /** The line of the scene file (from zero) the map's top row is written on; null when not known. */
  rowsAt: number | null;
  /** The scene's other maps, as the engine has them: to count a tile across the whole scene. */
  others: (Pick<TileMap, "legend" | "lines"> & { image: string })[];
  /** The rectangle being dragged out, before it is written. */
  rect: { a: Cell; b: Cell } | null;
  /** Cells written in this stroke that the game's picture does not show yet: "col,row" to character. */
  fresh: Record<string, string>;
  problem: string | null;
}

const idle: PaintState = {
  entity: null,
  map: null,
  image: "",
  solid: "",
  oneWay: "",
  view: null,
  tool: "brush",
  char: "",
  size: 1,
  before: null,
  last: null,
  rowsAt: null,
  others: [],
  rect: null,
  fresh: {},
  problem: null,
};

export const usePaint = create<PaintState>(() => idle);
const set = usePaint.setState;

const text = (value: string): EngineValue => ({ kind: "text", value });

/** The stroke under way: the rows before it, and where the pointer last was. */
let stroke: { before: string; last: Cell; char: string; erase: boolean } | null = null;
let sending = false;
let again = false;

type Values = EngineComponentValues[];
const textOf = (values: Values, component: string, field: string) => {
  const value = values.find((c) => c.component === component)?.fields.find((f) => f.name === field)?.value;
  return value?.kind === "text" ? value.value : "";
};

/** The map painted last: what the tools paint when the picked thing has none. */
let lastMap: string | null = null;

/**
 * Starts painting the map of `entity`, or of the picked thing; when the picked thing has no
 * map, the map painted last, else the scene's first. Nothing happens in a scene without one.
 */
export async function startPaint(entity?: string): Promise<void> {
  const { phase, selection, entities, playing, components } = useStudio.getState();
  // Tiles are painted on a 2D picture: not in a 3D game (the strip's tools say so).
  if (phase !== "ready" || playing || is3D(components)) return;
  const read = async (of: string) => {
    const values = await call(commands.engineEntity(of)).catch(() => null);
    const map = values && tileMap(values);
    return values && map ? { id: of, values, map } : null;
  };
  let found = entity ? await read(entity) : selection ? await read(selection) : null;
  if (!found && !entity) {
    const order = [...(lastMap ? [lastMap] : []), ...entities.map((e) => e.id).filter((id) => id !== lastMap)];
    for (const of of order) if ((found = await read(of))) break;
  }
  if (!found) return;
  const { id, values, map } = found;
  lastMap = id;
  let view: View | null = null;
  const all = await Promise.all(
    entities.filter((e) => e.id !== id).map((e) => call(commands.engineEntity(e.id)).catch(() => null)),
  );
  if (!values.some((c) => c.component === "Screen")) for (const of of all) view ??= of ? cameraView(of) : null;
  const others = all.flatMap((of) => {
    const other = of && tileMap(of);
    return other ? [{ legend: other.legend, lines: other.lines, image: textOf(of, "Tilemap", "image") }] : [];
  });
  if (id !== selection) selectEntity(id);
  if (stroke) await endStroke();
  stroke = null;
  const { tool, size } = usePaint.getState();
  set({
    ...idle,
    entity: id,
    map,
    image: textOf(values, "Tilemap", "image"),
    solid: textOf(values, "TileCollider", "solid"),
    oneWay: textOf(values, "TileCollider", "one_way"),
    view,
    others,
    char: map.legend[0] ?? "",
    // Another map keeps the tool in hand and the brush's size.
    tool: map.legend ? tool : "erase",
    size,
  });
  void findRows(id);
}

/** Where the map's rows are written, read from the scene as it is on disk. */
async function findRows(entity: string): Promise<void> {
  const { project, scene, entities } = useStudio.getState();
  const name = entities.find((e) => e.id === entity)?.name;
  const file = project && scene ? projectPath(project, scene) : null;
  if (!file || !name) return;
  const text = await call(commands.fsReadText(file)).catch(() => null);
  if (usePaint.getState().entity === entity) set({ rowsAt: text === null ? null : rowsLine(text, name) });
}

export function stopPaint() {
  if (!usePaint.getState().entity) return;
  if (stroke) void endStroke();
  // The tool and the brush's size are there again the next time.
  const { tool, size } = usePaint.getState();
  set({ ...idle, tool, size });
}

/** The brush is `size` cells across: one of 1, 2, 3 and 5. */
export function setBrushSize(size: number) {
  if (usePaint.getState().entity && (BRUSH_SIZES as readonly number[]).includes(size)) set({ size });
}

/** The next brush size up (`way` 1) or down (-1). */
export function stepBrushSize(way: 1 | -1) {
  const at = BRUSH_SIZES.indexOf(usePaint.getState().size as (typeof BRUSH_SIZES)[number]);
  setBrushSize(BRUSH_SIZES[Math.max(0, Math.min(BRUSH_SIZES.length - 1, at + way))]!);
}

export function setPaintTool(tool: PaintTool) {
  if (usePaint.getState().entity) set({ tool, rect: null });
}

/** The brush writes this character: a tile of the legend, or one of the game's own marks. */
export function pickChar(char: string) {
  const { entity, tool } = usePaint.getState();
  if (!entity || char.length !== 1) return;
  set({ char, tool: tool === "erase" ? "brush" : tool, problem: null });
}

/**
 * The brush draws the sheet's cell `index`. A cell the legend has no character for gets
 * the next free one: the legend grows, in the game at once and in the scene file.
 */
export async function pickTile(index: number): Promise<void> {
  const { entity, map } = usePaint.getState();
  if (!entity || !map || !Number.isInteger(index) || index < 0) return;
  if (index >= map.legend.length) {
    const legend = legendWith(map, index);
    if (!legend) {
      set({ problem: tx("No character is left for another tile") });
      return;
    }
    const before = map.legend;
    set({ map: { ...map, legend } });
    if (!(await setFields([{ entity, component: "Tilemap", field: "legend", value: text(legend) }]))) {
      set({ map: { ...usePaint.getState().map!, legend: before }, problem: tx("The game did not take the tile") });
      return;
    }
    noteTweak("Tilemap", "legend", text(legend), text(before), entity);
    await writeTweaks();
    pickChar(legend[index]!);
    return;
  }
  pickChar(map.legend[index]!);
}

/** Sends the rows to the running game, one write at a time; the newest waits its turn. */
async function push(): Promise<void> {
  if (sending) {
    again = true;
    return;
  }
  sending = true;
  do {
    again = false;
    const { entity, map } = usePaint.getState();
    if (!entity || !map) break;
    const sent = rowsText(map);
    // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
    const taken = await setFields([{ entity, component: "Tilemap", field: "rows", value: text(sent) }]);
    const now = usePaint.getState();
    if (!taken) set({ problem: tx("The game did not take the tiles") });
    // The game's picture has these cells now.
    else if (now.map && rowsText(now.map) === sent) set({ fresh: {} });
  } while (again);
  sending = false;
}

/** The cells the brush covers along `path`: the cells themselves, or a square of its size about each. */
function under(lines: readonly string[], path: readonly Cell[]): Cell[] {
  const { tool, size } = usePaint.getState();
  if (tool !== "brush" || size <= 1) return [...path];
  const seen = new Set<string>();
  return path
    .flatMap((at) => brushCells(lines, at, size))
    .filter(({ col, row }) => !seen.has(`${col},${row}`) && Boolean(seen.add(`${col},${row}`)));
}

function write(cells: readonly Cell[], char: string) {
  const { map, fresh } = usePaint.getState();
  if (!map) return;
  const empty = emptyChar(map.legend);
  const lines = withCells(map.lines, cells, char, empty);
  if (lines.every((line, row) => line === map.lines[row])) return;
  const ahead = { ...fresh };
  for (const cell of cells) if (lines[cell.row]?.[cell.col] === char) ahead[`${cell.col},${cell.row}`] = char;
  set({ map: { ...map, lines }, fresh: ahead, problem: null });
  void push();
}

async function endStroke(): Promise<void> {
  const was = stroke;
  stroke = null;
  const { entity, map, before, tool } = usePaint.getState();
  if (!was || !entity || !map) return;
  const now = rowsText(map);
  const change = before && changed(before, map.lines, emptyChar(map.legend));
  const top = change?.rows[0] ?? 0;
  set({
    before: null,
    ...(change && before
      ? {
          last: {
            ...change,
            tool: was.erase ? "erase" : tool,
            number: ++strokes,
            was: before[top] ?? "",
            now: map.lines[top] ?? "",
          },
        }
      : null),
  });
  if (now === was.before) return;
  await push();
  // One stroke is one step: written now, not gathered with the next.
  noteTweak("Tilemap", "rows", text(now), text(was.before), entity);
  await writeTweaks();
}

/**
 * The pointer on the map, in frame units (as `studio.pickAt` takes them). `down` starts a
 * stroke (with `alt`, picks the character under the pointer instead; with `erase`, the
 * stroke erases whatever the tool), `move` carries it on, `up` ends it and writes the file.
 */
export async function paintPress(
  phase: "down" | "move" | "up",
  x: number,
  y: number,
  how: { alt?: boolean; erase?: boolean } = {},
): Promise<void> {
  const state = usePaint.getState();
  const { map, view, tool } = state;
  const frame = useStudio.getState().picture;
  if (!state.entity || !map || !frame) return;
  if (phase === "up") {
    if (stroke && state.rect) write(rectCells(state.rect.a, state.rect.b), stroke.char);
    set({ rect: null });
    return endStroke();
  }
  const at = frameToWorld(x, y, view, frame);
  const cell = cellAt(map, at.x, at.y);
  if (!cell) return;
  const empty = emptyChar(map.legend);
  if (phase === "down") {
    if (how.alt) {
      const under = charAt(map.lines, cell, empty);
      if (under === empty || under === " ") set({ tool: "erase" });
      else pickChar(under);
      return;
    }
    const erasing = how.erase || tool === "erase";
    const char = erasing ? empty : state.char;
    if (!char) return;
    stroke = { before: rowsText(map), last: cell, char, erase: erasing };
    set({ before: map.lines });
    if (tool === "rect" && !how.erase) set({ rect: { a: cell, b: cell } });
    else if (tool === "fill" && !how.erase) write(fillCells(map.lines, cell, empty), char);
    else write(under(map.lines, [cell]), char);
    return;
  }
  if (!stroke) return;
  if (state.rect) {
    if (state.rect.b.col !== cell.col || state.rect.b.row !== cell.row) set({ rect: { a: state.rect.a, b: cell } });
  } else if (tool !== "fill" || how.erase) {
    write(under(map.lines, lineCells(stroke.last, cell)), stroke.char);
  }
  stroke.last = cell;
}

/**
 * What the game has is the map: after an undo, or a value typed in the card, the rows are
 * read again from the picked thing's values. Leaving the thing, or the game, ends painting.
 */
export function installPaint(): () => void {
  return useStudio.subscribe((s, was) => {
    const { entity, map } = usePaint.getState();
    if (!entity) return;
    if (s.phase !== "ready" || s.selection !== entity || s.playing) return stopPaint();
    if (s.values === was.values || stroke || sending || !map) return;
    const now = tileMap(s.values);
    // The map changed another way (an undo, a value typed): the last stroke is not the last change.
    if (now && (rowsText(now) !== rowsText(map) || now.legend !== map.legend)) set({ map: now, fresh: {}, last: null });
  });
}

/** Test helper. */
export function resetPaint() {
  stroke = null;
  sending = false;
  again = false;
  set(idle);
}

/**
 * How many cells of the whole scene show what `char` shows on the map painted: on it, and on
 * every other map cut from the same sheet, where the legend gives the same cell of it another
 * character or the same. A mark of the game's own is counted wherever it is written.
 */
export function sceneCount(
  map: Pick<TileMap, "legend" | "lines">,
  image: string,
  others: readonly (Pick<TileMap, "legend" | "lines"> & { image?: string })[],
  char: string,
): number {
  const index = map.legend.indexOf(char);
  let n = countOf(map.lines, char);
  for (const other of others) {
    if (index < 0) n += countOf(other.lines, char);
    else if (other.image === image && other.legend[index]) n += countOf(other.lines, other.legend[index]!);
  }
  return n;
}
