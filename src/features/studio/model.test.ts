import { describe, expect, it } from "vitest";
import type { EngineComponentValues } from "@/platform/ipc";
import {
  colorToHex,
  hexToColor,
  scrubValue,
  boxOnPicture,
  displayToGame,
  boxOnFrame,
  cameraView,
  errorText,
  fieldKind,
  fieldText,
  letterbox,
  parseField,
  snapped,
  snapUnit,
  projectFolder,
  relativeTo,
  sameValue,
  savedFile,
  sceneFile,
  timelineEnd,
  viewCentre,
} from "./model";

describe("snapping", () => {
  it("takes its unit from the project's physics table, else 1", () => {
    expect(snapUnit('scene = "a.toml"\n[physics]\ngravity = 980\nunit = 32\n[window]\nunit = 5\n')).toBe(32);
    expect(snapUnit('scene = "a.toml"\n[window]\nunit = 5\n')).toBe(1);
    expect(snapUnit("[physics]\nunit = 0\n")).toBe(1);
    expect(snapped(47, 32)).toBe(32);
    expect(snapped(49, 32)).toBe(64);
    expect(snapped(-0.4, 1)).toBe(0);
  });
});

describe("field typing", () => {
  it("edits each engine type as its kind", () => {
    expect(["f32", "i32", "bool", "string", "str", "u8", "f64", "vec2"].map((ty) => fieldKind(ty))).toEqual([
      "float",
      "int",
      "bool",
      "text",
      "text",
      "int",
      "float",
      "unknown",
    ]);
  });

  it("sends a whole-number field as an int and refuses a fraction", () => {
    expect(parseField("i32", "3")).toEqual({ ok: true, value: { kind: "int", value: 3 } });
    expect(parseField("i32", " -12 ")).toEqual({ ok: true, value: { kind: "int", value: -12 } });
    expect(parseField("i32", "1.5")).toEqual({ ok: false, message: "Enter a whole number" });
    // A sum is worked out; one that starts with an operator is on the value now.
    expect(parseField("f32", "120+16")).toEqual({ ok: true, value: { kind: "number", value: 136 } });
    expect(parseField("f32", "(4 + 2) * 8 / 3")).toEqual({ ok: true, value: { kind: "number", value: 16 } });
    expect(parseField("f32", "*2", null, 21)).toEqual({ ok: true, value: { kind: "number", value: 42 } });
    expect(parseField("f32", "+=16", null, 120)).toEqual({ ok: true, value: { kind: "number", value: 136 } });
    expect(parseField("f32", "/4", null, 10)).toEqual({ ok: true, value: { kind: "number", value: 2.5 } });
    expect(parseField("f32", "-=5", null, 10)).toEqual({ ok: true, value: { kind: "number", value: 5 } });
    // A plain signed number is that number, not a sum on the value.
    expect(parseField("f32", "-5", null, 10)).toEqual({ ok: true, value: { kind: "number", value: -5 } });
    expect(parseField("f32", "0.1+0.2")).toEqual({ ok: true, value: { kind: "number", value: 0.3 } });
    // On a whole number the sum is rounded; nonsense and a division by nothing are refused.
    expect(parseField("i32", "*1.5", null, 3)).toEqual({ ok: true, value: { kind: "int", value: 5 } });
    expect(parseField("i32", "7/2")).toEqual({ ok: true, value: { kind: "int", value: 4 } });
    expect(parseField("f32", "2+")).toEqual({ ok: false, message: "Enter a number" });
    expect(parseField("f32", "1/0")).toEqual({ ok: false, message: "Enter a number" });
    expect(parseField("f32", "alert(1)")).toEqual({ ok: false, message: "Enter a number" });
    expect(parseField("f32", "*2")).toEqual({ ok: false, message: "Enter a number" });
    expect(parseField("i32", "")).toEqual({ ok: false, message: "Enter a number" });
    expect(parseField("i32", "three")).toEqual({ ok: false, message: "Enter a number" });
  });

  it("sends a float field as a number, whole or not", () => {
    expect(parseField("f32", "260.5")).toEqual({ ok: true, value: { kind: "number", value: 260.5 } });
    expect(parseField("f32", "118")).toEqual({ ok: true, value: { kind: "number", value: 118 } });
    expect(parseField("f32", "1e2")).toEqual({ ok: true, value: { kind: "number", value: 100 } });
    expect(parseField("f32", "Infinity")).toEqual({ ok: false, message: "Enter a number" });
  });

  it("sends booleans and text as themselves", () => {
    expect(parseField("bool", "True")).toEqual({ ok: true, value: { kind: "bool", value: true } });
    expect(parseField("bool", "1")).toEqual({ ok: false, message: "Enter true or false" });
    expect(parseField("string", " hi ")).toEqual({ ok: true, value: { kind: "text", value: " hi " } });
  });

  it("shows values without noise and compares across int and number", () => {
    expect(fieldText({ kind: "number", value: 118 })).toBe("118");
    expect(fieldText({ kind: "number", value: 0.1 + 0.2 })).toBe("0.3");
    expect(fieldText({ kind: "number", value: null })).toBe("");
    expect(fieldText({ kind: "bool", value: false })).toBe("false");
    expect(sameValue({ kind: "int", value: 3 }, { kind: "number", value: 3 })).toBe(true);
    expect(sameValue({ kind: "text", value: "3" }, { kind: "int", value: 3 })).toBe(false);
  });
});

describe("the picture", () => {
  const frame = { width: 960, height: 540 };

  it("letterboxes the picture and maps a click to game units with y up", () => {
    expect(letterbox({ width: 1920, height: 1080 }, frame)).toEqual({ left: 0, top: 0, width: 1920, height: 1080 });
    // A square stage: bars above and below.
    expect(letterbox({ width: 960, height: 960 }, frame)).toEqual({ left: 0, top: 210, width: 960, height: 540 });
    // A wide stage: bars left and right.
    expect(letterbox({ width: 2000, height: 540 }, frame)).toEqual({ left: 520, top: 0, width: 960, height: 540 });
    const at = displayToGame({ width: 960, height: 960 }, frame, 120, 210 + 540 - 118)!;
    expect(at.x).toBeCloseTo(120);
    expect(at.y).toBeCloseTo(118);
    expect(displayToGame({ width: 480, height: 270 }, frame, 240, 135)).toEqual({ x: 480, y: 270 });
    expect(displayToGame({ width: 960, height: 960 }, frame, 120, 100)).toBeNull();
    expect(displayToGame({ width: 0, height: 0 }, frame, 0, 0)).toBeNull();
  });

  it("places a box on the picture in percent", () => {
    const at = boxOnPicture({ id: "p", x: 480, y: 270, w: 96, h: 54 }, frame);
    expect([at.left, at.top, at.width, at.height].map((n) => Math.round(n * 1000) / 1000)).toEqual([45, 45, 10, 10]);
  });
});

describe("through the camera", () => {
  const frame = { width: 960, height: 540 };
  const comp = (component: string, fields: Record<string, number | string>): EngineComponentValues => ({
    component,
    fields: Object.entries(fields).map(([name, value]) => ({
      name,
      value:
        typeof value === "string"
          ? { kind: "text", value }
          : Number.isInteger(value) && name !== "zoom"
            ? { kind: "int", value }
            : { kind: "number", value },
    })),
  });

  it("reads the camera from a Camera with a Transform; a zoom not above 0 is 1", () => {
    expect(cameraView([comp("Transform", { x: 160, y: 90 }), comp("Camera", { zoom: 3 })])).toEqual({
      x: 160,
      y: 90,
      zoom: 3,
    });
    expect(cameraView([comp("Transform", { x: 1, y: 2 }), comp("Camera", { zoom: 0 })])?.zoom).toBe(1);
    expect(cameraView([comp("Transform", { x: 1, y: 2 })])).toBeNull();
    expect(cameraView([comp("Camera", { zoom: 2 })])).toBeNull();
  });

  it("scales and moves a world box about the middle of the frame; with no camera it is as it is", () => {
    const view = { x: 160, y: 90, zoom: 3 };
    const mark = { id: "spawn", x: 170, y: 100, w: 10, h: 20 };
    expect(boxOnFrame(mark, view, frame)).toEqual({ id: "spawn", x: 510, y: 300, w: 30, h: 60 });
    expect(boxOnFrame(mark, null, frame)).toBe(mark);
  });
});

describe("saved files", () => {
  const game = { project: "/games/first/game.toml", scripts: ["demo.luau", "lib/util.luau"], scene: "demo.toml" };

  it("knows the game's scripts, its project file and its scene", () => {
    expect(savedFile("/games/first/demo.luau", game)).toEqual({ kind: "script", name: "demo.luau" });
    expect(savedFile("/games/first/lib/util.luau", game)).toEqual({ kind: "script", name: "lib/util.luau" });
    expect(savedFile("/games/first/game.toml", game)).toEqual({ kind: "scene" });
    expect(savedFile("/games/first/demo.toml", game)).toEqual({ kind: "scene" });
    expect(savedFile("/games/first/other.toml", game)).toBeNull();
    expect(savedFile("/games/first/notes.md", game)).toBeNull();
    expect(savedFile("/games/other/demo.luau", game)).toBeNull();
    expect(savedFile("/games/first-copy/demo.luau", game)).toBeNull();
  });

  it("handles Windows separators", () => {
    const windows = { project: "C:\\games\\first\\game.toml", scripts: ["lib/util.luau"], scene: null };
    expect(savedFile("C:\\games\\first\\lib\\util.luau", windows)).toEqual({ kind: "script", name: "lib/util.luau" });
    expect(projectFolder("C:\\games\\first\\game.toml")).toBe("C:/games/first");
    expect(relativeTo("/a/b/", "/a/b/c.txt")).toBe("c.txt");
  });

  it("reads the scene a project file names", () => {
    expect(sceneFile('name = "x"\nscene = "demo.toml"\n')).toBe("demo.toml");
    expect(sceneFile("scene='levels/one.toml'")).toBe("levels/one.toml");
    expect(sceneFile("[scene]\nTransform = {}\n")).toBeNull();
  });
});

it("keeps the engine's own words for a failure", () => {
  expect(errorText(new Error("E0416: Rect.w takes a number"))).toBe("E0416: Rect.w takes a number");
  expect(errorText({ kind: "protocol", message: "E0301 demo.luau line 2: oops" })).toBe("E0301 demo.luau line 2: oops");
  expect(errorText("gone")).toBe("gone");
});

it("ends the timeline at the next doubling of 600 steps", () => {
  expect([0, 599, 600, 1199, 1200, 5000].map(timelineEnd)).toEqual([600, 600, 1200, 1200, 2400, 9600]);
});

describe("colour fields", () => {
  it("are the fields the engine gives the colour role, in its own components or a game's", () => {
    expect(fieldKind("i32", "color", "Rect", "color")).toBe("color");
    expect(fieldKind("i32", "color", "Sprite", "tint")).toBe("color");
    // A game's own component, with a field named nothing like a colour.
    expect(fieldKind("i32", "color", "Team", "banner")).toBe("color");
    expect(fieldKind("i32", "color")).toBe("color");
    // The engine's own fields of several lines, of a picture, and from 0 to 1.
    expect(fieldKind("str", null, "Tilemap", "rows")).toBe("lines");
    expect(fieldKind("str", null, "Tilemap", "image")).toBe("image");
    expect(fieldKind("str", null, "Tilemap", "legend")).toBe("text");
    expect(fieldKind("f32", null, "Opacity", "alpha")).toBe("unit");
    expect(fieldKind("f32", null, "Camera", "zoom")).toBe("float");
  });

  it("are never guessed from a name: no role, no colour", () => {
    expect(fieldKind("i32", null, "Rect", "color")).toBe("int");
    expect(fieldKind("i32", undefined, "Sprite", "tint")).toBe("int");
    expect(fieldKind("i32", null, "Team", "color")).toBe("int");
    expect(fieldKind("i32", "angle", "Rect", "color")).toBe("int");
    // The role does not change what a fraction or a text is.
    expect(fieldKind("f32", "color", "Rect", "color")).toBe("float");
    expect(fieldKind("str", "color")).toBe("text");
    expect(fieldKind("str", null, "Sprite", "image")).toBe("image");
  });

  it("show as #rrggbb and are sent as the engine's whole number", () => {
    expect(colorToHex(15873611)).toBe("#f2364b");
    expect(colorToHex(255)).toBe("#0000ff");
    expect(hexToColor("#f2364b")).toBe(15873611);
    expect(hexToColor(" F2364B ")).toBe(15873611);
    expect(hexToColor("#fff")).toBe(0xffffff);
    expect(hexToColor("red")).toBeNull();
    expect(fieldText({ kind: "int", value: 2830136 }, "color")).toBe("#2b2f38");
    expect(parseField("i32", "#2b2f38", "color")).toEqual({ ok: true, value: { kind: "int", value: 2830136 } });
    expect(parseField("i32", "2830136x", "color")).toEqual({
      ok: false,
      message: "Enter a colour like #f2364b",
    });
    expect(parseField("i32", "#2b2f38")).toEqual({ ok: false, message: "Enter a number" });
  });
});

describe("text fields", () => {
  it("send the engine's str type as text", () => {
    expect(parseField("str", "Score 3")).toEqual({ ok: true, value: { kind: "text", value: "Score 3" } });
  });
});

describe("scrubbing a number", () => {
  it("moves a whole number one every four pixels, slower with Shift", () => {
    expect(scrubValue("int", 2, 8, false)).toBe(4);
    expect(scrubValue("int", 2, -9, false)).toBe(0);
    expect(scrubValue("int", 2, 16, true)).toBe(3);
    expect(Number.isInteger(scrubValue("int", 2, 5, false))).toBe(true);
  });

  it("moves a fraction a tenth a pixel, a hundredth with Shift, without float noise", () => {
    expect(scrubValue("float", 118, 25, false)).toBe(120.5);
    expect(scrubValue("float", 0.1, 2, false)).toBe(0.3);
    expect(scrubValue("float", 1, -30, true)).toBe(0.7);
  });
});

describe("the middle of the game's view", () => {
  const fitted = { width: 960, height: 540 };
  const frame = { width: 960, height: 540 };

  it("is the frame's middle, fitted, and moves against the picture as it is moved", () => {
    expect(viewCentre({ zoom: 1, x: 0, y: 0 }, fitted, frame, null)).toEqual({ x: 480, y: 270 });
    // Twice as close, the picture moved 480 stage pixels right and 270 down: the left half's middle, high.
    expect(viewCentre({ zoom: 2, x: 480, y: 270 }, fitted, frame, null)).toEqual({ x: 240, y: 405 });
  });

  it("is a point of the world through the game's camera", () => {
    expect(viewCentre({ zoom: 1, x: 0, y: 0 }, fitted, frame, { x: 1000, y: -50, zoom: 2 })).toEqual({
      x: 1000,
      y: -50,
    });
    expect(viewCentre({ zoom: 2, x: 480, y: 0 }, fitted, frame, { x: 1000, y: -50, zoom: 2 })).toEqual({
      x: 880,
      y: -50,
    });
  });
});
