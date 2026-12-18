import { describe, expect, it } from "vitest";
import { partsByThing, readPictures, readThingParts, thingCount, type Read } from "./thingParts";

/** An engine's `world.query` over a world given as each thing's parts, with every question it was asked. */
function world(things: Record<string, Record<string, Record<string, unknown>>>) {
  const asked: Record<string, unknown>[] = [];
  const read: Read = async (method, params) => {
    expect(method).toBe("world.query");
    asked.push(params);
    const {
      with: has = [],
      without = [],
      limit = 100,
      fields,
    } = params as {
      with?: string[];
      without?: string[];
      limit?: number;
      fields?: string[];
    };
    const found = Object.keys(things).filter(
      (id) => has.every((part) => things[id]![part]) && !without.some((part) => things[id]![part]),
    );
    const entities = found.slice(0, limit).map((id) => ({
      id,
      name: null,
      components: Object.fromEntries(
        [...new Set((fields ?? []).map((field) => field.split(".")[0]!))]
          .filter((part) => things[id]![part])
          .map((part) => [part, things[id]![part]]),
      ),
    }));
    return { step: 0, total: found.length, entities };
  };
  return { read, asked };
}

/** Ninety thousand things: every one placed, all but ten with a mesh, a third lit, a few cars. */
function city() {
  const things: Record<string, Record<string, Record<string, unknown>>> = {};
  for (let i = 0; i < 90_000; i++) {
    things[`e${i}.0`] = {
      Transform: {},
      ...(i >= 10 ? { Mesh: {} } : {}),
      ...(i % 3 === 0 ? { Light: {} } : {}),
      ...(i % 1000 === 7 ? { Car: {} } : {}),
    };
  }
  return things;
}
const NAMES = ["Transform", "Sprite", "Mesh", "Light", "Car", "Fog"];

describe("what the things are made of, asked by the part", () => {
  it("counts every part with an answer of no rows, then lists only what tells things apart", async () => {
    const { read, asked } = world(city());
    const said = await readThingParts(read, NAMES);
    expect(said.total).toBe(90_000);
    // A part no thing has is left out; one every thing has is listed by nobody.
    expect(said.parts.map((part) => [part.name, part.count, part.rest, part.ids.length])).toEqual([
      ["Transform", 90_000, true, 0],
      // Most things have a mesh: the ten without are listed.
      ["Mesh", 89_990, true, 10],
      ["Light", 30_000, false, 30_000],
      ["Car", 90, false, 90],
    ]);
    // One count for all and one a part, then three lists: ten requests for ninety thousand things.
    expect(asked).toHaveLength(1 + NAMES.length + 3);
    expect(asked.filter((params) => params.limit === 0)).toHaveLength(1 + NAMES.length);
    // No list is asked longer than it is, but for the things made since it was counted.
    const lists = asked.filter((params) => params.limit !== 0);
    expect(lists.map((params) => [params.with ?? null, params.without ?? null, params.limit])).toEqual([
      [null, ["Mesh"], 10 + 256],
      [["Light"], null, 30_000 + 256],
      [["Car"], null, 90 + 256],
    ]);
    const rows = lists.reduce((sum, params) => sum + Math.min(params.limit as number, 90_000), 0);
    expect(rows).toBeLessThan(90_000 / 2);
  });

  it("gives each thing its parts in the engine's order, things of one kind sharing one list", async () => {
    const { read } = world(city());
    const said = await readThingParts(read, NAMES);
    const things = Array.from({ length: 90_000 }, (_, i) => `e${i}.0`);
    const by = partsByThing(things, said);
    expect(by["e0.0"]).toEqual(["Transform", "Light"]);
    expect(by["e1.0"]).toEqual(["Transform"]);
    expect(by["e10.0"]).toEqual(["Transform", "Mesh"]);
    expect(by["e12.0"]).toEqual(["Transform", "Mesh", "Light"]);
    expect(by["e7.0"]).toEqual(["Transform", "Car"]);
    expect(by["e1007.0"]).toEqual(["Transform", "Mesh", "Car"]);
    expect(by["e13.0"]).toBe(by["e10.0"]);
    expect(new Set(Object.values(by)).size).toBe(7);
    // A thing the lists do not know (made since) has the parts every thing has.
    expect(partsByThing(["e999999.0"], said)["e999999.0"]).toEqual(["Transform", "Mesh"]);
  });

  it("holds more parts than a word has bits", async () => {
    const names = Array.from({ length: 70 }, (_, i) => `P${i}`);
    const { read } = world({
      a: Object.fromEntries(names.filter((_, i) => i % 2 === 0).map((name) => [name, {}])),
      b: { P69: {} },
      c: {},
    });
    const by = partsByThing(["a", "b", "c"], await readThingParts(read, names));
    expect(by.a).toEqual(names.filter((_, i) => i % 2 === 0));
    expect(by.b).toEqual(["P69"]);
    expect(by.c).toEqual([]);
  });

  it("counts the things in one small answer", async () => {
    const { read, asked } = world(city());
    expect(await thingCount(read)).toBe(90_000);
    expect(asked).toEqual([{ limit: 0 }]);
  });

  it("reads every sprite's picture in one answer, a cut of a sheet by where it is cut", async () => {
    const { read, asked } = world({
      a: { Sprite: { image: "art/props.png", src_x: 16, src_y: 0, src_w: 16, src_h: 16 } },
      b: { Sprite: { image: "art/hero.png", src_x: 0, src_y: 0, src_w: 0, src_h: 0 } },
      c: { Sprite: { image: "" } },
      d: { Transform: {} },
    });
    expect(await readPictures(read, 3)).toEqual({ a: "art/props.png#16,0,16,16", b: "art/hero.png" });
    expect(asked).toHaveLength(1);
    // A game with no sprite is not asked.
    expect(await readPictures(read, 0)).toEqual({});
    expect(asked).toHaveLength(1);
  });
});
