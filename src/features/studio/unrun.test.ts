import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { includesOf, madeForOf, scenesNamed, thingsIn, windowSizeOf } from "./unrun";

describe("a game read from its text", () => {
  it("reads the engine a game was last tested on from its replay stamp, inline or as a table", () => {
    expect(madeForOf('name = "A"\nreplay = { steps = 240, checksum = "ff02", engine = "0.0.1 r481" }\n')).toBe(481);
    expect(madeForOf('[replay]\nsteps = 2\nengine = "0.0.1 r479"\n\n[window]\nengine = "r1"\n')).toBe(479);
    // A game with no stamp, or a stamp with no engine, says nothing of the engine it needs.
    expect(madeForOf('name = "A"\n')).toBeNull();
    expect(madeForOf('replay = { steps = 240, checksum = "ff02" }\n[x]\nengine = "0.0.1 r9"\n')).toBeNull();
  });

  it("takes the frame's size from the project file, or the engine's own when it names none", () => {
    expect(windowSizeOf('scene = "a.toml"\n\n[window]\nsize = [320, 180]\nbackground = 0x07080d\n')).toEqual({
      width: 320,
      height: 180,
    });
    expect(windowSizeOf('scene = "a.toml"\n')).toEqual({ width: 960, height: 540 });
    // Another table's size is not the window's.
    expect(windowSizeOf("[physics]\nsize = [1, 2]\n")).toEqual({ width: 960, height: 540 });
  });

  it("names the scenes the project file names, the one the game starts in first", () => {
    expect(scenesNamed('scene = "arena.toml"\nscenes = ["boss.toml", \'end.toml\', "arena.toml"]\n')).toEqual([
      "arena.toml",
      "boss.toml",
      "end.toml",
    ]);
    expect(scenesNamed('scene = "a.toml"\n')).toEqual(["a.toml"]);
    expect(scenesNamed("[window]\n")).toEqual([]);
  });

  it("names the scenes a scene starts with", () => {
    expect(includesOf('include = ["common.toml", "hud.toml"]\n[a]\n')).toEqual(["common.toml", "hud.toml"]);
    expect(includesOf("[a]\n")).toEqual([]);
  });

  it("lists each table of a scene as a thing, with its parts and its line, and reads no tilemap rows", () => {
    const scene = [
      "# The yard",
      "[room]",
      "Transform = { x = 0, y = 0 }",
      "[room.Tilemap]",
      'rows = """',
      "[wall]",
      "Sprite = 1",
      '"""',
      "",
      "[switch_a]  # down while anything is on it",
      'Sprite = { image = "art/things.png" }',
      "Collider = { sensor = true }",
      "speed = 3",
    ].join("\n");
    expect(thingsIn(scene, "/g/yard.toml")).toEqual([
      { name: "room", parts: ["Transform", "Tilemap"], file: "/g/yard.toml", line: 1 },
      { name: "switch_a", parts: ["Sprite", "Collider"], file: "/g/yard.toml", line: 9 },
    ]);
  });
});
