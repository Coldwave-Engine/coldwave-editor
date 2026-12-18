import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  sets: [] as string[],
  kept: [] as string[],
  rows: "....\n.C..\n####\n",
  legend: "#=",
  refuse: false,
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineEntity: async (id: string) =>
      id === "9"
        ? [
            {
              component: "Transform",
              fields: [
                { name: "x", value: { kind: "number", value: 240 } },
                { name: "y", value: { kind: "number", value: 135 } },
              ],
            },
            { component: "Camera", fields: [{ name: "zoom", value: { kind: "number", value: 2 } }] },
          ]
        : [
            {
              component: "Transform",
              fields: [
                { name: "x", value: { kind: "number", value: 0 } },
                { name: "y", value: { kind: "number", value: 0 } },
              ],
            },
            {
              component: "Tilemap",
              fields: [
                { name: "image", value: { kind: "text", value: "art/tiles.png" } },
                { name: "tile", value: { kind: "int", value: 16 } },
                { name: "tile_h", value: { kind: "int", value: 0 } },
                { name: "legend", value: { kind: "text", value: world.legend } },
                { name: "rows", value: { kind: "text", value: world.rows } },
              ],
            },
            {
              component: "TileCollider",
              fields: [
                { name: "solid", value: { kind: "text", value: "#" } },
                { name: "one_way", value: { kind: "text", value: "=" } },
              ],
            },
          ],
    engineKeepValue: async (
      scene: string,
      name: string,
      component: string,
      field: string,
      value: { value: string },
    ) => {
      world.kept.push(`${scene} ${name} ${component}.${field}=${JSON.stringify(value.value)}`);
      return world.kept.length;
    },
    fsReadText: async () => `[ground]\nTransform = { x = 0, y = 0 }\n\n[ground.Tilemap]\nrows = """\n....\n"""\n`,
  },
}));

vi.mock("./store", async (original) => ({
  ...(await original<typeof import("./store")>()),
  selectEntity: () => {},
  setFields: async (writes: { component: string; field: string; value: { value: string } }[]) => {
    if (world.refuse) return false;
    for (const w of writes) {
      world.sets.push(`${w.field}=${JSON.stringify(w.value.value)}`);
      if (w.field === "rows") world.rows = w.value.value;
      if (w.field === "legend") world.legend = w.value.value;
    }
    return true;
  },
}));

import {
  paintPress,
  pickChar,
  pickTile,
  resetPaint,
  sceneCount,
  setBrushSize,
  setPaintTool,
  startPaint,
  stepBrushSize,
  stopPaint,
  usePaint,
} from "./paint";
import { useStudio } from "./store";
import { rowsText } from "./tiles";
import { resetTweaks } from "./tweaks";

// The camera looks at (240, 135) twice as close: the map's corner is the frame's corner, a cell 32 px.
const cell = (col: number, rowFromTop: number) => ({ x: col * 32 + 16, y: (2 - rowFromTop) * 32 + 16 });
const rows = () => rowsText(usePaint.getState().map!);

beforeEach(async () => {
  Object.assign(world, { sets: [], kept: [], rows: "....\n.C..\n####\n", legend: "#=", refuse: false });
  resetPaint();
  resetTweaks();
  useStudio.setState({
    phase: "ready",
    playing: false,
    project: "/game/game.toml",
    scene: "room.toml",
    selection: "7",
    picture: { width: 960, height: 540 },
    entities: [
      { id: "7", name: "ground" },
      { id: "9", name: "camera" },
    ],
  } as never);
  await startPaint();
});

describe("painting a tilemap", () => {
  it("starts on the picked thing's map with its first tile, under the game's camera", () => {
    const s = usePaint.getState();
    expect(s).toMatchObject({ entity: "7", image: "art/tiles.png", char: "#", tool: "brush", solid: "#", oneWay: "=" });
    expect(s.view).toEqual({ x: 240, y: 135, zoom: 2 });
  });

  it("writes each cell of a stroke to the game as it goes, and the scene file once at its end", async () => {
    const pressed = paintPress("down", cell(0, 0).x, cell(0, 0).y);
    // The cell is the brush's at once, before the game has answered.
    expect(rows()).toBe("#...\n.C..\n####\n");
    expect(usePaint.getState().fresh).toEqual({ "0,0": "#" });
    await pressed;
    await paintPress("move", cell(3, 0).x, cell(3, 0).y);
    expect(rows()).toBe("####\n.C..\n####\n");
    expect(world.kept).toEqual([]);
    await paintPress("up", 0, 0);
    expect(world.sets.at(-1)).toBe('rows="####\\n.C..\\n####\\n"');
    expect(world.kept).toEqual(['room.toml ground Tilemap.rows="####\\n.C..\\n####\\n"']);
    expect(usePaint.getState().fresh).toEqual({});
    // A second stroke is a second step.
    await paintPress("down", cell(0, 1).x, cell(0, 1).y, { erase: true });
    await paintPress("up", 0, 0);
    expect(world.kept).toHaveLength(1);
    await paintPress("down", cell(1, 1).x, cell(1, 1).y, { erase: true });
    await paintPress("up", 0, 0);
    expect(world.kept[1]).toBe('room.toml ground Tilemap.rows="####\\n....\\n####\\n"');
  });

  it("a press that changes nothing writes nothing", async () => {
    await paintPress("down", cell(0, 2).x, cell(0, 2).y);
    await paintPress("up", 0, 0);
    expect(world.sets).toEqual([]);
    expect(world.kept).toEqual([]);
  });

  it("fills what is joined, and draws a rectangle only when the button comes up", async () => {
    pickChar("=");
    setPaintTool("fill");
    await paintPress("down", cell(0, 0).x, cell(0, 0).y);
    await paintPress("up", 0, 0);
    expect(rows()).toBe("====\n=C==\n####\n");
    setPaintTool("rect");
    pickChar("#");
    await paintPress("down", cell(2, 0).x, cell(2, 0).y);
    await paintPress("move", cell(3, 1).x, cell(3, 1).y);
    expect(usePaint.getState().rect).toEqual({ a: { col: 2, row: 0 }, b: { col: 3, row: 1 } });
    expect(rows()).toBe("====\n=C==\n####\n");
    await paintPress("up", 0, 0);
    expect(rows()).toBe("==##\n=C##\n####\n");
    expect(world.kept).toHaveLength(2);
  });

  it("picks what is under the pointer with Alt: a tile, the game's own mark, or nothing", async () => {
    await paintPress("down", cell(1, 1).x, cell(1, 1).y, { alt: true });
    expect(usePaint.getState()).toMatchObject({ char: "C", tool: "brush" });
    await paintPress("down", cell(3, 0).x, cell(3, 0).y);
    await paintPress("up", 0, 0);
    expect(rows()).toBe("...C\n.C..\n####\n");
    await paintPress("down", cell(0, 0).x, cell(0, 0).y, { alt: true });
    expect(usePaint.getState().tool).toBe("erase");
    expect(world.kept).toHaveLength(1);
  });

  it("gives a tile of the sheet with no character one, in the game and in the scene file", async () => {
    await pickTile(3);
    const legend = usePaint.getState().map!.legend;
    expect(legend).toHaveLength(4);
    expect(usePaint.getState().char).toBe(legend[3]);
    expect(world.sets).toEqual([`legend=${JSON.stringify(legend)}`]);
    expect(world.kept).toEqual([`room.toml ground Tilemap.legend=${JSON.stringify(legend)}`]);
  });

  it("says so when the game does not take a stroke, and ends when the thing is let go", async () => {
    world.refuse = true;
    await paintPress("down", cell(0, 0).x, cell(0, 0).y);
    await paintPress("up", 0, 0);
    expect(usePaint.getState().problem).not.toBeNull();
    stopPaint();
    expect(usePaint.getState().entity).toBeNull();
    // Outside painting the pointer does nothing here.
    await paintPress("down", cell(0, 0).x, cell(0, 0).y);
    expect(usePaint.getState().map).toBeNull();
  });

  it("knows the line of the scene file the map's top row is written on", async () => {
    await vi.waitFor(() => expect(usePaint.getState().rowsAt).toBe(5));
  });

  it("paints a square of the brush's size along a stroke, as one step", async () => {
    setBrushSize(2);
    expect(usePaint.getState().size).toBe(2);
    await paintPress("down", cell(0, 0).x, cell(0, 0).y);
    await paintPress("move", cell(1, 0).x, cell(1, 0).y);
    await paintPress("up", 0, 0);
    expect(rows()).toBe("###.\n###.\n####\n");
    expect(world.kept).toHaveLength(1);
    // A size the brush does not have is not taken; the step keys go one size up or down.
    setBrushSize(4);
    expect(usePaint.getState().size).toBe(2);
    stepBrushSize(1);
    stepBrushSize(1);
    stepBrushSize(1);
    expect(usePaint.getState().size).toBe(5);
    stepBrushSize(-1);
    expect(usePaint.getState().size).toBe(3);
    // Erase and fill are one cell whatever the brush.
    setPaintTool("erase");
    await paintPress("down", cell(1, 1).x, cell(1, 1).y);
    await paintPress("up", 0, 0);
    expect(rows()).toBe("###.\n#.#.\n####\n");
  });

  it("says what the last stroke changed, and the stroke under way from where it began", async () => {
    expect(usePaint.getState().last).toBeNull();
    await paintPress("down", cell(0, 0).x, cell(0, 0).y);
    expect(usePaint.getState().before).toEqual(["....", ".C..", "####"]);
    await paintPress("move", cell(2, 0).x, cell(2, 0).y);
    await paintPress("up", 0, 0);
    expect(usePaint.getState()).toMatchObject({
      before: null,
      last: { tool: "brush", tiles: 3, rows: [0], first: 0, last: 2 },
    });
    // A right-button stroke erased, whatever the tool.
    await paintPress("down", cell(1, 1).x, cell(1, 1).y, { erase: true });
    await paintPress("up", 0, 0);
    expect(usePaint.getState().last).toMatchObject({ tool: "erase", tiles: 1, rows: [1] });
    // A stroke that changes nothing leaves the last one as it was.
    await paintPress("down", cell(0, 2).x, cell(0, 2).y);
    await paintPress("up", 0, 0);
    expect(usePaint.getState().last).toMatchObject({ tool: "erase" });
  });

  it("keeps the tool and the brush's size for the next time", async () => {
    setPaintTool("rect");
    setBrushSize(3);
    stopPaint();
    await startPaint();
    expect(usePaint.getState()).toMatchObject({ tool: "rect", size: 3 });
  });

  it("counts a tile over the whole scene: every map cut from the same sheet, by its own character", () => {
    const map = { legend: "#=", lines: ["##..", "=..."] };
    const others = [
      { legend: "x#", lines: ["xx##"], image: "art/tiles.png" },
      { legend: "#", lines: ["####"], image: "art/other.png" },
      { legend: "", lines: ["C..C"], image: "art/tiles.png" },
    ];
    expect(sceneCount(map, "art/tiles.png", others, "#")).toBe(4);
    expect(sceneCount(map, "art/tiles.png", others, "=")).toBe(3);
    // A mark is counted wherever it is written.
    expect(sceneCount({ legend: "#", lines: ["C..."] }, "art/tiles.png", others, "C")).toBe(3);
  });

  it("paints the scene's map when the picked thing has none", async () => {
    stopPaint();
    // The camera (9) is picked: it has no map; the scene's map is the ground's (7).
    useStudio.setState({ selection: "9" } as never);
    await startPaint();
    expect(usePaint.getState().entity).toBe("7");
  });
});
