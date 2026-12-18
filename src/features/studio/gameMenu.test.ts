import { describe, expect, it } from "vitest";
import { projectFileWhat } from "./GameMenu";

describe("the game's menu", () => {
  it("says what each project file is in the engine's words", () => {
    expect(projectFileWhat({ file: "game.toml", space: "2d", scenes: 3 })).toBe("2D · 3 scenes");
    expect(projectFileWhat({ file: "game3d.toml", space: "3d", scenes: 1 })).toBe("3D · 1 scene");
  });
});
