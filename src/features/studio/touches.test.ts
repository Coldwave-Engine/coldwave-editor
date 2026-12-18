// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lineCount, sceneTouches, scriptTouches, stateLine, touchesOf } from "./touches";

const HERO = `-- hero.luau: walks and jumps. tuning.ghost and state.ghost in a comment are not read.
function on_scene(name: string)
    state.coyote, state.buffer = 0, 0
    state.held = false
end

function step(dt: number)
    local hero = find("hero") :: Entity
    local move: number = input.get(0, "move")
    local press = input.held(0, "jump")
    local vy: number = get(hero, "Mover", "vy")
    if get(hero, "Mover", "grounded") then state.coyote = 6 end
    vy = tuning.jump -- not tuning.other
    sound.play("jump.ogg", { volume = 0.5 })
    set(hero, "Mover", "vx", move * tuning.speed)
    set(hero, "Mover", "vy", vy)
    set(hero, "Sprite", "flip_x", move < 0)
    local s = "state.inside a string is -- not a comment"; state.air = 1
end
`;

describe("what a script touches, read from its text", () => {
  const t = scriptTouches(HERO);

  it("counts the lines as an editor numbers them", () => {
    expect(t.lines).toBe(19);
    expect(lineCount("")).toBe(0);
    expect(lineCount("a")).toBe(1);
    expect(lineCount("a\nb")).toBe(2);
    expect(lineCount("a\nb\n")).toBe(2);
  });

  it("finds the actions and the tuning numbers it reads, each at its first line", () => {
    expect(t.actions).toEqual([
      { name: "move", line: 9, times: 1 },
      { name: "jump", line: 10, times: 1 },
    ]);
    expect(t.tuning).toEqual([
      { name: "jump", line: 13, times: 1 },
      { name: "speed", line: 15, times: 1 },
    ]);
  });

  it("finds the fields it reads and the fields it writes, apart", () => {
    expect(t.reads.map((r) => `${r.name}:${r.line}`)).toEqual(["Mover.vy:11", "Mover.grounded:12"]);
    expect(t.writes.map((w) => `${w.name}:${w.line}`)).toEqual(["Mover.vx:15", "Mover.vy:16", "Sprite.flip_x:17"]);
  });

  it("finds the sounds it plays and what it keeps in state, a key once however often written", () => {
    expect(t.plays).toEqual([{ name: "jump.ogg", line: 14, times: 1 }]);
    expect(t.keeps.map((k) => `${k.name}:${k.line}×${k.times}`)).toEqual([
      "coyote:3×2",
      "buffer:3×1",
      "held:4×1",
      // The words inside the string on its line are the string's; the statement after it is read.
      "inside:18×1",
      "air:18×1",
    ]);
  });

  it("reads nothing out of a comment", () => {
    expect(t.tuning.map((x) => x.name)).not.toContain("ghost");
    expect(t.tuning.map((x) => x.name)).not.toContain("other");
    expect(t.keeps.map((x) => x.name)).not.toContain("ghost");
  });

  it("reads the engine's own first 2D script: its action, its fields, its one kept key", () => {
    const text = readFileSync(
      new URL("../../../crates/ide-engine/tests/fixtures/first-2d/demo.luau", import.meta.url),
      "utf8",
    );
    const demo = scriptTouches(text);
    expect(demo.lines).toBe(73);
    expect(demo.actions.map((a) => a.name)).toEqual(["jump", "move_x"]);
    expect(demo.tuning).toEqual([]);
    expect(demo.reads.map((r) => r.name)).toEqual([
      "Transform.x",
      "Transform.y",
      "Rect.w",
      "Rect.h",
      "Player.vy",
      "Player.grounded",
    ]);
    expect(demo.writes.map((w) => `${w.name}:${w.line}`)).toEqual([
      "Transform.x:49",
      "Transform.y:50",
      "Player.vy:51",
      "Player.grounded:52",
    ]);
    expect(demo.keeps).toEqual([{ name: "score", line: 13, times: 4 }]);
  });
});

describe("what a scene holds, and which files are read", () => {
  it("lists a scene's things at their lines, not their parts", () => {
    const scene = sceneTouches("# the first level\n[ground]\nSolid = {}\n\n[player]\n[player.Sprite]\nimage = 1\n");
    expect(scene.lines).toBe(7);
    expect(scene.things).toEqual([
      { name: "ground", line: 2, times: 1 },
      { name: "player", line: 5, times: 1 },
    ]);
  });

  it("reads a script and a scene, and nothing else", () => {
    expect(touchesOf("a/b.luau", "")?.kind).toBe("script");
    expect(touchesOf("room.toml", "")?.kind).toBe("scene");
    expect(touchesOf("art/hero.png", "")).toBeNull();
  });
});

describe("a script's kept state in a line", () => {
  it("says each key and its value, a table by its size", () => {
    expect(
      stateLine({
        coyote: 6,
        buffer: 0,
        time: 0.5000000260770321,
        held: false,
        mode: "title",
        slimes: [1, 2],
        r: { a: 1 },
      }),
    ).toBe('coyote 6 · buffer 0 · time 0.5 · held false · mode "title" · slimes [2] · r {1}');
    expect(stateLine({})).toBe("");
  });
});
