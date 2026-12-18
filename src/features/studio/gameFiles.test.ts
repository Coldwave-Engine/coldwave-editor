import { describe, expect, it } from "vitest";
import {
  assetKind,
  codeKind,
  librariesOf,
  leftOut,
  shipsOf,
  answers,
  changedText,
  folderCounts,
  framesByGaps,
  kindOf,
  lengthText,
  scenesOf,
  sizeText,
  sortFiles,
  usesOf,
  wavePeaks,
  type GameFile,
} from "./gameFiles";

const project = [
  'scene = "room1.toml"', // 1
  'scenes = ["room2.toml"]', // 2
  'images = ["art/things.png"]', // 3
  "", // 4
  "[clips]", // 5
  'run = { image = "art/hero.png", at = [0, 17], count = 6, fps = 10 }', // 6
].join("\n");
const room1 = [
  "# the first room", // 1
  "[room]", // 2
  "Transform = { x = 0, y = 0 }", // 3
  "", // 4
  "[room.Tilemap]", // 5
  'image = "art/tiles.png"', // 6
  "", // 7
  "[slime_1]", // 8
  'Sprite = { image = "art/slime.png", src_w = 14, src_h = 8 }', // 9
  "[slime_2]", // 10
  'Sprite = { image = "art/slime.png", src_w = 14, src_h = 8 }', // 11
  "[lamp]", // 12
  'Sprite = { image = "art/lamp.png" }', // 13
].join("\n");
const room2 = ["[ledge]", 'Tilemap = { image = "art/tiles.png", rows = """', "##", '""" }'].join("\n");
const main = ["-- art/lamp.png is not this", 'sound.play("sounds/jump.wav")', 'local lit = "art/lamp.png"'].join("\n");
const texts = { "game.toml": project, "room1.toml": room1, "room2.toml": room2, "main.luau": main };
const scenes = scenesOf(project);

describe("the game's files", () => {
  it("knows the scenes the project names", () => {
    expect(scenes).toEqual(["room1.toml", "room2.toml"]);
  });

  it("says where a file is named: the thing, the clip, the project, the script, with its line", () => {
    expect(usesOf("art/slime.png", texts, "game.toml", scenes)).toEqual([
      { file: "room1.toml", line: 9, what: "thing", name: "slime_1" },
      { file: "room1.toml", line: 11, what: "thing", name: "slime_2" },
    ]);
    expect(usesOf("art/hero.png", texts, "game.toml", scenes)).toEqual([
      { file: "game.toml", line: 6, what: "clip", name: "run" },
    ]);
    expect(usesOf("art/things.png", texts, "game.toml", scenes)).toEqual([
      { file: "game.toml", line: 3, what: "project", name: "" },
    ]);
    // A comment does not use a file; a script's string does.
    expect(usesOf("art/lamp.png", texts, "game.toml", scenes)).toEqual([
      { file: "main.luau", line: 3, what: "script", name: "main.luau" },
      { file: "room1.toml", line: 13, what: "thing", name: "lamp" },
    ]);
    expect(usesOf("art/tiles.png", texts, "game.toml", scenes).map((u) => u.name)).toEqual(["room", "ledge"]);
    expect(usesOf("sounds/hurt.wav", texts, "game.toml", scenes)).toEqual([]);
  });

  it("knows each kind: a tilemap's picture is a tileset, a clip's or a cut sprite's a sheet", () => {
    const kind = (path: string) => kindOf(path, texts, "game.toml", scenes);
    expect(kind("art/tiles.png")).toBe("tileset");
    expect(kind("art/slime.png")).toBe("sheet");
    expect(kind("art/hero.png")).toBe("sheet");
    expect(kind("art/lamp.png")).toBe("picture");
    expect(kind("art/new.png")).toBe("picture");
    expect(kind("sounds/jump.wav")).toBe("sound");
    expect(kind("fonts/pixel.ttf")).toBe("font");
    expect(kind("room2.toml")).toBe("scene");
    expect(kind("main.luau")).toBe("script");
    // The project file is the project (Code's list); to the assets views it is none of theirs.
    expect(kind("game.toml")).toBe("project");
    expect(assetKind(kind("game.toml"))).toBeNull();
    expect(kind("art/make.py")).toBeNull();
  });

  it("knows a library by the project's `libraries` and a test by its `replay`, and the assets views see what they did", () => {
    const withLibrary = {
      "game.toml":
        'scene = "room1.toml"\nscripts = ["main.luau"]\nlibraries = ["lib/kit.luau"]\nreplay = { steps = 9 }\n',
      "walk_hop.toml": 'scene = "room1.toml"\nreplay = { steps = 90, checksum = "bb" }\n',
      "common.toml": "[floor]\n",
    };
    const kind = (path: string) => kindOf(path, withLibrary, "game.toml", ["room1.toml"]);
    expect(kind("lib/kit.luau")).toBe("library");
    expect(kind("main.luau")).toBe("script");
    expect(kind("walk_hop.toml")).toBe("test");
    // The project file has a run too, and is the project; a bare scene with no run is not a test.
    expect(kind("game.toml")).toBe("project");
    expect(kind("common.toml")).toBeNull();
    // To the assets views a library is a script, as before, and a test is none of theirs.
    expect(assetKind(kind("lib/kit.luau"))).toBe("script");
    expect(assetKind(kind("walk_hop.toml"))).toBeNull();
    expect(assetKind("sheet")).toBe("sheet");
    expect(librariesOf(withLibrary["game.toml"])).toEqual(["lib/kit.luau"]);
  });

  it("lists every .toml a script may load as a scene in Code's list, though the project names none of it", () => {
    // rooms.luau loads room4.toml by name; the project file names only room1.toml.
    const texts = {
      "game.toml": 'scene = "room1.toml"\nscripts = ["rooms.luau"]\n',
      "rooms.luau": 'game.load_scene("room4.toml")\n',
    };
    const kind = (path: string) => kindOf(path, texts, "game.toml", ["room1.toml"]);
    // To the assets views it is none of theirs, as before.
    expect(kind("room4.toml")).toBeNull();
    expect(codeKind("room4.toml", kind("room4.toml"))).toBe("scene");
    // Only at the game's top, and never over a kind already known.
    expect(codeKind("data/levels.toml", null)).toBeNull();
    expect(codeKind("game.toml", "project")).toBe("project");
    expect(codeKind("art/make.py", null)).toBeNull();
  });

  it("takes a recorded run for a test's, not for a scene (Ballast's run.toml: the keys of a game played)", () => {
    const run =
      "# A whole game, played by tools/bot.py.\nrecording = [\n    { steps = 30 },\n    { steps = 1, jump = 1 },\n]\n";
    expect(codeKind("run.toml", null, run)).toBe("test");
    expect(codeKind("room4.toml", null, "[hero]\nTransform = { x = 1 }\n")).toBe("scene");
    // A scene that merely has a thing called recording is a scene.
    expect(codeKind("studio.toml", null, "[recording]\nText = {}\n")).toBe("scene");
  });

  it("sorts the newest first, by name, by kind, the largest first; finds by path, kind or what uses it", () => {
    const f = (path: string, size: number, changed: number): GameFile => ({
      path,
      name: path.replace(/^.*\//, ""),
      folder: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
      size,
      changed,
    });
    const files = [f("art/a.png", 10, 3), f("b.luau", 30, 1), f("sounds/c.wav", 20, 2)];
    const kinds = new Map<string, "picture" | "script" | "sound">([
      ["art/a.png", "picture"],
      ["b.luau", "script"],
      ["sounds/c.wav", "sound"],
    ]);
    const paths = (by: "changed" | "name" | "kind" | "size") => sortFiles(files, by, kinds).map((x) => x.path);
    expect(paths("changed")).toEqual(["art/a.png", "sounds/c.wav", "b.luau"]);
    expect(paths("name")).toEqual(["art/a.png", "b.luau", "sounds/c.wav"]);
    expect(paths("kind")).toEqual(["art/a.png", "sounds/c.wav", "b.luau"]);
    expect(paths("size")).toEqual(["b.luau", "sounds/c.wav", "art/a.png"]);
    const slime = f("art/slime.png", 412, 0);
    const uses = usesOf("art/slime.png", texts, "game.toml", scenes);
    expect(answers(slime, "slime", "sheet", uses)).toBe(true);
    expect(answers(slime, "sheets", "sheet", uses)).toBe(true);
    expect(answers(slime, "slime_2 room1", "sheet", uses)).toBe(true);
    expect(answers(slime, "hero", "sheet", uses)).toBe(false);
    expect(answers(slime, "  ", "sheet", uses)).toBe(true);
  });

  it("counts the files of each folder and under it", () => {
    const f = (path: string) => ({
      path,
      name: "",
      folder: path.slice(0, Math.max(0, path.lastIndexOf("/"))),
      size: 0,
      changed: null,
    });
    expect([...folderCounts([f("a.luau"), f("art/a.png"), f("art/ui/b.png"), f("sounds/c.wav")])]).toEqual([
      ["", 4],
      ["art", 2],
      ["art/ui", 1],
      ["sounds", 1],
    ]);
  });

  it("finds the frames of a sheet by the clear columns between them", () => {
    // Three columns wide frames of 2, 1 and 2 pixels, two rows high, gaps of one clear column.
    const [w, h] = [8, 2];
    const rgba = new Uint8Array(w * h * 4);
    const on = (x: number, y: number) => (rgba[(y * w + x) * 4 + 3] = 255);
    on(0, 0);
    on(1, 1);
    on(3, 1);
    on(5, 0);
    on(6, 0);
    expect(framesByGaps(rgba, w, h)).toEqual([
      { x: 0, w: 2 },
      { x: 3, w: 1 },
      { x: 5, w: 2 },
    ]);
  });

  it("says sizes, times and lengths as a person reads them", () => {
    expect(sizeText(412)).toBe("412 bytes");
    expect(sizeText(5200)).toBe("5 KB");
    expect(sizeText(531_000)).toBe("531 KB");
    expect(sizeText(1_400_000)).toBe("1.4 MB");
    const now = new Date(2026, 10, 24, 19, 0).getTime();
    expect(changedText(new Date(2026, 10, 24, 9, 5).getTime(), now)).toBe("today 09:05");
    expect(changedText(new Date(2026, 10, 23, 18, 12).getTime(), now)).toBe("yesterday 18:12");
    expect(changedText(new Date(2026, 10, 3, 14, 2).getTime(), now)).toBe("3 Nov 14:02");
    expect(lengthText(0.24)).toBe("0.24 s");
    expect(lengthText(72)).toBe("1:12");
  });

  it("draws a sound as the loudest sample of each stretch", () => {
    expect(wavePeaks([0, 0.5, -0.9, 0.1, 0.2, 0], 3)).toEqual([0.5, 0.9, 0.2]);
  });
});

describe("what a file adds to the download", () => {
  const shipped = { bytes: 531_000, files: [{ path: "art/slime.png", bytes: 412 }] };
  it("is its bytes of the export's, as the engine counts them", () => {
    expect(shipsOf("art/slime.png", shipped)).toEqual({ used: 412, total: 531_000 });
  });
  it("says a file the export leaves out is out", () => {
    expect(shipsOf("notes/plan.txt", shipped)).toBe("out");
  });
  it("is nothing until the engine counts", () => {
    expect(shipsOf("art/slime.png", null)).toBeNull();
  });
});

describe("what is not the game's", () => {
  it("leaves out what tools keep and the export folder at the game's top, and nothing else", () => {
    expect(leftOut("export", "")).toBe(true);
    expect(leftOut(".coldwave", "")).toBe(true);
    expect(leftOut(".git", "")).toBe(true);
    // A game may own folders a tool elsewhere would make: they are the game's.
    const owned: [name: string, under: string][] = [
      ["target", "art"],
      ["build", ""],
      ["dist", "scripts"],
      ["node_modules", ""],
      ["__pycache__", ""],
    ];
    for (const [name, under] of owned) expect(leftOut(name, under), `${under}/${name}`).toBe(false);
    // A folder of the game's own that happens to be named export, deeper in, is the game's.
    expect(leftOut("export", "art")).toBe(false);
    expect(leftOut("exports", "")).toBe(false);
    expect(leftOut("main.luau", "")).toBe(false);
  });
});
