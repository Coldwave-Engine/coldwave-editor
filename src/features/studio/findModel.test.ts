import { describe, expect, it } from "vitest";
import { findAll, marked, thingFacts, type Sources } from "./findModel";

const thing = (name: string, group: string, line: number, values: string[] = []) => ({
  id: name,
  name,
  group,
  scene: "room1.toml",
  line,
  drawn: "thing" as const,
  values,
});

const from: Sources = {
  things: [
    thing("hero", "actors", 30, ["Speed 48", "Jump 132"]),
    thing("ball", "actors", 41),
    thing("key", "pickups", 64),
    thing("chest", "pickups", 66, ["Holds key"]),
    thing("bat", "actors", 88),
    thing("slime_1", "actors", 47),
  ],
  sources: [
    { file: "chest.luau", text: '-- the key opens it\nfunction step(dt)\n  local key = find("key")\nend\n' },
    { file: "room1.toml", text: '[key]\nSprite = { image = "art/key.png" }\n' },
  ],
  assets: [
    { path: "art/hero.png", icon: "image", says: "art · 12 × 17", usedBy: "on hero", user: "hero", changed: "" },
    { path: "art/key.png", icon: "image", says: "art · 8 × 4", usedBy: "on key", user: "key", changed: "" },
    {
      path: "sounds/key.ogg",
      icon: "sound",
      says: "sounds · 0.3 s",
      usedBy: "chest.luau:13",
      user: "chest.luau:13",
      changed: "",
    },
  ],
  actions: [
    { id: "a", title: "Play or pause the game", key: "Space", description: "" },
    { id: "b", title: "Undo", key: "⌘Z", description: "" },
    { id: "c", title: "Redo", key: "⇧⌘Z", description: "" },
    { id: "d", title: "Show the keys", key: "?", description: "" },
  ],
  settings: [{ title: "Keys of the game", now: "5 actions", place: "game.toml:24", description: "" }],
};

describe("find anything", () => {
  it("with no query: five things, two assets, three actions; no lines, no settings", () => {
    const got = findAll("", from);
    expect(got.map((s) => [s.head, s.found.length])).toEqual([
      ["Things", 5],
      ["Assets", 2],
      ["Actions", 3],
    ]);
    expect(got[0]!.found[0]).toMatchObject({ kind: "thing", said: "actors · room1" });
  });

  it("finds in five kinds, a thing by its name first, then by a value it holds", () => {
    const got = findAll("key", from);
    expect(got.map((s) => s.head)).toEqual(["Things", "Scripts and lines", "Assets", "Actions", "Settings"]);
    expect(got[0]!.found).toMatchObject([
      { kind: "thing", said: "pickups · room1" },
      { kind: "thing", said: "Holds key" },
    ]);
    // A comment is not a line of the game's.
    expect(got[1]!.found).toEqual([
      { kind: "line", file: "chest.luau", line: 3, text: 'local key = find("key")' },
      { kind: "line", file: "room1.toml", line: 1, text: "[key]" },
      { kind: "line", file: "room1.toml", line: 2, text: 'Sprite = { image = "art/key.png" }' },
    ]);
    expect(got[2]!.found.map((f) => f.kind === "asset" && f.asset.path)).toEqual(["art/key.png", "sounds/key.ogg"]);
    expect(got[3]!.found.map((f) => f.kind === "action" && f.action.title)).toEqual(["Show the keys"]);
    expect(findAll("nothing like it", from)).toEqual([]);
  });

  it("a scene that names a thing many times does not hide the scripts that use it (walk 37, break 11)", () => {
    const scene = Array.from({ length: 9 }, (_, i) => `[hero_${i}]`).join("\n");
    const got = findAll("hero", {
      ...from,
      sources: [
        { file: "game.toml", text: "Hero = {}\n" },
        { file: "room1.toml", text: scene },
        { file: "main.luau", text: '-- the hero\nlocal hero = find("hero")\nset(hero, "Mover", "vx", 1)\n' },
      ],
    });
    const lines = got.find((s) => s.head === "Scripts and lines")!.found;
    expect(lines.map((f) => f.kind === "line" && `${f.file}:${f.line}`)).toEqual([
      "main.luau:2",
      "main.luau:3",
      "game.toml:1",
      "room1.toml:1",
      "room1.toml:2",
    ]);
  });

  it("marks where the query is in a text, whatever its case", () => {
    expect(marked("Keys of the game", "key")).toEqual([
      ["Key", true],
      ["s of the game", false],
    ]);
    expect(marked('find("key")', "KEY")).toEqual([
      ['find("', false],
      ["key", true],
      ['")', false],
    ]);
    expect(marked("hero", "")).toEqual([["hero", false]]);
  });
});

describe("what the preview says under a thing's name", () => {
  const v = (value: unknown) => ({ kind: typeof value === "number" ? "number" : "text", value });
  const parts = [
    {
      component: "Transform",
      fields: [
        { name: "x", value: v(120) },
        { name: "y", value: v(118) },
      ],
    },
    {
      component: "Sprite",
      fields: [
        { name: "image", value: v("art/hero.png") },
        { name: "src_w", value: v(12) },
        { name: "src_h", value: v(17) },
      ],
    },
    {
      component: "Hero",
      fields: [
        { name: "speed", value: v(220) },
        { name: "jump", value: v(300) },
      ],
    },
    { component: "Body", fields: [{ name: "kind", value: v("moving") }] },
    {
      component: "Collider",
      fields: [
        { name: "shape", value: v("capsule") },
        { name: "w", value: v(10) },
        { name: "h", value: v(17) },
      ],
    },
  ];
  it("is where it is, what draws it, its script with its values, and its body, in the frame's order", () => {
    expect(
      thingFacts(
        parts,
        (c) => c === "Hero",
        () => "hero.luau",
      ),
    ).toEqual([
      { name: "Position", value: "120.0, 118.0" },
      { name: "Image", value: "art/hero.png · 12 × 17" },
      { name: "hero.luau", value: "speed 220 · jump 300", asName: true },
      { name: "Body", value: "moving · capsule · 10 × 17" },
    ]);
  });
  it("names a part with no values as the inspector does, a marker", () => {
    const hero = [parts[0]!, { component: "Hero", fields: [] }];
    expect(
      thingFacts(
        hero,
        (c) => c === "Hero",
        () => "game.toml",
      ),
    ).toEqual([
      { name: "Position", value: "120.0, 118.0" },
      { name: "Hero", value: "Marker: no fields", asName: true, marker: true },
    ]);
  });
  it("says a thing with no part of the game's own has no script, and a shape by its size", () => {
    const shape = [
      parts[0]!,
      {
        component: "Rect",
        fields: [
          { name: "w", value: v(36) },
          { name: "h", value: v(36) },
        ],
      },
    ];
    expect(
      thingFacts(
        shape,
        () => false,
        () => null,
      ),
    ).toEqual([
      { name: "Position", value: "120.0, 118.0" },
      { name: "Shape", value: "36 × 36" },
      { name: "Script", value: "none" },
    ]);
  });
});
