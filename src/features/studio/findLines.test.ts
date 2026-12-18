import { describe, expect, it } from "vitest";
import { inked, thingAtLine } from "./findLines";

describe("what Find anything says of a line", () => {
  const scene = [
    "[ground]",
    "Solid = {}",
    "",
    "[hero]",
    'Sprite = { image = "art/hero.png" }',
    "[hero.more]",
    "x = 1",
  ].join("\n");

  it("names the thing a scene's line is written for, by the table over it", () => {
    expect(thingAtLine(scene, 1)).toBe("ground");
    expect(thingAtLine(scene, 2)).toBe("ground");
    expect(thingAtLine(scene, 5)).toBe("hero");
    expect(thingAtLine(scene, 7)).toBe("hero");
    expect(thingAtLine("# a comment\nx = 1", 2)).toBeNull();
  });

  it("draws a script's line in the frame's inks, the query marked once", () => {
    expect(inked('local speed = find("hero") -- go', "luau", "hero")).toEqual([
      { text: "local", ink: "k", hit: false },
      { text: " speed = ", ink: null, hit: false },
      { text: "find", ink: "a", hit: false },
      { text: "(", ink: null, hit: false },
      { text: '"', ink: "s", hit: false },
      { text: "hero", ink: "s", hit: true },
      { text: '"', ink: "s", hit: false },
      { text: ") ", ink: null, hit: false },
      { text: "-- go", ink: "c", hit: false },
    ]);
  });

  it("draws a scene's line: its table a word of the language, its key a name", () => {
    expect(inked("[hero]", "toml", "")).toEqual([{ text: "[hero]", ink: "k", hit: false }]);
    expect(inked("Solid = { on = true, w = 12 }", "toml", "")).toEqual([
      { text: "Solid", ink: "a", hit: false },
      { text: " = { on = ", ink: null, hit: false },
      { text: "true", ink: "k", hit: false },
      { text: ", w = ", ink: null, hit: false },
      { text: "12", ink: "n", hit: false },
      { text: " }", ink: null, hit: false },
    ]);
  });
});
