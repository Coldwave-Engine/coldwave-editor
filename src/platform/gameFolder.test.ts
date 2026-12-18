import { describe, expect, it } from "vitest";
import { scriptsNamed } from "./gameFolder";

describe("scriptsNamed", () => {
  it("counts a game's C# scripts as its Luau ones: what the project file names, the first one first", () => {
    const toml = [
      'scene = "race.toml"',
      'scripts = ["Main.cs"]',
      'libraries = ["core/Rules/Score.cs", "game/Hud.cs", "kit/Color.cs"]',
      "",
      "[window]",
      "size = [1280, 720]",
    ].join("\n");
    expect(scriptsNamed(toml)).toEqual(["Main.cs", "Color.cs", "Hud.cs", "Score.cs"]);
  });

  it("reads a list written over several lines, with comments, and the one-script form", () => {
    const toml = 'scripts = [\n  "main.luau", # where it starts\n  "boss.luau",\n]\nlibraries = ["kit.luau"]\n';
    expect(scriptsNamed(toml)).toEqual(["main.luau", "boss.luau", "kit.luau"]);
    expect(scriptsNamed("script = 'only.luau'\n")).toEqual(["only.luau"]);
  });

  it("is empty for a project file that names no script", () => {
    expect(scriptsNamed('scene = "a.toml"\n')).toEqual([]);
  });
});
