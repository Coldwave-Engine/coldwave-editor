import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readApi } from "./luauApi";
import { gameNameAt, localUses, memberIn } from "./luauNames";

/** What `frost reference --types game.toml` and `--all` write of the first 2D game (engine r336). */
const recorded = JSON.parse(readFileSync("e2e/fixtures/studio/code-intel-r336.json", "utf8")) as {
  types: string;
  text: string;
};
const api = readApi(recorded.types, recorded.text, {
  actions: ["move_x", "jump"],
  sounds: ["sounds/jump.wav"],
  libraries: ["lib/kit.luau"],
  scenes: ["demo.toml"],
  entities: ["player"],
});

/** The name at `|` of `source`. */
function at(source: string) {
  const pos = source.indexOf("|");
  return gameNameAt(api, source.slice(0, pos) + source.slice(pos + 1), pos);
}
const KIT = 'local kit = library("lib/kit.luau")\n';

describe("the game's name at a place of a script", () => {
  it("is a part, a field of it, an action, a thing, an event or a file between quotes", () => {
    expect(at('local vy = get(p, "Pla|yer", "vy")')).toMatchObject({ kind: "part", name: "Player", from: 19, to: 25 });
    expect(at('local vy = get(p, "Player", "v|y")')).toMatchObject({ kind: "field", name: "vy", part: "Player" });
    expect(at('set(p, "Transform", "|x", 1)')).toMatchObject({ kind: "field", name: "x", part: "Transform" });
    expect(at('if input.held(0, "ju|mp") then end')).toMatchObject({ kind: "action", name: "jump" });
    expect(at('local hero = find("pla|yer")')).toMatchObject({ kind: "thing", name: "player" });
    expect(at('send("coll|ected", p, 1)')).toMatchObject({ kind: "event", name: "collected" });
    expect(at('for _, e in events("coll|ected") do end')).toMatchObject({ kind: "event", name: "collected" });
    expect(at('sound.play("sounds/ju|mp.wav")')).toMatchObject({ kind: "file", name: "sounds/jump.wav" });
    expect(at('scene.load("de|mo.toml")')).toMatchObject({ kind: "file", name: "demo.toml" });
    expect(at('set(p, "Sprite", "image", "art/he|ro.png")')).toMatchObject({ kind: "file", name: "art/hero.png" });
  });

  it("is a tuning number after tuning., and a library's member after the local that holds it", () => {
    expect(at("x += tuning.sp|eed * dt")).toMatchObject({ kind: "tuning", name: "speed", from: 12, to: 17 });
    expect(at(`${KIT}local v = kit.appr|oach(1, 2, 3)`)).toMatchObject({
      kind: "member",
      name: "approach",
      library: "lib/kit.luau",
      path: "approach",
    });
    expect(at(`${KIT}local v = k|it.approach(1, 2, 3)`)).toMatchObject({ kind: "local", name: "kit", at: 6 });
  });

  it("is a name the script declares, at its declaration and at each use", () => {
    const source = "local speed = 1\nlocal function go(dt)\n    return sp|eed * dt\nend\n";
    expect(at(source)).toMatchObject({ kind: "local", name: "speed", at: 6 });
    expect(at("local sp|eed = 1\n")).toMatchObject({ kind: "local", name: "speed", at: 6 });
    expect(at("local function go(d|t)\n    return dt\nend\n")).toMatchObject({ kind: "local", name: "dt" });
  });

  it("is nothing in a comment, in a text no call names, or for the engine's own functions", () => {
    expect(at('-- get(p, "Pla|yer", "vy")')).toBeNull();
    expect(at('local s = "hel|lo"')).toBeNull();
    expect(at('local e = fi|nd("player")')).toBeNull();
    expect(at("local t = {}\nlocal v = t.fi|eld")).toBeNull();
  });
});

describe("the places a script's own name is", () => {
  it("are its declaration and the uses that see it, not a shadowing one's, a text's or a field's", () => {
    const source = [
      "local speed = 1",
      "local function go(dt)",
      '    local s = "speed"',
      "    return speed * dt -- speed",
      "end",
      "local function stop(speed)",
      "    return speed + t.speed",
      "end",
    ].join("\n");
    const uses = localUses(source, "speed", 6).map((u) => source.slice(0, u.from).split("\n").length);
    expect(uses).toEqual([1, 4]);
  });
});

describe("where a library declares a member", () => {
  it("is its function, or the key that holds it", () => {
    const kit =
      "local kit = {}\n\nfunction kit.approach(a, b, by)\nend\n\nkit.ease = {}\nkit.ease.linear = function(t) return t end\nreturn kit\n";
    expect(kit.slice(memberIn(kit, "approach")!).startsWith("approach(a")).toBe(true);
    expect(kit.slice(memberIn(kit, "ease.linear")!).startsWith("linear = function")).toBe(true);
    expect(memberIn(kit, "missing")).toBeNull();
  });
});
