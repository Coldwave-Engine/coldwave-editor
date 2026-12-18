import { describe, expect, it } from "vitest";
import { namesCsharp } from "./StartingLine";

describe("whether a game starting has C# to compile", () => {
  it("reads the project file's scripts, and only them", () => {
    expect(namesCsharp('scene = "a.toml"\nscripts = ["Game.cs", "kit.luau"]\n')).toBe(true);
    expect(namesCsharp('scene = "a.toml"\nscripts = ["main.luau"]\n# scripts = ["Old.cs"]\n')).toBe(false);
    expect(namesCsharp('scene = "a.toml"\nnotes = ["Game.cs"]\n')).toBe(false);
  });
});
