import { describe, expect, it, vi } from "vitest";

vi.mock("@/platform/dialog", () => ({ open: async () => null }));

import { bringPlan, homeFor, listFiles, shownFiles, useLibrary } from "./library";

describe("the assets browser's files", () => {
  it("reads every file under the game's folder with its size and when it changed, not dot-folders nor the exports", async () => {
    const dirs: Record<string, { name: string; kind: "file" | "dir"; size?: number; hidden?: boolean }[]> = {
      "/g": [
        { name: "game.toml", kind: "file", size: 10 },
        { name: "art", kind: "dir" },
        { name: ".git", kind: "dir" },
        { name: ".coldwave", kind: "dir" },
        { name: "build", kind: "dir" },
        { name: "export", kind: "dir" },
      ],
      "/g/art": [
        { name: "hero.png", kind: "file", size: 512 },
        { name: "target", kind: "dir" },
      ],
      // The game's own folders, whatever their names.
      "/g/art/target": [{ name: "crosshair.png", kind: "file", size: 64 }],
      "/g/build": [{ name: "level.toml", kind: "file", size: 30 }],
      // The engine's exports: copies of the game, never its files.
      "/g/export": [{ name: "web", kind: "dir" }],
      "/g/export/web": [{ name: "main.luau", kind: "file", size: 40 }],
      "/g/.coldwave": [{ name: "changelists.json", kind: "file", size: 9 }],
    };
    const read = async (path: string) =>
      (dirs[path] ?? []).map((e) => ({
        name: e.name,
        path: `${path}/${e.name}`,
        kind: e.kind,
        size: e.size ?? 0,
        mtimeMs: 7,
        ignored: false,
        excluded: false,
        hidden: e.name.startsWith("."),
      }));
    expect(await listFiles("/g", read)).toEqual([
      { path: "game.toml", name: "game.toml", folder: "", size: 10, changed: 7 },
      { path: "art/hero.png", name: "hero.png", folder: "art", size: 512, changed: 7 },
      { path: "art/target/crosshair.png", name: "crosshair.png", folder: "art/target", size: 64, changed: 7 },
      { path: "build/level.toml", name: "level.toml", folder: "build", size: 30, changed: 7 },
    ]);
  });

  it("shows a folder and under it, a kind, or what nothing uses", () => {
    const f = (path: string, changed: number) => ({
      path,
      name: path.replace(/^.*\//, ""),
      folder: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
      size: 1,
      changed,
    });
    const state = {
      ...useLibrary.getState(),
      files: [f("main.luau", 1), f("art/hero.png", 3), f("art/ui/b.png", 2), f("sounds/hurt.wav", 4)],
      kinds: {
        "main.luau": "script",
        "art/hero.png": "sheet",
        "art/ui/b.png": "picture",
        "sounds/hurt.wav": "sound",
      } as const,
      uses: { "art/hero.png": [{ file: "room.toml", line: 3, what: "thing" as const, name: "hero" }] },
    };
    const paths = (place: (typeof state)["place"]) => shownFiles({ ...state, place }).map((x) => x.path);
    expect(paths({ folder: "" })).toEqual(["sounds/hurt.wav", "art/hero.png", "art/ui/b.png", "main.luau"]);
    expect(paths({ folder: "art" })).toEqual(["art/hero.png", "art/ui/b.png"]);
    expect(paths({ kind: "sheet" })).toEqual(["art/hero.png"]);
    expect(paths({ unused: true })).toEqual(["sounds/hurt.wav", "art/ui/b.png"]);
  });

  it("brings a file in where its kind lives, and leaves out a name the game already has", () => {
    const folders = new Set(["", "art", "sounds"]);
    expect(homeFor("slime.png", folders)).toBe("art");
    expect(homeFor("hit.ogg", folders)).toBe("sounds");
    expect(homeFor("pixel.ttf", folders)).toBe("");
    const files = [
      { path: "art/hero.png", folder: "art" },
      { path: "sounds/jump.wav", folder: "sounds" },
    ];
    expect(bringPlan(["/a/slime.png", "/b/jump.wav", "C:\\c\\pixel.ttf", "/d/slime.png"], files)).toEqual({
      copy: [
        { from: "/a/slime.png", path: "art/slime.png" },
        { from: "C:\\c\\pixel.ttf", path: "pixel.ttf" },
      ],
      kept: ["sounds/jump.wav", "art/slime.png"],
    });
  });
});
