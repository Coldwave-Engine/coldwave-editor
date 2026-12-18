import { describe, expect, it } from "vitest";
import { includesOf, lineInScene, placeIn } from "./source";

describe("where a thing is written", () => {
  const scene =
    "# the court\n[centre_line]\nRect = { w = 2 }\n\n  [paddle_0]  \nTransform = { x = 40 }\n[paddle_0.Tilemap]\n";

  it("finds the table of a named thing, counting lines from zero", () => {
    expect(lineInScene(scene, "centre_line")).toBe(1);
    expect(lineInScene(scene, "paddle_0")).toBe(4);
  });

  it("has no line for a thing the scene does not write, or for a part of one", () => {
    expect(lineInScene(scene, "ball")).toBeNull();
    expect(lineInScene(scene, "paddle")).toBeNull();
    expect(lineInScene(scene, "paddle_0.Tilemap")).toBe(6);
  });
});

describe("where a thing from a shared scene is written", () => {
  // The heads of Ballast's room1.toml and common.toml. The engine (r182, `world.entities`) answers
  // file "common.toml", line 5 for `camera` and line 19 for `hud_room`, counting from 1, and
  // "room1.toml", line 7 for `room`.
  const room1 =
    'include = ["common.toml"]\n# Room 1, the counterweight.\n# a tile is 16.\n# of their own.\n# order.\n\n[room]\nTransform = { x = 0, y = 0 }\n';
  const common =
    '# What every room of Ballast starts with\n# line.\n# size.\n\n[camera]\nTransform = { x = 240, y = 135 }\nCamera = { zoom = 2.0 }\n\n# What a test reads.\n[game]\nGame = {}\n\n[hold]\nTransform = { x = 240, y = 135 }\nSprite = { image = "art/hold.png", layer = -10 }\n\n# ---- Words ----\n\n[hud_room]\n';
  const files: Record<string, string> = { "room1.toml": room1, "common.toml": common };
  const read = async (name: string) => files[name] ?? null;

  it("reads the scenes a scene starts from, as its first lines name them", () => {
    expect(includesOf(room1)).toEqual(["common.toml"]);
    expect(includesOf(common)).toEqual([]);
    expect(includesOf("# first\ninclude = [ \"a.toml\", 'ui/b.toml' ] # both\n[x]\n")).toEqual(["a.toml", "ui/b.toml"]);
    // Only before the first table: a part's field of that name is not the scene's.
    expect(includesOf('[x]\ninclude = ["a.toml"]\n')).toEqual([]);
  });

  it("finds a thing in the scene it is written in: the scene itself, or one it starts from", async () => {
    expect(await placeIn("room1.toml", "room", read)).toEqual({ name: "room1.toml", line: 6 });
    expect(await placeIn("room1.toml", "camera", read)).toEqual({ name: "common.toml", line: 4 });
    expect(await placeIn("room1.toml", "hud_room", read)).toEqual({ name: "common.toml", line: 18 });
    expect(await placeIn("room1.toml", "spark", read)).toBeNull();
    // A scene that cannot be read has no place to give.
    expect(await placeIn("gone.toml", "room", read)).toBeNull();
  });
});

describe("what a number is set with", () => {
  it("is a slider only between ends the engine declares, a choice among a few whole values, else a plain field", async () => {
    const { controlOf } = await import("./model");
    const reach = (min: number | null, max: number | null, step: number | null = null) => ({ min, max, step });
    // Nothing declared: no slider with ends nobody gave.
    expect(controlOf("float", null)).toBe("field");
    expect(controlOf("int", null)).toBe("field");
    expect(controlOf("float", reach(0, null))).toBe("field");
    expect(controlOf("float", reach(5, 5))).toBe("field");
    expect(controlOf("float", reach(0, 600))).toBe("slider");
    // A player number that is 0 or 1 is two choices, not a slider.
    expect(controlOf("int", reach(0, 1))).toBe("choice");
    expect(controlOf("int", reach(1, 6))).toBe("choice");
    expect(controlOf("int", reach(0, 100))).toBe("slider");
    expect(controlOf("int", reach(0, 4, 2))).toBe("slider");
    // A share of one is a continuum by its role; text and colours never are.
    expect(controlOf("unit", null)).toBe("slider");
    expect(controlOf("color", reach(0, 3))).toBe("field");
  });
});
