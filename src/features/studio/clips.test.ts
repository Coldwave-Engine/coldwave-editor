/** An animation's clips as the project file writes them, a value written over, and who plays one. */
import { describe, expect, it } from "vitest";
import {
  cellsOf,
  changed,
  clipsOf,
  frameAt,
  playsFrom,
  playsOf,
  refusedBy,
  sheetsOf,
  stretchesOf,
  type SheetClip,
} from "./clips";

const GAME = [
  'scene = "room.toml"',
  "",
  "# The hero's clips.",
  "[clips]",
  'idle = { image = "art/hero.png", frame = [12, 17], at = [0, 0], count = 2, fps = 4 }',
  'run = { image = "art/hero.png", frame = [12, 17], at = [0, 17], count = 6, events = [{ frame = 2, name = "footstep" }, { frame = 5, name = "footstep" }] } # the run',
  "# jump = { count = 9 }",
  'land = { frame = [12, 17], at = [0, 51], count = 2, fps = 12, loop = false, end = "landed" }',
  "long = {",
  "",
  "[window]",
  "size = [320, 180]",
].join("\n");

const clip = (name: string): SheetClip => clipsOf(GAME).clips!.find((c) => c.name === name)!;

describe("the clips a project file writes", () => {
  it("reads each clip's line: its picture, cell, start, frames, speed, loop, end and events", () => {
    const written = clipsOf(GAME);
    expect(written.line).toBe(4);
    expect(written.clips!.map((c) => [c.name, c.line])).toEqual([
      ["idle", 5],
      ["run", 6],
      ["land", 8],
    ]);
    expect(clip("run")).toMatchObject({
      image: "art/hero.png",
      frame: [12, 17],
      at: [0, 17],
      count: 6,
      fps: null,
      loop: true,
      end: null,
      events: [
        { frame: 2, name: "footstep" },
        { frame: 5, name: "footstep" },
      ],
    });
    expect(clip("run").text.endsWith("}] }")).toBe(true);
    expect(clip("land")).toMatchObject({ image: null, loop: false, end: "landed", fps: 12 });
    // A value this does not read is named, never guessed at.
    expect(written.unread).toEqual(["long"]);
    expect(sheetsOf(written.clips!)).toEqual(["art/hero.png", null]);
  });

  it("says a file with no [clips] table has none", () => {
    expect(clipsOf('scene = "room.toml"\n')).toEqual({ line: null, clips: null, unread: [] });
    expect(clipsOf("[clips]\n").clips).toEqual([]);
  });
});

describe("one value of a clip written over", () => {
  it("changes that entry alone, where it stands", () => {
    expect(changed(clip("idle"), { set: "fps", value: 6 })).toBe(
      '{ image = "art/hero.png", frame = [12, 17], at = [0, 0], count = 2, fps = 6 }',
    );
    expect(changed(clip("idle"), { set: "at", value: [24, 0] })).toBe(
      '{ image = "art/hero.png", frame = [12, 17], at = [24, 0], count = 2, fps = 4 }',
    );
  });

  it("writes a value the line left out at its end", () => {
    expect(changed(clip("run"), { set: "fps", value: 12 })).toBe(
      '{ image = "art/hero.png", frame = [12, 17], at = [0, 17], count = 6, events = [{ frame = 2, name = "footstep" }, { frame = 5, name = "footstep" }], fps = 12 }',
    );
  });

  it("writes loop only as loop = false, and a clip set to loop lets go of its end", () => {
    expect(changed(clip("idle"), { set: "loop", value: false })).toBe(
      '{ image = "art/hero.png", frame = [12, 17], at = [0, 0], count = 2, fps = 4, loop = false }',
    );
    expect(changed(clip("land"), { set: "loop", value: true })).toBe(
      "{ frame = [12, 17], at = [0, 51], count = 2, fps = 12 }",
    );
    expect(changed(clip("land"), { set: "end", value: "" })).toBe(
      "{ frame = [12, 17], at = [0, 51], count = 2, fps = 12, loop = false }",
    );
  });

  it("names, moves and takes away a frame's event, and drops the events of frames a shorter clip has not", () => {
    expect(changed(clip("run"), { set: "event", frame: 2, value: "step" })).toContain(
      'events = [{ frame = 2, name = "step" }, { frame = 5, name = "footstep" }]',
    );
    expect(changed(clip("run"), { set: "event", frame: 5, value: "" })).toContain(
      'events = [{ frame = 2, name = "footstep" }] }',
    );
    expect(changed(clip("idle"), { set: "event", frame: 1, value: 'a "b"' })).toContain(
      'events = [{ frame = 1, name = "a \\"b\\"" }]',
    );
    expect(changed(clip("run"), { set: "count", value: 4 })).toBe(
      '{ image = "art/hero.png", frame = [12, 17], at = [0, 17], count = 4, events = [{ frame = 2, name = "footstep" }] }',
    );
    expect(changed(clip("run"), { set: "count", value: 2 })).toBe(
      '{ image = "art/hero.png", frame = [12, 17], at = [0, 17], count = 2 }',
    );
  });

  it("knows what the engine holds a clip to", () => {
    expect(refusedBy(clip("run"), { set: "count", value: 0 })).toBe("frames");
    expect(refusedBy(clip("run"), { set: "count", value: 2.5 })).toBe("frames");
    expect(refusedBy(clip("run"), { set: "fps", value: 0 })).toBe("fps");
    expect(refusedBy(clip("run"), { set: "fps", value: 241 })).toBe("fps");
    expect(refusedBy(clip("run"), { set: "fps", value: 2.5 })).toBeNull();
    expect(refusedBy(clip("run"), { set: "frame", value: [0, 17] })).toBe("size");
    expect(refusedBy(clip("run"), { set: "at", value: [-1, 0] })).toBe("at");
    expect(refusedBy(clip("run"), { set: "event", frame: 6, value: "x" })).toBe("whole");
    expect(refusedBy(clip("run"), { set: "loop", value: false })).toBeNull();
  });
});

describe("what a clip shows", () => {
  it("lays its frames left to right from where it starts", () => {
    expect(cellsOf(clip("run")).map((c) => [c.x, c.y])).toEqual([
      [0, 17],
      [12, 17],
      [24, 17],
      [36, 17],
      [48, 17],
      [60, 17],
    ]);
    expect(cellsOf({ ...clip("run"), frame: null })).toEqual([]);
  });

  it("goes round at its speed, or holds its last frame when it plays once", () => {
    // The engine's 10 a second where the line names no speed.
    expect([0, 0.09, 0.1, 0.55, 0.6, 1.25].map((t) => frameAt(clip("run"), t))).toEqual([0, 0, 1, 5, 0, 0]);
    expect([0, 0.09, 0.5].map((t) => frameAt(clip("land"), t))).toEqual([0, 1, 1]);
  });

  it("makes stretches of a thing's clip step by step", () => {
    const values = [
      { step: 28, value: "idle" },
      { step: 29, value: "idle" },
      { step: 30, value: "run" },
      { step: 31, value: "run" },
      { step: 32, value: null },
      { step: 33, value: "run" },
    ];
    expect(stretchesOf(values)).toEqual([
      { from: 28, to: 29, clip: "idle" },
      { from: 30, to: 31, clip: "run" },
      { from: 32, to: 32, clip: null },
      { from: 33, to: 33, clip: "run" },
    ]);
  });
});

describe("who plays a clip", () => {
  // As the pinned engine answered graph.uses for the Clip part and its name field, merged.
  const uses = [
    { file: "hero.luau", how: "set", line: 6 },
    { file: "hero.luau", how: "set", line: 7 },
    { file: "hero.luau", how: "set", line: 10 },
    { file: "room.toml", how: "scene", line: 4 },
    { file: "room.toml", how: "scene", line: 9 },
    { file: "hero.luau", how: "set", line: 6 },
  ];
  const texts = {
    "room.toml": [
      "[hero]",
      "Transform = { x = 40, y = 40 }",
      'Sprite = { image = "art/hero.png" }',
      'Clip = { name = "idle" }',
      "",
      "[slime.Transform]",
      "x = 80",
      "[slime.Clip]",
      'name = "idle"',
    ].join("\n"),
    "hero.luau": [
      "function step(dt)",
      '    local hero = find("hero")',
      "    local n = (state.n or 0) + 1",
      "    state.n = n",
      "    if n == 30 then",
      '        set(hero, "Clip", "name", "run")',
      '        set(hero, "Clip", "time", 0)',
      "    end",
      "    if n == 90 then",
      '        set(hero, "Clip", "name", "land")',
    ].join("\n"),
  };

  it("keeps the lines that name the clip: a scene's things, and a script's lines", () => {
    expect(playsOf("idle", uses, texts)).toEqual([
      { file: "room.toml", line: 4, thing: "hero" },
      { file: "room.toml", line: 9, thing: "slime" },
    ]);
    expect(playsOf("run", uses, texts)).toEqual([{ file: "hero.luau", line: 6, thing: null }]);
    expect(playsOf("land", uses, texts)).toEqual([{ file: "hero.luau", line: 10, thing: null }]);
    expect(playsOf("jump", uses, texts)).toEqual([]);
  });

  it("takes who plays a clip from the engine's own answer: the project's line is where it is declared, not a play", () => {
    // As r188 answers `graph.uses {kind: "clip"}`: no line of text is matched here.
    const said = [
      { column: 36, file: "hero.luau", how: "set", line: 6 },
      { column: 1, file: "game.toml", how: "project", line: 11 },
    ];
    expect(playsFrom(said, texts)).toEqual([{ file: "hero.luau", line: 6, thing: null }]);
    // A scene's thing is the table its line is under; a file that cannot be read still gives the line.
    expect(playsFrom([{ file: "room.toml", how: "scene", line: 9 }], texts)).toEqual([
      { file: "room.toml", line: 9, thing: "slime" },
    ]);
    expect(playsFrom([{ file: "gone.toml", how: "scene", line: 3 }], texts)).toEqual([
      { file: "gone.toml", line: 3, thing: null },
    ]);
  });
});
