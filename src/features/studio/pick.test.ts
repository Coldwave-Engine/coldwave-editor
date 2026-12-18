import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineComponentValues } from "@/platform/ipc";

const world = vi.hoisted(() => ({
  /** What is drawn at a pixel, the one in front first; null where the engine cannot say. */
  drawn: (_x: number, _y: number): string[] | null => [],
  /** Where the engine draws each thing: its box in the frame's pixels, from the top-left corner. */
  boxes: {} as Record<string, { x: number; y: number; w: number; h: number; fills?: boolean }>,
  asked: [] as [number, number, number, number][],
  bands: [] as [number, number, number, number][],
  things: {} as Record<string, Record<string, Record<string, number | string>>>,
  /** What draws a thing, when not a picture: a 3D game's `Collider` or `Mesh`. */
  kinds: {} as Record<string, string>,
  /** The engine's own answer for a pixel (`frame.at`), and each one asked. */
  at: (_x: number, _y: number): unknown => ({ hits: [] }),
  reads: [] as string[],
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    enginePick: async (x: number, y: number, width: number, height: number) => {
      world.asked.push([x, y, width, height]);
      return world.drawn(x, y)?.map((entity) => ({ entity, name: null, kind: "Sprite", layer: 0, alpha: 255 })) ?? null;
    },
    engineBoxes: async (x: number, y: number, width: number, height: number) => {
      world.bands.push([x, y, width, height]);
      return Object.entries(world.boxes)
        .filter(([, b]) => b.x < x + width && b.x + b.w > x && b.y < y + height && b.y + b.h > y)
        .map(([entity, b]) => ({ entity, fills: false, kind: world.kinds[entity], ...b }));
    },
    engineRead: async (method: string, params: string) => {
      world.reads.push(`${method} ${params}`);
      const { x, y } = JSON.parse(params) as { x: number; y: number };
      return JSON.stringify(world.at(x, y));
    },
    engineEntity: async (id: string) =>
      Object.entries(world.things[id] ?? {}).map(([component, fields]) => ({
        component,
        fields: Object.entries(fields).map(([name, value]) => ({
          name,
          value: { kind: typeof value === "string" ? "text" : "number", value },
        })),
      })),
  },
}));

const setFieldSpy = vi.hoisted(() => vi.fn());
vi.mock("@/platform/actions", () => ({ executeAction: setFieldSpy }));

vi.mock("./store", async (original) => {
  const real = await original<typeof import("./store")>();
  return {
    ...real,
    selectEntity: (id: string | null) => real.useStudio.setState({ selection: id, also: [] }),
    selectEntities: (ids: string[]) => real.useStudio.setState({ selection: ids[0] ?? null, also: ids.slice(1) }),
  };
});

import {
  hiddenBox,
  hoverAt,
  installPick,
  linkField,
  nextPick,
  pickAt,
  pickIn,
  resetPick,
  showUnseen,
  usePick,
} from "./pick";
import { picked, useStudio } from "./store";

const parts = (thing: Record<string, Record<string, number | string>>): EngineComponentValues[] =>
  Object.entries(thing).map(([component, fields]) => ({
    component,
    fields: Object.entries(fields).map(([name, value]) => ({
      name,
      value: { kind: typeof value === "string" ? "text" : "number", value },
    })),
  })) as EngineComponentValues[];

const frame = { width: 960, height: 540 };

beforeEach(() => {
  Object.assign(world, { drawn: () => [], boxes: {}, asked: [], bands: [], things: {}, kinds: {}, reads: [] });
  world.at = () => ({ hits: [] });
  resetPick();
  useStudio.setState({
    phase: "ready",
    project: "/games/first/game.toml",
    playing: false,
    selection: null,
    also: [],
    entities: [],
    components: [],
    picture: { width: 960, height: 540 },
  } as never);
});

describe("a press picks what is seen there", () => {
  it("takes the first of what is there, and the next one down only when pressed again", () => {
    const order = ["crate", "lamp", "backdrop"];
    expect(nextPick(order, null, false)).toBe("crate");
    expect(nextPick(order, "crate", false)).toBe("crate");
    expect(nextPick(order, "crate", true)).toBe("lamp");
    expect(nextPick(order, "backdrop", true)).toBe("crate");
    // Something else was picked meanwhile: the press starts from the front.
    expect(nextPick(order, "hero", true)).toBe("crate");
    expect(nextPick([], "crate", true)).toBeNull();
  });

  it("asks the engine for the pixel from the top of the frame, and picks its first answer", async () => {
    world.drawn = () => ["crate", "backdrop"];
    await pickAt(180.4, 48);
    expect(world.asked).toEqual([[180, 492, 960, 540]]);
    expect(useStudio.getState().selection).toBe("crate");
    // Nothing is drawn there: nothing is picked.
    world.drawn = () => [];
    await pickAt(500, 300);
    expect(useStudio.getState().selection).toBeNull();
  });

  it("goes one deeper for each press at the same spot, round to the front, and starts again elsewhere", async () => {
    world.drawn = () => ["crate", "lamp", "backdrop"];
    await pickAt(180, 48);
    await pickAt(181, 49);
    expect(useStudio.getState().selection).toBe("lamp");
    await pickAt(180, 48);
    expect(useStudio.getState().selection).toBe("backdrop");
    await pickAt(180, 48);
    expect(useStudio.getState().selection).toBe("crate");
    // A press elsewhere on the same things picks the one in front, not the next.
    await pickAt(180, 48);
    await pickAt(190, 48);
    expect(useStudio.getState().selection).toBe("crate");
  });

  it("picks nothing and outlines nothing when the engine cannot say what is drawn there", async () => {
    world.drawn = () => null;
    world.boxes = { crate: { x: 172, y: 484, w: 16, h: 16 } };
    useStudio.setState({ selection: "far", entities: [{ id: "crate", name: "crate" }] } as never);
    await pickAt(180, 48);
    expect(world.asked).toHaveLength(1);
    // No box of the editor's own stands in for the engine's answer: what was picked stays picked.
    expect(useStudio.getState().selection).toBe("far");
    await hoverAt({ x: 180, y: 48 });
    expect(usePick.getState().hover).toBeNull();
  });

  it("outlines what a press would pick while the pointer is over it, not the picked thing, not while playing", async () => {
    world.drawn = () => ["crate"];
    // The engine draws the crate 16 by 16, its top-left corner 484 down the frame.
    world.boxes = { crate: { x: 172, y: 484, w: 16, h: 16 }, lamp: { x: 600, y: 100, w: 8, h: 8 } };
    await hoverAt({ x: 180, y: 48 });
    // The outline is that box, by its middle with y up: the whole frame was asked, and the crate's taken.
    expect(usePick.getState().hover).toEqual({ id: "crate", x: 180, y: 48, w: 16, h: 16, fills: false });
    expect(world.bands).toEqual([[0, 0, 960, 540]]);
    await hoverAt(null);
    expect(usePick.getState().hover).toBeNull();
    useStudio.setState({ selection: "crate" });
    await hoverAt({ x: 180, y: 48 });
    expect(usePick.getState().hover).toBeNull();
    useStudio.setState({ selection: null, playing: true });
    world.asked = [];
    await hoverAt({ x: 180, y: 48 });
    expect(world.asked).toEqual([]);
  });
});

describe("a press on a 3D game's picture", () => {
  const depth = [{ name: "Transform", fields: [{ name: "x" }, { name: "y" }, { name: "z" }] }];
  /** The engine's own answer at the picture's middle of the car game, step 20 (r185). */
  const middle = {
    hits: [
      { entity: "e1.0", kind: "Collider", projected: true, point: [1.155, 0.825, 1.708], distance: 5.724 },
      { entity: "e4.0", kind: "Collider", projected: true, point: [-0.402, 0.0, -0.288], distance: 8.386 },
    ],
  };
  beforeEach(() => {
    useStudio.setState({ components: depth, step: 20 } as never);
    world.drawn = () => ["e1.0", "e4.0"];
    world.at = () => middle;
    world.kinds = { "e1.0": "Collider", "e4.0": "Collider" };
    // As the engine answers them, from the frame's top-left: the ground passes the camera.
    world.boxes = {
      "e4.0": { x: -177395.641, y: 144.694, w: 326505.766, h: 17675.285 },
      "e1.0": { x: 377.663, y: 197.856, w: 186.565, h: 106.245 },
    };
  });

  it("picks the nearest thing, the one behind it when pressed again, and keeps where each press landed in the world", async () => {
    await pickAt(480, 270);
    expect(useStudio.getState().selection).toBe("e1.0");
    expect(world.reads).toEqual(['frame.at {"x":480,"y":270}']);
    expect(usePick.getState().landed).toEqual({ entity: "e1.0", point: [1.155, 0.825, 1.708], step: 20 });
    await pickAt(480, 270);
    expect(useStudio.getState().selection).toBe("e4.0");
    expect(usePick.getState().landed).toEqual({ entity: "e4.0", point: [-0.402, 0.0, -0.288], step: 20 });
  });

  it("clears the selection on the sky, and with Shift there changes nothing", async () => {
    await pickAt(480, 270);
    world.drawn = () => [];
    world.at = () => ({ hits: [] });
    await pickAt(480, 530, true);
    expect(useStudio.getState().selection).toBe("e1.0");
    await pickAt(480, 530);
    expect(useStudio.getState().selection).toBeNull();
    expect(usePick.getState().landed).toBeNull();
  });

  it("keeps no place from an engine that answers none, and asks a 2D game for none", async () => {
    // r183: nothing is said to be drawn at a pixel of a 3D game.
    world.drawn = () => [];
    world.at = () => ({ hits: [] });
    await pickAt(480, 270);
    expect(usePick.getState().landed).toBeNull();
    useStudio.setState({ components: [] } as never);
    world.drawn = () => ["e1.0"];
    world.reads = [];
    await pickAt(100, 100);
    expect(world.reads).toEqual([]);
    expect(usePick.getState().landed).toBeNull();
  });

  it("outlines under the pointer no box wider than the picture", async () => {
    useStudio.setState({ selection: "e1.0" });
    world.drawn = () => ["e4.0"];
    await hoverAt({ x: 480, y: 20 });
    const hover = usePick.getState().hover!;
    expect(hover).toMatchObject({ id: "e4.0", x: 480, w: 960, kind: "Collider", projected: true });
    expect(hover.y + hover.h / 2).toBeLessThanOrEqual(540);
    expect(hover.y - hover.h / 2).toBeGreaterThanOrEqual(0);
    // It fills the picture: where the pointer was is kept, for its name to stand by.
    expect(hover).toMatchObject({ fills: true });
    expect(usePick.getState().near).toEqual({ x: 480, y: 20 });
  });

  it("takes with a band the things in it, not the ground that passes the camera", async () => {
    await pickIn(300, 200, 700, 400);
    expect(picked()).toEqual(["e1.0"]);
  });
});

describe("a field that waits for a press", () => {
  const sent: unknown[] = [];
  beforeEach(() => {
    sent.length = 0;
    setFieldSpy.mockReset();
    setFieldSpy.mockImplementation(async (_id: string, arg: unknown) => void sent.push(arg));
    useStudio.setState({
      selection: "gate",
      entities: [
        { id: "gate", name: "gate" },
        { id: "spark", name: null },
        { id: "switch", name: "switch_a" },
      ],
    } as never);
  });

  it("takes the name of the first named thing pressed, not its own and not a nameless one, and stops waiting", async () => {
    linkField("Opens", "target");
    expect(usePick.getState().link).toEqual({ entity: "gate", component: "Opens", field: "target" });
    world.drawn = () => ["spark", "gate", "switch"];
    await pickAt(180, 48);
    expect(sent).toEqual([
      { component: "Opens", field: "target", value: { kind: "text", value: "switch_a" }, now: true },
    ]);
    expect(usePick.getState().link).toBeNull();
    // The press named a thing; it did not pick it.
    expect(useStudio.getState().selection).toBe("gate");
  });

  it("goes on waiting after a press on nothing with a name, and lets go when asked or when another thing is picked", async () => {
    linkField("Opens", "target");
    world.drawn = () => ["spark", "gate"];
    await pickAt(180, 48);
    expect(sent).toEqual([]);
    expect(usePick.getState().link).not.toBeNull();
    expect(useStudio.getState().selection).toBe("gate");
    // The same field asked again stops the waiting.
    linkField("Opens", "target");
    expect(usePick.getState().link).toBeNull();
    linkField("Opens", "target");
    linkField();
    expect(usePick.getState().link).toBeNull();
    const stop = installPick();
    linkField("Opens", "target");
    useStudio.setState({ selection: "switch" });
    expect(usePick.getState().link).toBeNull();
    stop();
  });

  it("outlines under the pointer what the press would name", async () => {
    linkField("Opens", "target");
    world.drawn = () => ["gate", "spark", "switch"];
    world.boxes = { switch: { x: 170, y: 480, w: 20, h: 20 } };
    await hoverAt({ x: 180, y: 48 });
    expect(usePick.getState().hover?.id).toBe("switch");
  });
});

describe("things that draw nothing", () => {
  it("are marked only when they have a place and no picture, or a picture wholly transparent", () => {
    const mark = (thing: Record<string, Record<string, number | string>>) => hiddenBox("a", parts(thing), null, frame);
    // As large as its collider, as the engine defines one: w by h, and w across for a circle.
    expect(mark({ Transform: { x: 40, y: 20 }, Collider: { shape: "box", w: 30, h: 8 } })).toEqual({
      id: "a",
      x: 40,
      y: 20,
      w: 30,
      h: 8,
    });
    expect(mark({ Transform: { x: 40, y: 20 }, Collider: { shape: "circle", w: 18, h: 16 } })).toMatchObject({
      w: 18,
      h: 18,
    });
    // A spawn point: a small mark where it stands.
    expect(mark({ Transform: { x: 40, y: 20 } })).toMatchObject({ w: 12, h: 12 });
    const sprite = { Transform: { x: 480, y: 270 }, Sprite: { w: 960, h: 540 } };
    expect(mark(sprite)).toBeNull();
    // Made wholly transparent it draws nothing, and what it would draw is not the editor's to work out: a mark.
    expect(mark({ ...sprite, Opacity: { alpha: 0 } })).toMatchObject({ x: 480, y: 270, w: 12, h: 12 });
    expect(mark({ ...sprite, Opacity: { alpha: 0.4 } })).toBeNull();
    expect(mark({ Transform: { x: 1, y: 1 }, Text: { size: 8 } })).toBeNull();
    expect(mark({ Transform: { x: 1, y: 1 }, Camera: { zoom: 2 } })).toBeNull();
    expect(mark({ Match: { score: 1 } })).toBeNull();
    // A node of the interface is laid out, not placed: it is not marked in the picture.
    expect(mark({ Transform: { x: 1, y: 1 }, Node: { w: 240, h: 40 } })).toBeNull();
  });

  it("have no mark worked out from x and y in a 3D game, where a place has depth", () => {
    // The car game's post as r183 answers it: a place of three numbers, a turn and a scale.
    const post = {
      Transform: { x: 3, y: 2, z: -2, qx: 0, qy: 0, qz: 0, qw: 1, sx: 0.2, sy: 0.2, sz: 0.2 },
      Collider: { shape: "box", w: 0.2, h: 0.2, d: 0.2 },
    };
    expect(hiddenBox("a", parts(post), null, frame)).toBeNull();
    expect(hiddenBox("a", parts({ Transform: post.Transform }), { x: 0, y: 0, zoom: 1 }, frame)).toBeNull();
  });

  it("stand on the frame where the camera shows them, and where they are placed under Screen", () => {
    const view = { x: 160, y: 90, zoom: 3 };
    const spawn = { Transform: { x: 170, y: 100 } };
    expect(hiddenBox("a", parts(spawn), view, frame)).toEqual({ id: "a", x: 510, y: 300, w: 36, h: 36 });
    expect(hiddenBox("a", parts({ ...spawn, Screen: {} }), view, frame)).toEqual({
      id: "a",
      x: 170,
      y: 100,
      w: 12,
      h: 12,
    });
  });

  it("are never picked by a press, until Unseen is on: then after everything drawn there", async () => {
    world.things = {
      trigger: { Transform: { x: 180, y: 48 }, Collider: { w: 40, h: 40 } },
      crate: { Transform: { x: 180, y: 48 }, Sprite: { w: 16, h: 16 } },
    };
    useStudio.setState({
      entities: [
        { id: "trigger", name: "trigger" },
        { id: "crate", name: "crate" },
      ],
    } as never);
    world.drawn = (x) => (Math.abs(x - 180) <= 8 ? ["crate"] : []);
    await pickAt(195, 48);
    expect(useStudio.getState().selection).toBeNull();
    await showUnseen(true);
    expect(usePick.getState().hidden.map((b) => b.id)).toEqual(["trigger"]);
    await pickAt(195, 48);
    expect(useStudio.getState().selection).toBe("trigger");
    // Where the crate is drawn too, the crate is the first press and the trigger the second.
    await pickAt(180, 48);
    expect(useStudio.getState().selection).toBe("crate");
    await pickAt(180, 48);
    expect(useStudio.getState().selection).toBe("trigger");
    await showUnseen(false);
    expect(usePick.getState()).toMatchObject({ unseen: false, hidden: [] });
  });
});

describe("a band drawn on the picture", () => {
  beforeEach(() => {
    // In the frame's pixels from its top-left corner: a crate and a lamp low on the left, a
    // backdrop over everything, a far thing at the top right.
    world.boxes = {
      crate: { x: 172, y: 484, w: 16, h: 16 },
      lamp: { x: 200, y: 470, w: 8, h: 30 },
      backdrop: { x: 0, y: 0, w: 960, h: 540, fills: true },
      far: { x: 900, y: 10, w: 20, h: 20 },
    };
  });

  it("asks the engine for the band from the frame's top, and picks what is drawn in it but not what fills the frame", async () => {
    // Two opposite corners in frame units, y up, drawn from the lower right to the upper left.
    await pickIn(215.2, 30.5, 165.7, 75);
    expect(world.bands).toEqual([[165, 465, 51, 45]]);
    expect(picked()).toEqual(["crate", "lamp"]);
    // With Shift it adds to what is picked.
    await pickIn(890, 500, 930, 535, true);
    expect(picked()).toEqual(["crate", "lamp", "far"]);
    // A band round nothing picks nothing; the backdrop is reached by a press.
    await pickIn(400, 200, 500, 300);
    expect(picked()).toEqual([]);
  });

  it("reaches past the frame's edge without asking for what is outside it", async () => {
    await pickIn(-40, -20, 190, 2000);
    expect(world.bands).toEqual([[0, 0, 190, 540]]);
    expect(picked()).toEqual(["crate"]);
  });

  it("takes the marks of what draws nothing while Unseen shows them", async () => {
    world.things = { spawn: { Transform: { x: 190, y: 50 } } };
    useStudio.setState({ entities: [{ id: "spawn", name: "spawn" }] } as never);
    await pickIn(160, 30, 196, 70);
    expect(picked()).toEqual(["crate"]);
    await showUnseen(true);
    await pickIn(160, 30, 196, 70);
    expect(picked()).toEqual(["crate", "spawn"]);
  });
});
