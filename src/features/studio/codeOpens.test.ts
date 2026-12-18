import { describe, expect, it } from "vitest";
import { opensScript, scriptToOpen } from "./codeOpens";

const empty = { layout: "code", phase: "ready", front: null, files: 0, askedThen: 4, askedNow: 4 };

describe("Code opens on the game's script", () => {
  it("in Code, with the game running, no file open and none asked for since Code was shown", () => {
    expect(opensScript(empty)).toBe(true);
  });

  it("not over a file the person asked for since, though it has not come yet", () => {
    expect(opensScript({ ...empty, askedNow: 5 })).toBe(false);
  });

  it("not with a file open, in front or behind, or coming with its tab already there", () => {
    expect(opensScript({ ...empty, front: "/games/first/demo.toml", files: 1 })).toBe(false);
    expect(opensScript({ ...empty, files: 1 })).toBe(false);
  });

  it("not beside the game's picture, and not before the game runs", () => {
    expect(opensScript({ ...empty, layout: "studio" })).toBe(false);
    expect(opensScript({ ...empty, phase: "starting" })).toBe(false);
  });

  it("on the first Luau script the project file lists", () => {
    expect(scriptToOpen("/games/first/game.toml", ["Game.cs", "demo.luau", "more.luau"])).toBe(
      "/games/first/demo.luau",
    );
    expect(scriptToOpen("/games/first/game.toml", [])).toBeNull();
    expect(scriptToOpen(null, ["demo.luau"])).toBeNull();
  });
});
