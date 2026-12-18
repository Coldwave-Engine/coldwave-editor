import { describe, expect, it } from "vitest";
import { bodiesOf, edgesOf, gridLines, layerOf, magnet, mapOf, shapePath, tileCell } from "./switches";

const value = (component: string, fields: Record<string, number>) => ({
  component,
  fields: Object.entries(fields).map(([name, v]) => ({ name, value: { kind: "int" as const, value: v } })),
});

describe("the tile cell the Grid and Snap read", () => {
  it("is a tile map's cell, from the map's bottom-left corner, on its layer", () => {
    expect(mapOf([value("Transform", { x: 8, y: -4 }), value("Tilemap", { tile: 16, tile_h: 0, layer: 1 })])).toEqual({
      w: 16,
      h: 16,
      x: 8,
      y: -4,
      layer: 1,
    });
    expect(mapOf([value("Tilemap", { tile: 12, tile_h: 8 })])).toEqual({ w: 12, h: 8, x: 0, y: 0, layer: 0 });
    expect(mapOf([value("Transform", { x: 1, y: 1 })])).toBeNull();
  });

  it("is none in a game with no tile map: the editor makes up no cell", () => {
    expect(tileCell([], null)).toBeNull();
    expect(tileCell(null, 2)).toBeNull();
  });

  it("with several maps, is the one on the picked thing's layer, else the first", () => {
    const ground = { w: 16, h: 16, x: 0, y: 0, layer: 0 };
    const detail = { w: 8, h: 8, x: 4, y: 4, layer: 3 };
    expect(tileCell([ground, detail], 3)).toEqual({ w: 8, h: 8, x: 4, y: 4 });
    expect(tileCell([ground, detail], 7)).toEqual({ w: 16, h: 16, x: 0, y: 0 });
    expect(tileCell([detail, ground], null)).toEqual({ w: 8, h: 8, x: 4, y: 4 });
  });

  it("knows a thing's layer from the part that draws it", () => {
    expect(layerOf([value("Transform", { x: 0 }), value("Sprite", { layer: 3 })])).toBe(3);
    expect(layerOf([value("Rect", { w: 4 })])).toBe(0);
    expect(layerOf([value("Transform", { x: 0 })])).toBeNull();
  });
});

describe("the Grid's lines", () => {
  it("put a line on every cell the picture shows, in its pixels", () => {
    // World 0 to 64 across 128 pixels, a cell of 16 from 0: lines at 0, 32, 64, 96, 128.
    expect(gridLines(0, 64, 128, 16, 0)).toEqual([0, 32, 64, 96, 128]);
    // From a corner at 8: the first line inside is at world 8.
    expect(gridLines(0, 32, 64, 16, 8)).toEqual([16, 48]);
    // Down the picture y falls: world 32 at the top, 0 at the bottom.
    expect(gridLines(32, 0, 64, 16, 0)).toEqual([0, 32, 64]);
  });

  it("are not drawn where they would stand under 3 pixels apart", () => {
    expect(gridLines(0, 1000, 100, 16, 0)).toEqual([]);
    expect(gridLines(0, 64, 0, 16, 0)).toEqual([]);
  });
});

describe("Bodies and zones", () => {
  const answer = {
    step: 3,
    paused: false,
    shapes: [
      {
        entity: "e1.0",
        body: "static",
        points: [
          [0, 0],
          [10, 0],
          [10, 5],
          [0, 5],
        ],
        radius: 0,
        closed: true,
        sensor: false,
        one_way: false,
      },
      { entity: "e2.0", body: "dynamic", points: [[20, 20]], radius: 4, closed: false, sensor: false, one_way: false },
      {
        entity: "e3.0",
        body: "static",
        points: [
          [30, 0],
          [40, 0],
          [40, 8],
          [30, 8],
        ],
        radius: 0,
        closed: true,
        sensor: true,
        one_way: false,
      },
      { entity: 7, points: [] },
    ],
    contacts: [{ a: "e2.0", b: "e1.0", at: [20, 16], normal: [0, -1] }],
    joints: [{ entity: "e4.0", kind: "distance", a: [0, 10], b: [0, 20] }],
  };

  it("takes the engine's shapes and joints as they are, sensors as zones", () => {
    const bodies = bodiesOf(answer);
    expect(bodies.shapes.map((s) => [s.entity, s.sensor])).toEqual([
      ["e1.0", false],
      ["e2.0", false],
      ["e3.0", true],
    ]);
    expect(bodies.joints).toEqual([{ entity: "e4.0", kind: "distance", a: [0, 10], b: [0, 20] }]);
    expect(bodiesOf(null)).toEqual({ shapes: [], joints: [] });
  });

  it("draws an outline closed, a circle round its one point, in the picture's pixels", () => {
    const [box, ball] = bodiesOf(answer).shapes;
    // World x right, y up; the picture's y down from world 10: twice the world's size.
    const at = ([x, y]: [number, number]): [number, number] => [x * 2, (10 - y) * 2];
    expect(shapePath(box!, at, 2)).toBe("M0 20L20 20L20 10L0 10Z");
    expect(shapePath(ball!, at, 2)).toBe("M32 -20a8 8 0 1 0 16 0a8 8 0 1 0 -16 0Z");
  });
});

describe("Snap to the tiles", () => {
  it("takes the edge nearest a tile's edge within 3, and how far it goes", () => {
    // Tiles of 16 from 0: 478 goes 2 to 480; 488 is 8 from 480 and 8 from 496.
    expect(magnet([478, 488], 0, 16)).toEqual({ by: 2, at: 480 });
    // From a corner at 8 the tiles' edges stand at 8, 24, 40: 26 goes back 2 to 24.
    expect(magnet([26], 8, 16)).toEqual({ by: -2, at: 24 });
    // Neither within 3: nothing moves.
    expect(magnet([4, 12], 0, 16)).toBeNull();
    // Both within reach: the nearer wins.
    expect(magnet([18, 31], 0, 16)).toEqual({ by: 1, at: 32 });
  });

  it("knows the picked things' box in world units from the boxes the engine draws", () => {
    const view = { left: 0, right: 960, bottom: 0, top: 540 };
    // A frame twice the world's size: a box at 200, 100 (frame units, y up), 40 by 20.
    expect(edgesOf([{ x: 200, y: 100, w: 40, h: 20 }], view, 1920, 1080)).toEqual({
      left: 90,
      right: 110,
      bottom: 45,
      top: 55,
    });
    expect(edgesOf([], view, 960, 540)).toBeNull();
  });
});
