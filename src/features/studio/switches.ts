/**
 * What the picture shows besides the game, as the frame's eye has it: switches a person turns
 * on and off, each drawn over the picture by its own overlay. The Grid and Bodies and zones are
 * off at first; Snap to the tiles is on, where the game has tiles.
 *
 * The Grid and Snap to the tiles read one cell, from one function (`tileCell`): the cell of
 * the game's tile map (`Tilemap.tile` across and `tile_h` down, from the map's bottom-left
 * corner, where its `Transform` stands). With several maps, the one on the picked thing's
 * layer, else the first. A game with no tile map has no tiles: neither switch can be turned
 * on, and each says why. The editor makes up no cell of its own.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { call, commands, type EngineComponentValues } from "@/platform/ipc";
import { useStudio } from "./store";

/** One cell of the game's tiles, in world units, and where a cell's corner stands. */
export interface Cell {
  w: number;
  h: number;
  x: number;
  y: number;
}

/** A tile map of the game: its cell and the layer it is drawn on. */
export interface TileMap extends Cell {
  layer: number;
}

interface EyeState {
  /** The grid of tiles over the picture. */
  grid: boolean;
  /** The shapes the engine collides and the zones it watches, outlined over the picture. */
  bodies: boolean;
  /** The camera's frame: what the player sees outlined, the world the picture shows past it dimmed. */
  camera: boolean;
  /** Snap to the tiles: a moved thing's edge within 3 of a tile's edge goes to it, a turn by 15°. */
  snap: boolean;
  /** Where a moved thing's edge went to a tile's edge, in world units, while the move lasts. */
  guide: { x: number | null; y: number | null } | null;
  /** The game's tile maps as last read; null until read. */
  maps: TileMap[] | null;
}

export const useEye = create<EyeState>(() => ({
  grid: false,
  bodies: false,
  camera: true,
  snap: true,
  guide: null,
  maps: null,
}));

/** Turns Snap to the tiles on or off; it cannot be on in a game with no tiles. */
export function setSnap(on: boolean) {
  useEye.setState({ snap: on });
}

/** The cell a move snaps to now: Snap is on and the game has tiles; else none. */
export function snapCell(): Cell | null {
  return useEye.getState().snap ? currentCell() : null;
}

/** How close an edge comes to a tile's edge before it goes there, in world units. */
export const SNAP_REACH = 3;

/**
 * Of a thing's two edges along one way (world units), the one nearest a tile's edge within
 * `SNAP_REACH`: how far it moves to get there, and the tile edge it lands on. Null when
 * neither is that close. Pure: tested by itself.
 */
export function magnet(
  edges: readonly number[],
  origin: number,
  cell: number,
  reach = SNAP_REACH,
): { by: number; at: number } | null {
  if (!(cell > 0)) return null;
  let best: { by: number; at: number } | null = null;
  for (const v of edges) {
    const at = origin + Math.round((v - origin) / cell) * cell;
    const by = at - v;
    if (Math.abs(by) <= reach && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, at };
  }
  return best;
}

/** The picked things' box in world units: left, right, bottom, top. */
export interface Edges {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

/**
 * The box around the things `ids`, as the engine draws them (frame units, y up), in world
 * units by what the picture shows (`view`) on a frame `width` by `height`. Null without them.
 */
export function edgesOf(
  boxes: readonly { x: number; y: number; w: number; h: number }[],
  view: { left: number | null; right: number | null; bottom: number | null; top: number | null } | null,
  width: number,
  height: number,
): Edges | null {
  if (!boxes.length || !view || view.left === null || view.right === null || view.bottom === null || view.top === null)
    return null;
  if (!width || !height) return null;
  const wx = (fx: number) => view.left! + (fx / width) * (view.right! - view.left!);
  const wy = (fy: number) => view.bottom! + (fy / height) * (view.top! - view.bottom!);
  return {
    left: Math.min(...boxes.map((b) => wx(b.x - b.w / 2))),
    right: Math.max(...boxes.map((b) => wx(b.x + b.w / 2))),
    bottom: Math.min(...boxes.map((b) => wy(b.y - b.h / 2))),
    top: Math.max(...boxes.map((b) => wy(b.y + b.h / 2))),
  };
}

/** Turns Bodies and zones on or off. */
export function showBodies(on: boolean) {
  useEye.setState({ bodies: on });
}

/** Shows the camera's frame over the picture, or takes it away. */
export function showCamera(on: boolean) {
  useEye.setState({ camera: on });
}

/** Turns the Grid on or off; it stays off in a game with no tiles. */
export function showGrid(on: boolean) {
  useEye.setState({ grid: on && currentCell() !== null });
}

const num = (values: readonly EngineComponentValues[], component: string, field: string): number | null => {
  const value = values.find((c) => c.component === component)?.fields.find((f) => f.name === field)?.value;
  return value && (value.kind === "number" || value.kind === "int") && value.value !== null ? value.value : null;
};

/** A tile map's cell, corner and layer. Null for a thing that is no map. */
export function mapOf(values: readonly EngineComponentValues[]): TileMap | null {
  const tile = num(values, "Tilemap", "tile");
  if (tile === null || !(tile > 0)) return null;
  const high = num(values, "Tilemap", "tile_h");
  return {
    w: tile,
    h: high && high > 0 ? high : tile,
    x: num(values, "Transform", "x") ?? 0,
    y: num(values, "Transform", "y") ?? 0,
    layer: num(values, "Tilemap", "layer") ?? 0,
  };
}

/** The layer a thing is drawn on: that of the part that draws it. Null for one that draws nothing. */
export function layerOf(values: readonly EngineComponentValues[]): number | null {
  for (const part of ["Sprite", "Rect", "Text", "Tilemap"]) {
    if (values.some((c) => c.component === part)) return num(values, part, "layer") ?? 0;
  }
  return null;
}

/**
 * The cell the Grid is drawn in and Snap goes to: of the map on the picked thing's layer,
 * else of the first map; null in a game with no tile map.
 */
export function tileCell(maps: readonly TileMap[] | null, pickedLayer: number | null): Cell | null {
  if (!maps?.length) return null;
  const map = (pickedLayer !== null && maps.find((m) => m.layer === pickedLayer)) || maps[0]!;
  return { w: map.w, h: map.h, x: map.x, y: map.y };
}

/** The cell now, for the picked thing. */
function currentCell(): Cell | null {
  const { values, selection } = useStudio.getState();
  return tileCell(useEye.getState().maps, selection ? layerOf(values ?? []) : null);
}

/** The cell for the picked thing, followed as the pick and the maps change. */
export function useTileCell(): Cell | null {
  const maps = useEye((s) => s.maps);
  const layer = useStudio((s) => (s.selection ? layerOf(s.values) : null));
  return tileCell(maps, layer);
}

/** The running game's tile maps, as the engine has them now. */
export async function readMaps(): Promise<TileMap[]> {
  const listed = JSON.parse(
    await call(commands.engineRead("world.entities", JSON.stringify({ with: ["Tilemap"] }))),
  ) as { entities?: { id?: unknown }[] };
  const maps: TileMap[] = [];
  for (const { id } of listed.entities ?? []) {
    if (typeof id !== "string") continue;
    // oxlint-disable-next-line no-await-in-loop -- one engine request at a time, in order, on the game's one session
    const map = mapOf(await call(commands.engineEntity(id)));
    if (map) maps.push(map);
  }
  return maps;
}

/** Reads the maps again whenever another game or scene is shown; a map that goes takes the Grid with it. */
export function useMapsRead() {
  const scene = useStudio((s) => s.scene);
  const ready = useStudio((s) => s.phase === "ready");
  useEffect(() => {
    if (!ready) return;
    let current = true;
    readMaps()
      .catch(() => [])
      .then((maps) => {
        if (!current) return;
        useEye.setState((s) => ({ maps, grid: s.grid && maps.length > 0 }));
      });
    return () => {
      current = false;
    };
  }, [scene, ready]);
}

/**
 * Where the grid's lines fall across one side of the picture, in the picture's pixels: every
 * cell from `origin`, between world `from` at pixel 0 and world `to` at pixel `length`.
 * Lines nearer than 3 pixels apart are not drawn: the grid would be a wash.
 */
export function gridLines(from: number, to: number, length: number, cell: number, origin: number): number[] {
  const span = to - from;
  if (!length || !span || !(cell > 0) || (Math.abs(span) / length) * 3 > cell) return [];
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  const out: number[] = [];
  for (let w = origin + Math.ceil((low - origin) / cell) * cell; w <= high; w += cell) {
    out.push(((w - from) / span) * length + 0);
  }
  return out.sort((a, b) => a - b);
}

/** One shape as `physics.read` gives it, in world units. */
export interface Shape {
  entity: string;
  body: string;
  points: [number, number][];
  radius: number;
  closed: boolean;
  sensor: boolean;
}

/** One joint as `physics.read` gives it: the point it holds on what it joins, and on its own thing. */
export interface Joint {
  entity: string;
  kind: string;
  a: [number, number];
  b: [number, number];
}

/** What `physics.read` answers that Bodies and zones draws: the shapes and the joints. */
export interface Bodies {
  shapes: Shape[];
  joints: Joint[];
}

/** A point of a 2D world: two numbers. Three are a 3D game's, which is drawn by the camera's matrix (`PictureCars`). */
const point = (p: unknown): [number, number] | null =>
  Array.isArray(p) && p.length === 2 && typeof p[0] === "number" && typeof p[1] === "number" ? [p[0], p[1]] : null;

/** The engine's answer, taken as it is: what does not read as a shape or a joint is left out. */
export function bodiesOf(answer: unknown): Bodies {
  const said = (answer ?? {}) as { shapes?: unknown[]; joints?: unknown[] };
  const shapes: Shape[] = [];
  for (const raw of said.shapes ?? []) {
    const s = raw as Record<string, unknown>;
    const points = Array.isArray(s.points) ? s.points.map(point) : [];
    if (typeof s.entity !== "string" || !points.length || points.some((p) => p === null)) continue;
    shapes.push({
      entity: s.entity,
      body: typeof s.body === "string" ? s.body : "",
      points: points as [number, number][],
      radius: typeof s.radius === "number" ? s.radius : 0,
      closed: s.closed === true,
      sensor: s.sensor === true,
    });
  }
  const joints: Joint[] = [];
  for (const raw of said.joints ?? []) {
    const j = raw as Record<string, unknown>;
    const [a, b] = [point(j.a), point(j.b)];
    if (typeof j.entity === "string" && a && b) joints.push({ entity: j.entity, kind: String(j.kind ?? ""), a, b });
  }
  return { shapes, joints };
}

/** The running game's shapes and joints, as the last step left them. */
export async function readBodies(): Promise<Bodies> {
  return bodiesOf(JSON.parse(await call(commands.engineRead("physics.read", "{}"))));
}

/**
 * A shape as an SVG path, in the picture's pixels: a circle (one point and a radius), a capsule
 * (two points and a radius), a line or an outline (closed joins its ends). `at` maps a world point.
 */
export function shapePath(shape: Shape, at: (p: [number, number]) => [number, number], scale: number): string {
  const r = shape.radius * scale;
  const pts = shape.points.map(at);
  const f = (n: number) => +n.toFixed(2);
  if (pts.length === 1 && r > 0) {
    const [x, y] = pts[0]!;
    return `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
  }
  if (pts.length === 2 && r > 0) {
    const [[x1, y1], [x2, y2]] = pts as [[number, number], [number, number]];
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const [nx, ny] = [(-(y2 - y1) / len) * r, ((x2 - x1) / len) * r];
    return `M${f(x1 + nx)} ${f(y1 + ny)}L${f(x2 + nx)} ${f(y2 + ny)}A${f(r)} ${f(r)} 0 0 0 ${f(x2 - nx)} ${f(y2 - ny)}L${f(x1 - nx)} ${f(y1 - ny)}A${f(r)} ${f(r)} 0 0 0 ${f(x1 + nx)} ${f(y1 + ny)}Z`;
  }
  return pts.map(([x, y], i) => `${i ? "L" : "M"}${f(x)} ${f(y)}`).join("") + (shape.closed ? "Z" : "");
}
