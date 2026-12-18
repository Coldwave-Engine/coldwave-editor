import { describe, expect, it } from "vitest";
import { gameSaid, numberText, tablesOf } from "./gameSaid";

/** `game.info` as the pinned engine answers for a game with two tuning numbers, one set while it runs. */
const INFO = {
  actions: ["move_x", "jump"],
  background: 1382172,
  checksum: "e1aa154fa801bcbf",
  filter: "nearest",
  height: 540,
  players: 1,
  project: "game.toml",
  scene: "demo.toml",
  scenes: ["demo.toml"],
  scripts: ["demo.luau"],
  step: 0,
  tuning: [
    { default: 9.0, max: null, min: null, name: "jump", step: null, value: 9.0 },
    { default: 220.0, max: null, min: null, name: "speed", step: null, value: 250.0 },
  ],
  width: 960,
};

describe("the game as the engine says it", () => {
  it("reads the numbers of [tuning] as they run and as the game was loaded with them", () => {
    const said = gameSaid(INFO);
    expect(said.tuning.map((t) => [t.name, t.value, t.default])).toEqual([
      ["jump", 9, 9],
      ["speed", 250, 220],
    ]);
    expect([said.width, said.height, said.filter]).toEqual([960, 540, "nearest"]);
  });

  it("says nothing an older engine left out", () => {
    const said = gameSaid({ step: 3, scripts: ["a.luau"] });
    expect(said.tuning).toEqual([]);
    expect(said.scenes).toEqual([]);
    expect(said.width).toBeNull();
    expect(said.filter).toBeNull();
  });

  it("writes a number with a real minus and no more places than it has", () => {
    expect(numberText(48)).toBe("48");
    expect(numberText(0.92)).toBe("0.92");
    expect(numberText(-980)).toBe("−980");
    expect(numberText(0.1 + 0.2)).toBe("0.3");
  });
});

describe("the project file's tables", () => {
  const text = [
    'scene = "room1.toml"',
    "",
    "[window]",
    "size = [960, 540]",
    "",
    "[tuning]",
    "speed = 48",
    "# jump = 1 is a comment, not a number",
    "jump = { value = 132, min = 100, max = 500 }",
    "",
    "[physics]",
    "gravity = [0, -980]",
    "substeps = 4 # stiffer",
    "",
    "[clips]",
    'idle = { image = "art/hero.png", frame = [12, 17], at = [0, 0], count = 2, fps = 4 }',
    'run = { image = "art/hero.png", frame = [12, 17], at = [0, 17], count = 6 }',
    "",
    "[ui]",
    'y = "move_y"',
    'accept = "jump"',
    'start = "play"',
    "",
    "[ui.theme]",
    "focus = 0xf2a53b",
    "normal = 0x252b3f # the rest",
  ].join("\n");

  it("finds each table's line and each tuning number's", () => {
    const tables = tablesOf(text);
    expect(tables.lines.window).toBe(3);
    expect(tables.lines.tuning).toBe(6);
    expect(tables.tuning).toEqual({ speed: 7, jump: 9 });
  });

  it("says what [physics], [clips] and [ui] write, and only that", () => {
    const tables = tablesOf(text);
    expect(tables.physics).toEqual({ gravity: "0, −980", substeps: "4" });
    expect(tables.clips).toEqual([
      { name: "idle", image: "art/hero.png", count: 2, fps: 4, loop: true, line: 16 },
      { name: "run", image: "art/hero.png", count: 6, fps: null, loop: true, line: 17 },
    ]);
    expect(tablesOf('[clips]\nland = { frame = [16, 16], count = 3, loop = false, end = "landed" }').clips).toEqual([
      { name: "land", image: null, count: 3, fps: null, loop: false, line: 2 },
    ]);
    expect(tables.ui).toEqual({
      actions: ["move_y", "jump"],
      focus: "0xf2a53b",
      // Each action by its key, and the theme's colours in the order the file writes them.
      keys: { y: "move_y", accept: "jump", start: "play" },
      theme: [
        ["focus", "0xf2a53b"],
        ["normal", "0x252b3f"],
      ],
    });
  });

  it("has no table the file does not have", () => {
    const tables = tablesOf('scene = "a.toml"\n[input]\nactions = ["jump"]\n');
    expect(tables.physics).toBeNull();
    expect(tables.clips).toBeNull();
    expect(tables.ui).toBeNull();
    expect(tables.lines).toEqual({ input: 2 });
  });
});
