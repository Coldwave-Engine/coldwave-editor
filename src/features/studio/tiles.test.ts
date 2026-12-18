import { describe, expect, it } from "vitest";
import {
  brushCells,
  cellAt,
  cellBox,
  changed,
  columns,
  countOf,
  emptyChar,
  fillCells,
  frameToWorld,
  legendWith,
  lineCells,
  marks,
  rectCells,
  rowsLine,
  rowsText,
  sheetCut,
  tileMap,
  withCells,
  worldBoxOnPicture,
} from "./tiles";

const text = (value: string) => ({ kind: "text", value });
const number = (value: number) => ({ kind: "number", value });
const values = (rows: string, more: Record<string, unknown> = {}) => [
  {
    component: "Transform",
    fields: [
      { name: "x", value: number(32) },
      { name: "y", value: number(16) },
    ],
  },
  {
    component: "Tilemap",
    fields: [
      { name: "image", value: text("tiles.png") },
      { name: "tile", value: { kind: "int", value: 16 } },
      { name: "tile_h", value: { kind: "int", value: (more.tileH as number) ?? 0 } },
      { name: "legend", value: text((more.legend as string) ?? "#=") },
      { name: "rows", value: text(rows) },
    ],
  },
];

describe("a tilemap as text", () => {
  const map = tileMap(values("....\n.C\n####\n"))!;

  it("is read with its corner, its cell and its rows, and written back as it was", () => {
    expect(map).toMatchObject({ x: 32, y: 16, tile: 16, tileH: 16, legend: "#=", lines: ["....", ".C", "####"] });
    expect(rowsText(map)).toBe("....\n.C\n####\n");
    expect(rowsText(tileMap(values("#\n#"))!)).toBe("#\n#");
    expect(tileMap(values("#", { tileH: 8 }))!.tileH).toBe(8);
    expect(tileMap([])).toBeNull();
  });

  it("finds the cell under a point: the last line is the bottom row, at the thing's place", () => {
    expect(cellAt(map, 32, 16)).toEqual({ col: 0, row: 2 });
    expect(cellAt(map, 32 + 16 * 3 + 15, 16 + 16 * 2 + 15)).toEqual({ col: 3, row: 0 });
    // A short row still has the map's width; outside the grid there is no cell.
    expect(cellAt(map, 32 + 16 * 3, 16 + 16)).toEqual({ col: 3, row: 1 });
    for (const [x, y] of [
      [31, 16],
      [32, 15],
      [32 + 64, 16],
      [32, 16 + 48],
    ] as const)
      expect(cellAt(map, x, y)).toBeNull();
    expect(cellBox(map, { col: 1, row: 0 })).toEqual({ x: 48, y: 48, w: 16, h: 16 });
    expect(columns(map.lines)).toBe(4);
  });

  it("writes a character into cells, filling a short row out and leaving the rest", () => {
    expect(
      withCells(
        map.lines,
        [
          { col: 3, row: 1 },
          { col: 0, row: 0 },
        ],
        "#",
        ".",
      ),
    ).toEqual(["#...", ".C.#", "####"]);
    // The same character again changes nothing; a row that is not there is not made.
    expect(
      withCells(
        map.lines,
        [
          { col: 0, row: 2 },
          { col: 0, row: 9 },
        ],
        "#",
        ".",
      ),
    ).toEqual(map.lines);
  });

  it("a stroke is a line with no gaps, a rectangle is every cell it spans", () => {
    expect(lineCells({ col: 0, row: 0 }, { col: 3, row: 1 })).toHaveLength(4);
    expect(lineCells({ col: 2, row: 2 }, { col: 2, row: 2 })).toEqual([{ col: 2, row: 2 }]);
    expect(rectCells({ col: 2, row: 1 }, { col: 1, row: 0 })).toHaveLength(4);
  });

  it("fills what is joined by its sides and holds the same character, short rows as empty", () => {
    const cells = fillCells(map.lines, { col: 0, row: 0 }, ".");
    // The top row, the dot left of the C, and the two cells its short row leaves out.
    expect(cells).toHaveLength(7);
    expect(withCells(map.lines, cells, "=", ".")).toEqual(["====", "=C==", "####"]);
    expect(fillCells(map.lines, { col: 1, row: 1 }, ".")).toEqual([{ col: 1, row: 1 }]);
  });

  it("fills a map of 512 by 512 without running out of stack", () => {
    const big = Array.from({ length: 512 }, () => ".".repeat(512));
    expect(fillCells(big, { col: 200, row: 300 }, ".")).toHaveLength(512 * 512);
  });

  it("knows the game's own marks from tiles, and the character that draws nothing", () => {
    expect(marks(map)).toEqual(["C"]);
    expect(emptyChar("#=")).toBe(".");
    expect(emptyChar("#.")).toBe(" ");
  });

  it("gives a tile of the sheet that has no character the next free one, in the sheet's order", () => {
    // Cell 3 of the sheet: cells 2 and 3 get characters, none of them a mark or a quote.
    const legend = legendWith(map, 3)!;
    expect(legend).toHaveLength(4);
    expect(legend.startsWith("#=")).toBe(true);
    expect([...legend.slice(2)].some((c) => 'C."\\#='.includes(c))).toBe(false);
    expect(legendWith(map, 1)).toBe("#=");
    expect(legendWith(map, 500)).toBeNull();
  });

  it("cuts a cell from the sheet along its rows", () => {
    expect(sheetCut(0, 80, 16, 16)).toEqual({ x: 0, y: 0 });
    expect(sheetCut(6, 80, 16, 8)).toEqual({ x: 16, y: 8 });
  });

  it("follows the camera between the frame and the world", () => {
    const frame = { width: 960, height: 540 };
    expect(frameToWorld(100, 50, null, frame)).toEqual({ x: 100, y: 50 });
    const view = { x: 240, y: 135, zoom: 2 };
    expect(frameToWorld(480, 270, view, frame)).toEqual({ x: 240, y: 135 });
    expect(frameToWorld(0, 0, view, frame)).toEqual({ x: 0, y: 0 });
    // The cell at the world's corner fills a 32 px square at the picture's bottom left.
    const box = worldBoxOnPicture({ x: 0, y: 0, w: 16, h: 16 }, view, frame);
    expect(box.left).toBeCloseTo(0);
    expect(box.top + box.height).toBeCloseTo(100);
    expect(box.width).toBeCloseTo((32 / 960) * 100);
    expect(worldBoxOnPicture({ x: 0, y: 0, w: 96, h: 54 }, null, frame)).toEqual({
      left: 0,
      top: 90,
      width: 10,
      height: 10,
    });
  });

  it("puts a brush of 1, 2, 3 or 5 cells across with its middle under the pointer, inside the grid", () => {
    const lines = ["....", "....", "...."];
    const at = (cells: { col: number; row: number }[]) => cells.map((c) => `${c.col},${c.row}`).join(" ");
    expect(at(brushCells(lines, { col: 1, row: 1 }, 1))).toBe("1,1");
    expect(at(brushCells(lines, { col: 1, row: 1 }, 2))).toBe("1,1 2,1 1,2 2,2");
    expect(at(brushCells(lines, { col: 1, row: 1 }, 3))).toBe("0,0 1,0 2,0 0,1 1,1 2,1 0,2 1,2 2,2");
    // At the corner, the cells outside the map are left out.
    expect(at(brushCells(lines, { col: 0, row: 0 }, 3))).toBe("0,0 1,0 0,1 1,1");
    expect(brushCells(lines, { col: 3, row: 2 }, 5)).toHaveLength(9);
  });

  it("says what a stroke changed: the cells, the rows top first, the columns; a short row is empty", () => {
    expect(changed(["####", "...."], ["####", "...."], ".")).toBeNull();
    expect(changed(["..", "....", "##"], ["..==", "....", "#="], ".")).toEqual({
      tiles: 3,
      rows: [0, 2],
      first: 1,
      last: 3,
    });
    // A row filled out with the empty character changed nothing a person sees.
    expect(changed(["#"], ["#..."], ".")).toBeNull();
  });

  it("counts the cells that hold a character", () => {
    expect(countOf(["##..", ".#=#"], "#")).toBe(4);
    expect(countOf(["##"], "=")).toBe(0);
  });

  it("finds the line of the scene file the map's top row is written on", () => {
    const scene = [
      "[hero]", // 0
      "Transform = { x = 1 }", // 1
      "", // 2
      "[ground]", // 3
      "Transform = { x = 0, y = 0 }", // 4
      "", // 5
      "[ground.Tilemap]", // 6
      'image = "tiles.png"', // 7
      'rows = """', // 8
      "....", // 9
      "####", // 10
      '"""', // 11
      "[ledge]", // 12
      'Tilemap = { image = "t.png", rows = """..==', // 13
      '""" }', // 14
    ].join("\n");
    expect(rowsLine(scene, "ground")).toBe(9);
    expect(rowsLine(scene, "ledge")).toBe(13);
    expect(rowsLine(scene, "hero")).toBeNull();
    expect(rowsLine(scene, "nobody")).toBeNull();
  });
});
