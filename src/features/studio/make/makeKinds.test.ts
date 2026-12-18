import { describe, expect, it } from "vitest";
import { countKinds, fileKindOf, makeKindOf, MAKE_KIND_ROWS } from "./makeKinds";

describe("what a game needs, as Make lists it", () => {
  it("lists the twelve kinds in the frame's order", () => {
    expect(MAKE_KIND_ROWS.map((r) => r.plural)).toEqual([
      "Sheets",
      "Pictures",
      "Tile sets",
      "Textures",
      "Skies",
      "Models",
      "Rigs, clips",
      "Sounds",
      "Music",
      "Voices",
      "Poses and styles",
      "Fonts",
    ]);
  });

  it("a texture or a sky is a picture, music and a voice are sounds, a rig is a model; poses are no file yet", () => {
    expect(fileKindOf("texture")).toBe("picture");
    expect(fileKindOf("sky")).toBe("picture");
    expect(fileKindOf("music")).toBe("sound");
    expect(fileKindOf("voice")).toBe("sound");
    expect(fileKindOf("rig")).toBe("model");
    expect(fileKindOf("pose")).toBeNull();
  });

  it("tells a file's kind by the folder it is kept in", () => {
    expect(makeKindOf("textures/brick.png", "picture")).toBe("texture");
    expect(makeKindOf("sky/night.png", "picture")).toBe("sky");
    expect(makeKindOf("art/crate.png", "picture")).toBe("picture");
    expect(makeKindOf("music/theme.ogg", "sound")).toBe("music");
    expect(makeKindOf("voices/hero_hi.wav", "sound")).toBe("voice");
    expect(makeKindOf("sounds/jump.wav", "sound")).toBe("sound");
    expect(makeKindOf("rigs/hero.glb", "model")).toBe("rig");
    // A sheet kept in textures/ is still a sheet: only a plain picture is told apart by its folder.
    expect(makeKindOf("textures/walk.png", "sheet")).toBe("sheet");
    expect(makeKindOf("main.luau", "script")).toBeNull();
  });

  it("counts each kind", () => {
    const files = ["art/a.png", "textures/b.png", "music/c.ogg", "sounds/d.wav", "main.luau"].map((path) => ({ path }));
    const kinds = {
      "art/a.png": "picture",
      "textures/b.png": "picture",
      "music/c.ogg": "sound",
      "sounds/d.wav": "sound",
      "main.luau": "script",
    } as const;
    expect(countKinds(files, kinds)).toEqual({ picture: 1, texture: 1, music: 1, sound: 1 });
  });
});
