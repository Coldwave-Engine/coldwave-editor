import { expect, test } from "vitest";
import { sceneWord } from "./sceneWord";

test("a game's scenes are counted by the name its files share", () => {
  expect(sceneWord(["room1.toml", "room2.toml", "room3.toml"])).toBe("room");
  expect(sceneWord(["level.toml"])).toBe("level");
  expect(sceneWord(["levels/level1.toml", "levels/level2.toml"])).toBe("level");
});

test("any other naming, a mix or no list is scenes", () => {
  expect(sceneWord(["title.toml", "yard.toml", "dusk.toml"])).toBe("scene");
  expect(sceneWord(["room1.toml", "level2.toml"])).toBe("scene");
  expect(sceneWord(["court.toml"])).toBe("scene");
  expect(sceneWord([])).toBe("scene");
});
