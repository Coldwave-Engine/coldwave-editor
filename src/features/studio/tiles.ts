/**
 * A tilemap as the engine keeps it: `rows` is text, one character a cell, the top row
 * first; `legend` says which character draws which cell of the sheet, in the sheet's
 * order. A character that is in neither draws nothing and is the game's own mark (a coin's
 * place). Painting is changing characters; nothing here knows the page or the engine.
 */

export interface TileMap {
  /** The bottom-left corner of the grid, in world units. */
  x: number;
  y: number;
  /** A cell's size in world units, and in pixels of the sheet. */
  tile: number;
  tileH: number;
  legend: string;
  /** The rows, top first, without the line ends. */
  lines: string[];
  /** Whether the text ended with a line end, to write it back the same. */
  ended: boolean;
}

export interface Cell {
  col: number;
  /** Counted from the top row. */
  row: number;
}

type Parts = readonly { component: string; fields: readonly { name: string; value: { value: unknown } }[] }[];

/** The map of a thing's values; null when it has no `Tilemap` or no place. */
export function tileMap(values: Parts): TileMap | null {
  const of = (component: string, field: string) =>
    values.find((c) => c.component === component)?.fields.find((f) => f.name === field)?.value.value;
  const [x, y, rows] = [of("Transform", "x"), of("Transform", "y"), of("Tilemap", "rows")];
  if (typeof x !== "number" || typeof y !== "number" || typeof rows !== "string") return null;
  const tile = Number(of("Tilemap", "tile")) || 16;
  const ended = rows.endsWith("\n");
  return {
    x,
    y,
    tile,
    tileH: Number(of("Tilemap", "tile_h")) || tile,
    legend: String(of("Tilemap", "legend") ?? ""),
    lines: (ended ? rows.slice(0, -1) : rows).split("\n"),
    ended,
  };
}

export const rowsText = (map: Pick<TileMap, "lines" | "ended">) => map.lines.join("\n") + (map.ended ? "\n" : "");

/** How many cells the widest row has. */
export const columns = (lines: readonly string[]) => lines.reduce((most, line) => Math.max(most, line.length), 0);

/** The character that draws nothing: a dot, unless the legend draws a tile for it. */
export const emptyChar = (legend: string) => (legend.includes(".") ? " " : ".");

/** The cell under a point of the world; null outside the grid. */
export function cellAt(map: TileMap, x: number, y: number): Cell | null {
  const col = Math.floor((x - map.x) / map.tile);
  const up = Math.floor((y - map.y) / map.tileH);
  const row = map.lines.length - 1 - up;
  if (col < 0 || col >= columns(map.lines) || row < 0 || row >= map.lines.length) return null;
  return { col, row };
}

/** A cell's box in world units: its bottom-left corner and its size. */
export function cellBox(map: TileMap, cell: Cell): { x: number; y: number; w: number; h: number } {
  return {
    x: map.x + cell.col * map.tile,
    y: map.y + (map.lines.length - 1 - cell.row) * map.tileH,
    w: map.tile,
    h: map.tileH,
  };
}

export const charAt = (lines: readonly string[], cell: Cell, empty: string) => lines[cell.row]?.[cell.col] ?? empty;

/** The rows with `char` in every one of `cells`; a row too short is filled out with `empty`. */
export function withCells(lines: readonly string[], cells: readonly Cell[], char: string, empty: string): string[] {
  const out = [...lines];
  for (const { col, row } of cells) {
    const line = out[row];
    if (line === undefined || col < 0 || line[col] === char) continue;
    const full = line.padEnd(col + 1, empty);
    out[row] = full.slice(0, col) + char + full.slice(col + 1);
  }
  return out;
}

/** The cells from one to another in a straight line: a fast stroke leaves no gaps. */
export function lineCells(from: Cell, to: Cell): Cell[] {
  const cells: Cell[] = [];
  const [dx, dy] = [Math.abs(to.col - from.col), Math.abs(to.row - from.row)];
  const [sx, sy] = [from.col < to.col ? 1 : -1, from.row < to.row ? 1 : -1];
  let [col, row, err] = [from.col, from.row, dx - dy];
  for (;;) {
    cells.push({ col, row });
    if (col === to.col && row === to.row) return cells;
    const twice = 2 * err;
    if (twice > -dy) [err, col] = [err - dy, col + sx];
    if (twice < dx) [err, row] = [err + dx, row + sy];
  }
}

/** Every cell of the rectangle two cells span. */
export function rectCells(a: Cell, b: Cell): Cell[] {
  const cells: Cell[] = [];
  for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row); row++)
    for (let col = Math.min(a.col, b.col); col <= Math.max(a.col, b.col); col++) cells.push({ col, row });
  return cells;
}

/** The cells joined to `from` by their sides that hold the same character as it. */
export function fillCells(lines: readonly string[], from: Cell, empty: string): Cell[] {
  const wide = columns(lines);
  const high = lines.length;
  const of = (col: number, row: number) => lines[row]![col] ?? empty;
  const same = of(from.col, from.row);
  const seen = new Uint8Array(wide * high);
  const cells: Cell[] = [];
  const stack = [from.row * wide + from.col];
  while (stack.length) {
    const at = stack.pop()!;
    if (seen[at]) continue;
    const [col, row] = [at % wide, Math.floor(at / wide)];
    if (of(col, row) !== same) continue;
    seen[at] = 1;
    cells.push({ col, row });
    if (col > 0) stack.push(at - 1);
    if (col < wide - 1) stack.push(at + 1);
    if (row > 0) stack.push(at - wide);
    if (row < high - 1) stack.push(at + wide);
  }
  return cells;
}

/** The brush's sizes, in cells across. */
export const BRUSH_SIZES = [1, 2, 3, 5] as const;

/**
 * The cells under a brush `size` cells across with its middle on `at` (an even one leans up
 * and to the left), those inside the grid.
 */
export function brushCells(lines: readonly string[], at: Cell, size: number): Cell[] {
  const [wide, high] = [columns(lines), lines.length];
  const back = Math.floor((size - 1) / 2);
  const cells: Cell[] = [];
  for (let row = at.row - back; row < at.row - back + size; row++)
    for (let col = at.col - back; col < at.col - back + size; col++)
      if (row >= 0 && row < high && col >= 0 && col < wide) cells.push({ col, row });
  return cells;
}

/** What a stroke changed between two versions of the rows: how many cells, which rows (top first), which columns. */
export interface Change {
  tiles: number;
  rows: number[];
  first: number;
  last: number;
}

export function changed(before: readonly string[], after: readonly string[], empty: string): Change | null {
  let tiles = 0;
  const rows: number[] = [];
  let [first, last] = [Infinity, -Infinity];
  for (let row = 0; row < Math.max(before.length, after.length); row++) {
    const [was, now] = [before[row] ?? "", after[row] ?? ""];
    let here = 0;
    for (let col = 0; col < Math.max(was.length, now.length); col++) {
      if ((was[col] ?? empty) === (now[col] ?? empty)) continue;
      here++;
      [first, last] = [Math.min(first, col), Math.max(last, col)];
    }
    if (here) rows.push(row);
    tiles += here;
  }
  return tiles ? { tiles, rows, first, last } : null;
}

/** How many cells of the rows hold `char`. */
export function countOf(lines: readonly string[], char: string): number {
  let n = 0;
  for (const line of lines) for (const c of line) if (c === char) n++;
  return n;
}

/**
 * The line (from zero) of a scene file that holds the top row of the map of the thing
 * `name`: its `rows = """` under `[name.Tilemap]`, or in `Tilemap = { … }` of `[name]`.
 * A row written on the opening line itself counts from there. Null when the rows are not
 * written as a block of lines.
 */
export function rowsLine(scene: string, name: string): number | null {
  const lines = scene.split("\n");
  const head = (line: string) => /^\s*\[[^\]]*\]\s*(#.*)?$/.test(line);
  let inside: "part" | "thing" | null = null;
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    if (head(line)) {
      const table = line.trim().replace(/\s*#.*$/, "");
      inside = table === `[${name}.Tilemap]` ? "part" : table === `[${name}]` ? "thing" : null;
      continue;
    }
    if (!inside) continue;
    const opens =
      inside === "part"
        ? /^\s*rows\s*=\s*"""(.*)$/.exec(line)
        : /^\s*Tilemap\s*=\s*\{.*\brows\s*=\s*"""(.*)$/.exec(line);
    if (!opens) continue;
    // TOML drops a line end right after the opening quotes.
    return opens[1]!.trim() === "" ? at + 1 : at;
  }
  return null;
}

/** The game's own marks: characters in the rows that draw nothing and are not the empty one. */
export function marks(map: Pick<TileMap, "lines" | "legend">): string[] {
  const found = new Set<string>();
  const empty = emptyChar(map.legend);
  for (const line of map.lines)
    for (const char of line) if (char !== empty && char !== " " && !map.legend.includes(char)) found.add(char);
  return [...found].sort();
}

/** Where the cell `index` of a sheet `wide` pixels across is cut from, in pixels. */
export function sheetCut(index: number, wide: number, tile: number, tileH: number): { x: number; y: number } {
  const across = Math.max(1, Math.floor(wide / tile));
  return { x: (index % across) * tile, y: Math.floor(index / across) * tileH };
}

/** Characters a legend may take: printable ASCII that a scene file writes as it is. */
const FREE = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).filter((c) => !'."\\#'.includes(c));

/**
 * The legend grown so the sheet's cell `index` has a character: the cells before it that
 * had none get one too, since the legend is in the sheet's order. Null when no character
 * is left that the map does not already use.
 */
export function legendWith(map: Pick<TileMap, "lines" | "legend">, index: number): string | null {
  let legend = map.legend;
  const taken = new Set([...legend, ...marks(map)]);
  const free = FREE.filter((c) => !taken.has(c));
  while (legend.length <= index) {
    const next = free.shift();
    if (!next) return null;
    legend += next;
  }
  return legend;
}

export interface View {
  x: number;
  y: number;
  zoom: number;
}

/** A point of the frame in world units, as the camera shows it (no camera: the same). */
export function frameToWorld(x: number, y: number, view: View | null, frame: { width: number; height: number }) {
  if (!view) return { x, y };
  return { x: (x - frame.width / 2) / view.zoom + view.x, y: (y - frame.height / 2) / view.zoom + view.y };
}

/** A box of the world (bottom-left corner and size) as percentages of the picture. */
export function worldBoxOnPicture(
  box: { x: number; y: number; w: number; h: number },
  view: View | null,
  frame: { width: number; height: number },
): { left: number; top: number; width: number; height: number } {
  const zoom = view?.zoom ?? 1;
  const x = view ? (box.x - view.x) * zoom + frame.width / 2 : box.x;
  const y = view ? (box.y - view.y) * zoom + frame.height / 2 : box.y;
  return {
    left: (x / frame.width) * 100,
    top: (1 - (y + box.h * zoom) / frame.height) * 100,
    width: ((box.w * zoom) / frame.width) * 100,
    height: ((box.h * zoom) / frame.height) * 100,
  };
}
