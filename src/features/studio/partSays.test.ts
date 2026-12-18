import { describe, expect, it } from "vitest";
import type { EngineComponentValues, EngineValue } from "@/platform/ipc";
import { choicesOf, rowsOf } from "./partRows";
import { frameFit, framesSay, partSays, spriteCut } from "./partSays";
import { WORDED } from "./partWords";
import { changedKey, setByHand } from "./tweaks";

const n = (value: number): EngineValue => ({ kind: "number", value });
const i = (value: number): EngineValue => ({ kind: "int", value });
const b = (value: boolean): EngineValue => ({ kind: "bool", value });
const t = (value: string): EngineValue => ({ kind: "text", value });
const part = (component: string, fields: Record<string, EngineValue>): EngineComponentValues => ({
  component,
  fields: Object.entries(fields).map(([name, value]) => ({ name, value })),
});

const fieldsOf = (values: EngineComponentValues) => Object.fromEntries(values.fields.map((f) => [f.name, f.value]));

/** Ballast's hero as engine r180 answers `world.get`, in the order `world.components` lists the fields. */
const hero = {
  Transform: part("Transform", { x: n(120), y: n(28) }),
  Sprite: part("Sprite", {
    image: t("art/hero.png"),
    frame: t(""),
    w: n(0),
    h: n(0),
    src_x: i(0),
    src_y: i(0),
    src_w: i(16),
    src_h: i(24),
    tint: i(16777215),
    flip_x: b(false),
    flip_y: b(false),
    layer: i(3),
  }),
  Collider: part("Collider", {
    shape: t("capsule"),
    w: n(12),
    h: n(24),
    points: t(""),
    sensor: b(false),
    senses: t("moving"),
    one_way: b(false),
    layer: i(2),
  }),
  // r182, at step 0: the hero stands on the floor and the engine has not stepped, so `grounded` is still false.
  Mover: part("Mover", {
    vx: n(0),
    vy: n(0),
    grounded: b(false),
    crushed: b(false),
    slope: n(50),
    step: n(0),
    air: n(0),
    push: n(2),
    mass: n(1),
    drop: b(false),
  }),
};
/** art/hero.png: 128 by 24. */
const sheet = { w: 128, h: 24 };

describe("what a folded part says", () => {
  it("says the real hero's parts in words, never its values in a row", () => {
    expect(partSays(hero.Transform)).toBe("position");
    expect(partSays(hero.Sprite, undefined, { sheet })).toBe("hero.png · 8 frames · 16 × 24");
    expect(partSays(hero.Collider)).toBe("capsule 12 × 24");
    expect(partSays(hero.Mover)).toBe("walks slopes to 50° · pushes at 2");
  });

  it("says where a walker stands only once the game has stepped, as the engine then holds it", () => {
    // Before the first step the engine has worked nothing out: the hero on the floor is not "in the air".
    expect(partSays(hero.Mover)).not.toContain("in the air");
    expect(partSays(hero.Mover, undefined, { stepped: true })).toBe("walks slopes to 50° · pushes at 2 · in the air");
    const after = part("Mover", { ...fieldsOf(hero.Mover), grounded: b(true) });
    expect(partSays(after)).toBe("walks slopes to 50° · pushes at 2");
    expect(partSays(after, undefined, { stepped: true })).toBe("walks slopes to 50° · pushes at 2 · on the ground");
    const stairs = part("Mover", { slope: n(40), step: n(4), push: n(0), mass: n(2), crushed: b(true) });
    expect(partSays(stairs, undefined, { stepped: true })).toBe(
      "walks slopes to 40° · steps of 4 · pushes nothing · weighs 2 · crushed",
    );
  });

  it("says of a picture only what is known: the cut's size before the file is read, the file alone when nothing is cut", () => {
    expect(partSays(hero.Sprite)).toBe("hero.png · 16 × 24");
    const whole = part("Sprite", { image: t("art/glow.png"), src_w: i(0), src_h: i(0) });
    expect(partSays(whole)).toBe("glow.png");
    expect(partSays(whole, undefined, { sheet: { w: 72, h: 72 } })).toBe("glow.png · 1 frame · 72 × 72");
    expect(framesSay(part("Sprite", { image: t("a.atlas.toml") }), null)).toBe("");
  });

  it("counts frames only on a sheet that is one strip of the thing's cut, never by dividing a sheet of many sizes", () => {
    // Ballast's art/things.png is 256 by 128 and holds cuts of many sizes: it is no grid of any one of them.
    const things = { w: 256, h: 128 };
    const cut = (x: number, y: number, w: number, h: number) =>
      part("Sprite", { image: t("art/things.png"), src_x: i(x), src_y: i(y), src_w: i(w), src_h: i(h) });
    expect(partSays(cut(16, 0, 14, 14), undefined, { sheet: things })).toBe("things.png · 14 × 14"); // ballast
    expect(partSays(cut(0, 0, 16, 16), undefined, { sheet: things })).toBe("things.png · 16 × 16"); // crate
    expect(partSays(cut(0, 40, 108, 6), undefined, { sheet: things })).toBe("things.png · 108 × 6"); // plank
    expect(partSays(cut(240, 0, 6, 76), undefined, { sheet: things })).toBe("things.png · 6 × 76"); // post
    expect(partSays(cut(160, 0, 28, 6), undefined, { sheet: things })).toBe("things.png · 28 × 6"); // switch_a
    expect(framesSay(cut(16, 0, 14, 14), things)).toBe("14 × 14");
    // One row of the cut, the cut on a frame's edge: a strip, and its frames are counted. A column too.
    expect(framesSay(cut(32, 0, 16, 24), sheet)).toBe("8 frames · 16 × 24");
    expect(framesSay(cut(0, 48, 16, 24), { w: 16, h: 96 })).toBe("4 frames · 16 × 24");
    // A cut that starts between two frames, or does not divide the strip, is no frame of it.
    expect(framesSay(cut(5, 0, 16, 24), sheet)).toBe("16 × 24");
    expect(framesSay(cut(0, 0, 24, 24), { w: 128, h: 24 })).toBe("24 × 24");
    // A grid of many rows is not known to be the thing's frames.
    expect(framesSay(cut(0, 0, 16, 16), { w: 64, h: 64 })).toBe("16 × 16");
  });

  it("cuts a sprite's frame as the engine does: 0 is everything to the right, everything below", () => {
    expect(spriteCut(hero.Sprite, null)).toEqual([0, 0, 16, 24]);
    const strip = part("Sprite", { src_x: i(32), src_y: i(0), src_w: i(0), src_h: i(0) });
    expect(spriteCut(strip, null)).toBeNull();
    expect(spriteCut(strip, sheet)).toEqual([32, 0, 96, 24]);
  });

  it("says a shape's kind from what the fields mean", () => {
    expect(partSays(part("Collider", { shape: t("circle"), w: n(8), h: n(16), sensor: b(true) }))).toBe(
      "sensor · circle 8",
    );
    expect(partSays(part("Collider", { shape: t("box"), w: n(24), h: n(5), one_way: b(true) }))).toBe(
      "one way · box 24 × 5",
    );
  });

  it("says a 3D place's turn and size, which a 2D one does not hold", () => {
    const fields = Object.fromEntries("x y z qx qy qz qw sx sy sz".split(" ").map((name) => [name, n(0)]));
    expect(partSays(part("Transform", fields))).toBe("place, turn, size");
  });

  it("says a part of the game's own by its fields' labels, a colour as its hex", () => {
    // Ballast's Game, declared in game.toml, as r182 holds it on the title screen.
    const game = part("Game", { a: b(false), b: b(false), c: b(false), falls: i(0), mode: t("title"), room: i(1) });
    const declared = { file: "game.toml", line: 78 };
    const schema = { name: "Game", declared, fields: [] };
    expect(partSays(game, schema)).toBe("A no · B no · C no · Falls 0 · Mode title · Room 1");
    const paint = part("Paint", { trail: i(0xff8800), on: b(false) });
    const painted = {
      name: "Paint",
      declared,
      fields: [{ name: "trail", ty: "i32", default: i(0), role: "color", range: null }],
    };
    expect(partSays(paint, painted)).toBe("Trail #ff8800 · On no");
    // A part of the game's own that takes an engine part's name is still the game's.
    expect(partSays(part("Button", { lives: i(3) }), { name: "Button", declared, fields: [] })).toBe("Lives 3");
  });
});

describe("the engine's parts in words", () => {
  const says = (component: string, fields: Record<string, EngineValue>, stepped = false) =>
    partSays(part(component, fields), undefined, { stepped });

  it("never lists a part's fields by their raw names: Ballast's things as r182 holds them", () => {
    // What the walk read: "Alpha 1", "Alpha 0 · X 1 · Y 1", "Event again · Off no", "Add 1", "Parent again · W 0 · H 0".
    expect(says("Opacity", { alpha: n(1) })).toBe("shown in full");
    expect(says("Button", { event: t("again"), off: b(false) })).toBe("sends again");
    expect(says("Blend", { add: n(1) })).toBe("adds as light");
    const node = { parent: t("again"), w: n(0), h: n(0), order: i(0), shown: b(true), focus: b(true) };
    expect(says("Node", node)).toBe("in again · sized by what it holds");
    const pause = { parent: t(""), w: n(272), h: n(204), shown: b(false), modal: b(true), locked: b(false) };
    expect(says("Node", pause)).toBe("in the frame · 272 × 204 · hidden · modal");
    expect(says("Rect", { w: n(240), h: n(36), color: i(16777215), layer: i(41) })).toBe("240 × 36 · #ffffff");
    expect(says("Shadow", { color: i(724242), x: n(2), y: n(-2) })).toBe("#0b0d12 · 2 right, 2 down");
    expect(says("Camera", { zoom: n(2) })).toBe("zoom 2×");
    expect(says("Stack", { dir: t("down"), gap: n(8), pad: n(16), align: n(0.5) })).toBe("down · gap 8 · pad 16");
    const anchor = { x: n(0.5), y: n(0.5), dx: n(0), dy: n(8), stretch_x: b(false), stretch_y: b(false) };
    expect(says("Anchor", anchor)).toBe("centred · 8 up");
    expect(says("TileCollider", { solid: t("#=%"), one_way: t("-"), layer: i(1) })).toBe("solid #=% · one way -");
    const rows = "##############################\n#............................#\n##############################";
    const map = { image: t("art/tiles.png"), tile: i(16), tile_h: i(0), legend: t("#=%-^"), rows: t(rows) };
    expect(says("Tilemap", map)).toBe("tiles.png · 30 × 3 tiles · tiles of 16 × 16");
  });

  it("says what the interface writes only once the game has stepped", () => {
    // `again` on the title screen: its menu is hidden, and the engine holds alpha 0 before any step.
    const inherit = { alpha: n(0), x: n(1), y: n(1) };
    expect(says("Inherit", inherit)).toBe("written by the interface");
    expect(says("Inherit", inherit, true)).toBe("hidden");
    expect(says("Inherit", { alpha: n(0.5), x: n(2), y: n(2) }, true)).toBe("50% shown · 2× the size");
  });

  it("says a text with nothing written so, a short one itself, and a long one by how much there is", () => {
    // hud_room, foot and small of Ballast's common.toml.
    const text = (text: string) => ({ text: t(text), size: i(2), color: i(9149364), align: n(0.5), layer: i(30) });
    expect(says("Text", text(""))).toBe("no text yet · size 2");
    expect(says("Text", text("R: THE ROOM AGAIN   ESCAPE: PAUSE"))).toBe(
      "“R: THE ROOM AGAIN   ESCAPE: PAUSE” · size 2",
    );
    expect(says("Text", text("ARROWS OR A D: WALK   SPACE: JUMP   DOWN: DROP"))).toBe("46 characters of text · size 2");
    expect(says("Text", text("ONE\nTWO"))).toBe("2 lines of text · size 2");
  });

  it("says physics parts by what they are made of", () => {
    // Ballast's crate and hatch, and its plank's hinge.
    const body = { kind: t("dynamic"), vx: n(0), vy: n(0), spin: n(0), gravity: n(1), damping: n(0), fixed: b(true) };
    expect(says("Body", body)).toBe("dynamic · does not turn");
    expect(says("Body", { ...body, kind: t("kinematic"), fixed: b(false), gravity: n(0) })).toBe(
      "kinematic · no gravity",
    );
    const joint = {
      kind: t("revolute"),
      from: t(""),
      to: t(""),
      limit: b(true),
      min: n(-20),
      max: n(20),
      power: n(0),
      spring: n(0),
      collide: b(false),
    };
    expect(says("Joint", joint)).toBe("revolute · to the world · -20° to 20°");
    expect(says("Joint", { ...joint, kind: t("distance"), to: t("crate"), limit: b(false), spring: n(2) })).toBe(
      "distance · to crate · sprung",
    );
    expect(says("Collider", { shape: t("polygon"), w: n(16), h: n(16), points: t("0,0 8,0 4,6") })).toBe(
      "polygon of 3 corners",
    );
    expect(says("Collider", { shape: t("box"), w: n(1), h: n(2), d: n(3) })).toBe("box 1 × 2 × 3");
  });

  it("has words for every part the engine lists (r182, a 2D game and a 3D one), a marker apart", () => {
    const listed =
      "Transform Rect Sprite Text Tilemap Camera Pass Screen Opacity Tint Rotation Shadow Pivot Blend Slice YSort Scale Shape Repeat Wrap Spin Clip Tween Body Collider TileCollider Mover Joint Parent Node Anchor Stack Grid Button Slider Choice Toggle Bar Inherit Font Mesh Light Material";
    const markers = ["Screen", "Repeat"];
    const worded = new Set([...WORDED, "Transform", "Sprite"]);
    expect(listed.split(" ").filter((name) => !worded.has(name))).toEqual(markers);
  });

  it("says the rest each in its own words", () => {
    expect(says("Opacity", { alpha: n(0.5) })).toBe("50% shown");
    expect(says("Opacity", { alpha: n(0) })).toBe("hidden");
    expect(says("Tint", { color: i(0xffffff) })).toBe("white, which changes nothing");
    expect(says("Tint", { color: i(0xff8800) })).toBe("#ff8800");
    expect(says("Rotation", { angle: n(90) })).toBe("turned 90°");
    expect(says("Rotation", { angle: n(0) })).toBe("not turned");
    expect(says("Pivot", { x: n(-10), y: n(0) })).toBe("10 left");
    expect(says("Pivot", { x: n(0), y: n(0) })).toBe("at the centre");
    expect(says("Blend", { add: n(0.25) })).toBe("25% light");
    expect(says("Slice", { left: i(4), right: i(4), top: i(4), bottom: i(4) })).toBe("border of 4 all round");
    expect(says("Slice", { left: i(4), right: i(4), top: i(2), bottom: i(6) })).toBe(
      "left 4 · right 4 · top 2 · bottom 6",
    );
    expect(says("YSort", { foot: n(-12) })).toBe("feet 12 below");
    expect(says("Scale", { x: n(1), y: n(1) })).toBe("its own size");
    expect(says("Scale", { x: n(1.3), y: n(1) })).toBe("1.3× wide · 1× tall");
    const ring = {
      kind: t("ring"),
      w: n(24),
      h: n(24),
      width: n(2),
      from: n(0),
      to: n(360),
      dash: n(0),
      color: i(0xffffff),
    };
    expect(says("Shape", ring)).toBe("ring 24 × 24 · 2 thick · #ffffff");
    expect(says("Shape", { ...ring, kind: t("line"), dash: n(4) })).toBe(
      "line 24 long · 2 thick · dashes of 4 · #ffffff",
    );
    expect(says("Shape", { ...ring, kind: t("disc"), from: n(45), to: n(180) })).toBe(
      "disc 24 × 24 · 45° to 180° · #ffffff",
    );
    expect(says("Font", { style: t("body") })).toBe("style body");
    expect(says("Font", { style: t("") })).toBe("the built-in font");
    expect(says("Wrap", { w: n(200) })).toBe("wraps at 200");
    expect(says("Spin", { rate: n(90), axis_z: n(1) })).toBe("90° a second");
    expect(says("Clip", { name: t("run"), time: n(0.4), speed: n(2), frame: i(3) })).toBe("run · 2× speed");
    expect(says("Clip", { name: t(""), speed: n(1) })).toBe("plays nothing");
    const tween = {
      component: t("Opacity"),
      field: t("alpha"),
      from: n(0),
      to: n(1),
      seconds: n(0.5),
      ease: t("linear"),
      loop: t(""),
    };
    expect(says("Tween", tween)).toBe("Opacity alpha · 0 to 1 · 0.5 s · linear");
    expect(says("Parent", { of: t("crate") })).toBe("under crate");
    expect(says("Grid", { columns: i(2), row: n(24), gap: n(4), pad: n(0) })).toBe("2 columns · rows of 24 · gap 4");
    expect(says("Button", { event: t(""), off: b(true) })).toBe("sends nothing · off");
    expect(says("Slider", { value: n(0.3), min: n(0), max: n(1), step: n(0.1), event: t("volume") })).toBe(
      "0 to 1 · by 0.1 · sends volume",
    );
    expect(says("Choice", { options: t("Low|Medium|High"), index: i(0), event: t("quality") })).toBe(
      "choice of 3 · sends quality",
    );
    expect(says("Toggle", { on: b(true), event: t("mute"), mark: t("") })).toBe("on · sends mute");
    expect(says("Bar", { value: n(0), min: n(0), max: n(1), fill: t("hp_fill") })).toBe("0 to 1 · fills hp_fill");
    expect(says("Pass", { of: t("bright"), threshold: n(0.6), strength: n(1) })).toBe(
      "bright · threshold 0.6 · strength 1",
    );
    expect(says("Camera", { zoom: n(1), fov: n(60), near: n(0.1), far: n(0) })).toBe(
      "zoom 1× · 60° from bottom to top",
    );
    // Its material and tint are said by the Material group under it, not here.
    expect(says("Mesh", { file: t("racers/halo.glb"), tint: i(0xd9b98a), material: t("road") })).toBe("halo.glb");
    // A light as the depth frame says it: its kind and its colour's six letters.
    expect(says("Light", { kind: t("point"), color: i(0xffffff), energy: n(1), range: n(10) })).toBe("point · ffffff");
    // A model with the parts the cook makes of it, once those are read.
    const model = part("Mesh", { file: t("box.glb"), tint: i(0xffffff), material: t("") });
    expect(partSays(model, undefined, { parts: 1 })).toBe("box.glb · 1 part");
    expect(partSays(model, undefined, { parts: 3 })).toBe("box.glb · 3 parts");
    expect(says("Sprite", { image: t(""), frame: t("") })).toBe("no picture");
    expect(says("Sprite", { image: t("ui.atlas.toml"), frame: t("heart") })).toBe("ui.atlas.toml · frame heart");
  });
});

describe("a thing's frame in a small box", () => {
  it("is drawn at the largest whole scale that fits, and smoothed only when made smaller by no whole step", () => {
    // The hero's 16 by 24 in the head's 26: once, where 44 of 52 device pixels made each art pixel 1.83 wide.
    expect(frameFit(16, 24, 26)).toEqual({ scale: 1, smooth: false });
    expect(frameFit(16, 24, 36)).toEqual({ scale: 1, smooth: false });
    expect(frameFit(14, 14, 26)).toEqual({ scale: 1, smooth: false });
    expect(frameFit(6, 6, 26)).toEqual({ scale: 4, smooth: false });
    expect(frameFit(13, 5, 26)).toEqual({ scale: 2, smooth: false });
    // Larger than the box: made smaller to fit, its pixels kept sharp only where each takes a whole share.
    expect(frameFit(52, 20, 26)).toEqual({ scale: 0.5, smooth: false });
    expect(frameFit(108, 6, 26)).toEqual({ scale: 26 / 108, smooth: true });
    expect(frameFit(6, 76, 26)).toEqual({ scale: 26 / 76, smooth: true });
  });
});

describe("a part's rows", () => {
  it("puts a sprite's two flips and its tint on one row, where the engine lists the tint", () => {
    const rows = rowsOf(hero.Sprite);
    const said = (r: (typeof rows)[number]) =>
      r.kind === "one" ? r.name : r.kind === "head" ? r.title : r.names.join("+");
    expect(rows.map(said)).toEqual([
      "image",
      "frame",
      "w+h",
      "src_x+src_y",
      "src_w+src_h",
      "flip_x+flip_y+tint",
      "layer",
    ]);
    expect(rows.find((r) => r.kind === "pair" && r.names[0] === "flip_x")).toMatchObject({ marks: ["X", "Y", "Tint"] });
  });

  it("offers the engine's short lists, and keeps a value that is not in one", () => {
    expect(choicesOf("Collider", "shape", "capsule")).toEqual(["box", "circle", "capsule", "polygon"]);
    expect(choicesOf("Collider", "senses", "moving")).toEqual(["moving", "all"]);
    expect(choicesOf("Body", "kind", "dynamic")).toEqual(["dynamic", "kinematic", "static"]);
    expect(choicesOf("Collider", "shape", "sphere")).toEqual(["box", "circle", "capsule", "polygon", "sphere"]);
    expect(choicesOf("Collider", "points", "")).toBeNull();
    expect(choicesOf("Text", "text", "box")).toBeNull();
  });
});

describe("a value set by hand", () => {
  it("is marked until it is again what it was before a hand set it", () => {
    const key = changedKey("hero", "Transform", "x");
    const state = { written: [], unwritten: [], changed: [key], was: { [key]: n(120) } };
    expect(setByHand(state, key, n(140))).toBe(true);
    expect(setByHand(state, key, n(120))).toBe(false);
    expect(setByHand(state, changedKey("hero", "Transform", "y"), n(28))).toBe(false);
    // A value with nothing known before it stays marked.
    expect(setByHand({ ...state, was: { [key]: null } }, key, n(120))).toBe(true);
  });
});
