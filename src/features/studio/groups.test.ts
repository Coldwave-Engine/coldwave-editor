import { describe, expect, it } from "vitest";
import { arrangeRows, groupOf, groupThings, pictureOf, plainName, plural, shortCard, thingLabel } from "./groups";

const named = (id: string, name: string) => ({ id, name });
const bare = (id: string) => ({ id, name: null });

describe("the things of the game as a short list", () => {
  it("writes names the way a person does", () => {
    expect(plainName("hud_count")).toBe("Hud count");
    expect(plainName("EmberSpark")).toBe("Ember spark");
    expect(plural("Ember")).toBe("Embers");
    expect(plural("Box")).toBe("Boxes");
    expect(plural("Enemy")).toBe("Enemies");
  });

  it("puts named things first and nameless ones in groups by the game's own part", () => {
    const things = [named("e0", "hero"), bare("e1"), bare("e2"), named("e3", "the_beacon"), bare("e4"), bare("e5")];
    const parts = {
      e1: ["Transform", "Sprite", "Ember"],
      e2: ["Transform", "Crawler"],
      e4: ["Ember", "Transform"],
      e5: ["Crawler", "Transform"],
    };
    const rows = groupThings(things, parts);
    // A thing named in the scene is shown by that name, as the engine writes it.
    expect(rows.map((r) => r.label)).toEqual(["hero", "the_beacon", "Crawlers", "Embers"]);
    expect(rows[3]).toMatchObject({
      kind: "group",
      key: "part:Ember",
      members: [
        { id: "e1", label: "1" },
        { id: "e4", label: "2" },
      ],
    });
  });

  it("never labels a group with the engine's part names", () => {
    const things = [bare("a"), bare("b"), bare("c"), bare("d"), bare("e")];
    const parts = {
      a: ["Transform", "Sprite"],
      b: ["Transform", "Sprite"],
      c: ["Transform", "Rect"],
      d: ["Transform"],
      e: [],
    };
    const rows = groupThings(things, parts);
    expect(rows.map((r) => r.label)).toEqual(["Other things", "Rectangles", "Sprites"]);
    for (const row of rows) expect(row.label).not.toMatch(/Transform|, /);
  });

  it("groups sprites the engine orders or masks as sprites, not by those parts (engine r542 on)", () => {
    const things = [bare("a"), bare("b"), bare("c"), bare("d")];
    const parts = {
      a: ["Transform", "Sprite", "Order"],
      b: ["Transform", "Sprite", "Order"],
      c: ["Transform", "Sprite", "Order", "Mask"],
      d: ["Transform", "Sprite", "Order", "Hero"],
    };
    expect(groupThings(things, parts).map((r) => [r.label, r.kind === "group" ? r.members.length : 1])).toEqual([
      ["Hero", 1],
      ["Sprites", 3],
    ]);
  });

  it("splits sprites by picture only when there is more than one picture", () => {
    const things = [bare("a"), bare("b"), bare("c")];
    const parts = { a: ["Sprite"], b: ["Sprite"], c: ["Sprite"] };
    expect(
      groupThings(things, parts, { a: "art/tiles.png", b: "art/tiles.png", c: "art/tiles.png" }).map((r) => r.label),
    ).toEqual(["Sprites"]);
    const split = groupThings(things, parts, { a: "art/tiles.png", b: "art/tiles.png", c: "art/moon.png" });
    expect(split.map((r) => [r.label, r.kind === "group" ? r.members.length : 1])).toEqual([
      ["Moon", 1],
      ["Tiles", 2],
    ]);
  });

  it("collapses a numbered series of names, and leaves a pair alone", () => {
    const things = [
      named("a", "ember_1"),
      named("b", "ember_2"),
      named("c", "ember_10"),
      named("d", "door_1"),
      named("e", "door_2"),
    ];
    const rows = groupThings(things, {});
    expect(rows.map((r) => r.label)).toEqual(["door_1", "door_2", "embers"]);
    expect(rows[2]).toMatchObject({ key: "name:ember", members: [{ label: "1" }, { label: "2" }, { label: "10" }] });
  });

  it("keeps its order while things come and go: a Cinder-sized game is a handful of rows", () => {
    const things = [
      ...["banner", "camera", "game", "ground", "sky"].map((n, i) => named(`n${i}`, n)),
      ...Array.from({ length: 175 }, (_, i) => bare(`e${i}`)),
    ];
    const parts: Record<string, string[]> = {};
    things.forEach((t, i) => {
      if (!t.name)
        parts[t.id] = i % 3 === 0 ? ["Transform", "Sprite", "Ember"] : i % 3 === 1 ? ["Crawler"] : ["Sprite"];
    });
    const rows = groupThings(things, parts);
    expect(rows).toHaveLength(8);
    const fewer = groupThings(
      things.filter((_, i) => i % 7 !== 0),
      parts,
    );
    expect(fewer.filter((r) => r.kind === "group").map((r) => r.key)).toEqual(
      rows.filter((r) => r.kind === "group").map((r) => r.key),
    );
  });

  it("finds a thing's group and what to call it alone", () => {
    const rows = groupThings([named("h", "hero"), bare("x"), bare("y")], { x: ["Ember"], y: ["Ember"] });
    expect(groupOf(rows, "y")).toBe("part:Ember");
    expect(groupOf(rows, "h")).toBeNull();
    expect(thingLabel(rows, "h")).toBe("hero");
    expect(thingLabel(rows, "y")).toBe("Embers · 2");
    expect(thingLabel(rows, "gone")).toBeNull();
  });
  it("names a thing by its rarest own part, and the only one of a kind is a row, not a group of one", () => {
    const things = [1, 2, 3, 4].map((n) => ({ id: `e${n}`, name: null }));
    const parts = {
      e1: ["Transform", "Sprite", "Hero", "Made"],
      e2: ["Transform", "Sprite", "Made", "Ember"],
      e3: ["Transform", "Sprite", "Ember", "Made"],
      e4: ["Transform", "Sprite", "Made"],
    };
    const rows = groupThings(things, parts);
    expect(rows.map((row) => [row.kind, row.label, row.kind === "group" ? row.members.length : 1])).toEqual([
      ["thing", "Hero", 1],
      ["thing", "Made", 1],
      ["group", "Embers", 2],
    ]);
  });
  it("keeps the sprites of one sheet, however they are cut, as one row of one name, and carries a picture to show", () => {
    const things = [1, 2, 3, 4].map((n) => ({ id: `e${n}`, name: null }));
    const parts = Object.fromEntries(things.map((t) => [t.id, ["Transform", "Sprite"]]));
    const images = {
      e1: "art/things.png#0,0,8,8",
      e2: "art/things.png#16,0,16,12",
      e3: "art/things.png#0,0,8,8",
      e4: "art/things.png#8,0,8,8",
    };
    const rows = groupThings(things, parts, images);
    expect(rows).toMatchObject([
      {
        kind: "group",
        label: "Things",
        picture: "art/things.png#0,0,8,8",
        members: [{ id: "e1" }, { id: "e2" }, { id: "e3" }, { id: "e4" }],
      },
    ]);
    expect(rows).toHaveLength(1);
    // Two files of one name are one row too: a game's three "Conveyor" are one.
    const two = groupThings(things.slice(0, 3), parts, {
      e1: "art/conveyor.png",
      e2: "art/belts/conveyor.png#0,0,8,8",
      e3: "art/hero.png",
    });
    expect(two.map((r) => [r.label, r.kind === "group" ? r.members.length : 1])).toEqual([
      ["Conveyor", 2],
      ["Hero", 1],
    ]);
    expect(pictureOf("art/things.png#16,0,16,12")).toEqual({ path: "art/things.png", cut: [16, 0, 16, 12] });
    expect(pictureOf("art/hero.png")).toEqual({ path: "art/hero.png", cut: null });
  });

  it("tells unnamed members apart by where they stood, and shows a kind drawn from one sheet", () => {
    const things = [bare("e1"), bare("e2"), bare("e3")];
    const parts = { e1: ["Sprite", "Ember"], e2: ["Sprite", "Ember"], e3: ["Sprite", "Crawler"] };
    const images = { e1: "art/things.png#0,0,8,8", e2: "art/things.png#8,0,8,8", e3: "art/things.png#16,0,16,12" };
    const rows = groupThings(things, parts, images, { e1: "412, 96", e2: "40, 8" });
    expect(rows).toMatchObject([
      { kind: "thing", label: "Crawler" },
      {
        kind: "group",
        label: "Embers",
        picture: "art/things.png#0,0,8,8",
        members: [{ label: "1 · 412, 96" }, { label: "2 · 40, 8" }],
      },
    ]);
    // Members drawn from different files have no one picture.
    const mixed = groupThings(things.slice(0, 2), parts, { e1: "a.png", e2: "b.png" });
    expect(mixed[0]).not.toHaveProperty("picture");
  });
});

describe("a long list of things", () => {
  const single = (i: number) => ({ id: `s${i}`, name: `thing_${"abcdefghijklmnop"[i]}` });
  const sparks = [bare("p1"), bare("p2")];
  const parts = { p1: ["Spark"], p2: ["Spark"] };

  it("shows the groups first and the single things after them", () => {
    const shown = arrangeRows(groupThings([single(0), ...sparks, single(1)], parts));
    expect(shown.groups.map((g) => g.label)).toEqual(["Sparks"]);
    expect(shown.singles.map((t) => t.label)).toEqual(["thing_a", "thing_b"]);
    expect(shown).toMatchObject({ search: false });
  });

  it("never hides a game's named things behind one row: Ballast's 36, each by the name its scene gives it", () => {
    // Ballast's things as the engine (r80) lists them for room1 with what common.toml brings.
    const ballast = [
      "again",
      "again_text",
      "camera",
      "foot",
      "game",
      "hint",
      "hold",
      "hud_room",
      "hud_time",
      "logo",
      "pause",
      "pause_name",
      "pause_name_text",
      "plate",
      "quit",
      "quit_text",
      "resume",
      "resume_text",
      "shade",
      "small",
      "title",
      "ballast",
      "crate",
      "door",
      "door_glow",
      "hatch",
      "hero",
      "lift",
      "plank",
      "post",
      "room",
      "shelf",
      "stop",
      "switch_a",
      "switch_b",
      "weight",
    ].map((name, i) => named(`e${i}.0`, name));
    const shown = arrangeRows(groupThings(ballast, {}));
    expect(shown.groups).toEqual([]);
    expect(shown.singles.map((t) => t.label)).toEqual(ballast.map((t) => t.name));
    expect(shown).not.toHaveProperty("folded");
  });

  it("offers a search from twelve rows on; a search finds groups by name or member and folds nothing", () => {
    const rows = groupThings([...Array.from({ length: 11 }, (_, i) => single(i)), ...sparks], parts);
    expect(arrangeRows(rows.slice(0, 11)).search).toBe(false);
    expect(arrangeRows(rows).search).toBe(true);
    const found = arrangeRows(rows, " THING C ");
    expect(found).toMatchObject({ groups: [], singles: [{ label: "thing_c" }] });
    expect(arrangeRows(rows, "spark").groups).toHaveLength(1);
    expect(arrangeRows(rows, "2").groups).toHaveLength(1);
    expect(arrangeRows(rows, "zebra")).toMatchObject({ groups: [], singles: [] });
  });
});

describe("the short card of a thing", () => {
  const n = (name: string, value: number) => ({ name, value: { kind: "number", value } });
  const t = (name: string, value: string) => ({ name, value: { kind: "text", value } });
  const bridge = [
    { component: "Transform", fields: [n("x", 305), n("y", 120)] },
    { component: "Rotation", fields: [n("angle", 100)] },
    { component: "Sprite", fields: [t("image", "art/things.png"), n("w", 0), n("h", 0), n("layer", 2)] },
    { component: "Body", fields: [t("kind", "dynamic"), n("vx", 0), n("gravity", 1)] },
    { component: "Collider", fields: [t("shape", "box"), n("w", 126), n("h", 6), n("friction", 0.9)] },
    { component: "Joint", fields: [t("kind", "revolute"), n("x", -60)] },
    { component: "Screen", fields: [] },
  ];

  it("shows place, angle and the body's kind as fields and every engine part as one line", () => {
    expect(shortCard(bridge, new Set(["Crate"]))).toEqual({
      place: [
        ["Transform", "x"],
        ["Transform", "y"],
        ["Rotation", "angle"],
        ["Body", "kind"],
      ],
      own: [],
      lines: [
        { component: "Sprite", says: "things.png" },
        { component: "Body", says: "dynamic" },
        { component: "Collider", says: "box 126×6" },
        { component: "Joint", says: "revolute" },
        { component: "Screen", says: "" },
      ],
    });
  });

  it("shows the game's own components whole, and one size: the rectangle's before the sprite's", () => {
    const paddle = [
      { component: "Transform", fields: [n("x", 40), n("y", 270)] },
      { component: "Rect", fields: [n("w", 14), n("h", 96), n("color", 1)] },
      { component: "Sprite", fields: [t("image", "a.png"), n("w", 8), n("h", 8)] },
      { component: "Player", fields: [n("index", 0)] },
    ];
    // With no word from the engine on what the game declares, its own parts are the ones the engine does not ship.
    for (const declared of [new Set(["Player"]), null]) {
      const card = shortCard(paddle, declared);
      expect(card.place).toEqual([
        ["Transform", "x"],
        ["Transform", "y"],
        ["Rect", "w"],
        ["Rect", "h"],
      ]);
      expect(card.own).toEqual(["Player"]);
      expect(card.lines).toEqual([
        { component: "Rect", says: "14×96" },
        { component: "Sprite", says: "a.png 8×8" },
      ]);
    }
  });
});
