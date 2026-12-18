import { beforeEach, describe, expect, it, vi } from "vitest";

/** An engine with a world given as each thing's parts and values, and every command it was asked. */
const engine = vi.hoisted(() => {
  const state = {
    things: [] as { id: string; name: string | null }[],
    world: {} as Record<string, Record<string, Record<string, number>>>,
    calls: [] as [string, ...unknown[]][],
    /** How long the whole list takes to answer, in milliseconds of the clock below. */
    listMs: 0,
    now: 0,
    /** The world's revision, from an engine that says it (`world.revision`); null: one before it. */
    revision: null as string | null,
    /** How far the pipelines are, each `game.warm` the next answer; empty: an engine before it. */
    warm: [] as { ready: number; of: number }[],
    /** How many pages the list comes in: the first, then the rest back to back, as a fast engine's do. */
    pages: 1,
  };
  const ok = <T>(data: T) => Promise.resolve({ status: "ok" as const, data });
  const commands = {
    engineEntities: () => {
      state.calls.push(["entities"]);
      state.now += state.listMs;
      return ok(state.things.map((thing) => ({ ...thing })));
    },
    // The list in one page, as the host sends it (listPages.ts): what engineEntities answers.
    engineEntitiesPaged: async (channel: { onmessage?: (page: unknown) => void }) => {
      const r = (await commands.engineEntities()) as { status: string; data?: unknown[] };
      if (r.status !== "ok") return r;
      const size = Math.ceil(r.data!.length / state.pages) || 1;
      // The first page alone, the rest together: as they come once the first has been drawn.
      channel.onmessage?.(r.data!.slice(0, size));
      await new Promise((done) => setTimeout(done, 0));
      for (let at = size; at < r.data!.length; at += size) channel.onmessage?.(r.data!.slice(at, at + size));
      return { status: "ok" as const, data: r.data!.length };
    },
    engineEntity: (entity: string) => {
      state.calls.push(["entity", entity]);
      return ok(
        Object.entries(state.world[entity] ?? {}).map(([component, fields]) => ({
          component,
          fields: Object.entries(fields).map(([name, value]) => ({ name, value: { kind: "number" as const, value } })),
        })),
      );
    },
    // `world.query` as r384 answers it; any other read is one this engine does not have.
    engineRead: (method: string, params: string) => {
      state.calls.push(["read", method, params]);
      if (method === "world.revision" && state.revision !== null)
        return ok(JSON.stringify({ step: 0, revision: state.revision, count: state.things.length }));
      if (method === "game.warm" && state.warm.length > 0) return ok(JSON.stringify(state.warm.shift()));
      if (method !== "world.query")
        return Promise.resolve({
          status: "error" as const,
          error: { kind: "unavailable", message: `E0412: ${method}` },
        });
      const asked = JSON.parse(params) as { with?: string[]; without?: string[]; limit?: number };
      const has = (id: string, part: string) => state.world[id]?.[part] !== undefined;
      const found = state.things.filter(
        ({ id }) =>
          (asked.with ?? []).every((part) => has(id, part)) && !(asked.without ?? []).some((part) => has(id, part)),
      );
      const entities = found.slice(0, asked.limit ?? 100).map(({ id }) => ({ id, name: null, components: {} }));
      return ok(JSON.stringify({ step: 0, total: found.length, entities }));
    },
    engineInfo: () =>
      ok({ project: "/games/first/game.toml", step: 0, checksum: "c", scripts: [], actions: [], players: 1 }),
  };
  return { state, commands };
});

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/ipc", () => ({
  commands: engine.commands,
  isTauri: () => true,
  call: async (result: Promise<{ status: string; data?: unknown; error?: unknown }>) => {
    const r = await result;
    if (r.status === "ok") return r.data;
    throw r.error;
  },
}));

import { game, refreshGame, resetStudio, useStudio } from "./store";
import { listSoon, listing, loadHints, refreshEntities, seePlaces } from "./thingsRead";
import { useWarm } from "./warm";

const called = (name: string) => engine.state.calls.filter((c) => c[0] === name);
const queries = () =>
  called("read")
    .filter((c) => c[1] === "world.query")
    .map((c) => JSON.parse(c[2] as string) as { limit: number });
const PARTS = ["Transform", "Mesh", "Light", "Car", "Solid"].map((name) => ({
  name,
  fields: [],
  declared: null,
  about: null,
}));

/** The game as the session has it once its list was read. */
function opened(playing = false) {
  useStudio.setState({
    phase: "ready",
    playing,
    entities: engine.state.things.map((t) => ({ ...t })),
    components: PARTS,
  });
}

beforeEach(() => {
  resetStudio();
  Object.assign(engine.state, {
    things: [],
    world: {},
    calls: [],
    listMs: 0,
    now: 0,
    revision: null,
    warm: [],
    pages: 1,
  });
  vi.spyOn(performance, "now").mockImplementation(() => engine.state.now);
});

describe("what the game's things are made of", () => {
  it("is asked for a nameless thing by its parts, and not at all for a named one", async () => {
    engine.state.things = [
      { id: "e1.0", name: "ground" },
      { id: "e3.0", name: null },
    ];
    engine.state.world = { "e1.0": { Transform: { x: 480, y: 40 } }, "e3.0": { Transform: { x: 0, y: 0 }, Solid: {} } };
    opened();
    await loadHints(game.generation(), useStudio.getState().entities, true);
    expect(useStudio.getState().hints).toEqual({ "e3.0": ["Transform", "Solid"] });
    // Asked by the part, never by the thing: no thing's values were read for it.
    expect(called("entity")).toEqual([]);
  });

  it("of a game just opened is shown at its first page and then whole, not page by page, when the pages come at once", async () => {
    engine.state.things = Array.from({ length: 50 }, (_, i) => ({
      id: `e${i}.0`,
      name: `t${i}`,
      parts: ["Transform"],
    }));
    engine.state.pages = 5;
    useStudio.setState({ phase: "ready", playing: false, entities: [], components: PARTS });
    const shown: number[] = [];
    const off = useStudio.subscribe((s, before) => {
      if (s.entities !== before.entities) shown.push(s.entities.length);
    });
    await refreshEntities();
    await vi.waitFor(() => expect(shown.at(-1)).toBe(50));
    off();
    expect(shown).toEqual([10, 50]);
  });

  it("comes with the list from an engine that lists each thing's parts: nothing is asked by the part", async () => {
    engine.state.things = [
      { id: "e1.0", name: "ground" },
      { id: "e3.0", name: null },
      { id: "e4.0", name: null },
    ];
    opened();
    const listed = [
      { id: "e1.0", name: "ground", parts: ["Transform"] },
      { id: "e3.0", name: null, parts: ["Transform", "Solid"] },
      { id: "e4.0", name: null, parts: ["Transform", "Solid"] },
    ];
    await loadHints(game.generation(), listed, true);
    const { hints } = useStudio.getState();
    expect(hints).toEqual({ "e3.0": ["Transform", "Solid"], "e4.0": ["Transform", "Solid"] });
    expect(hints["e3.0"]).toBe(hints["e4.0"]);
    // No sprite among them: no picture asked either.
    expect(queries()).toEqual([]);
    expect(called("entity")).toEqual([]);
  });

  it("opens a world of 90,000 nameless things in a few requests, and asks where only the rows in view stand", async () => {
    // Buildings, and among them the second of every nine a car and the third of every thirty a lamp.
    const kinds: Record<string, Record<string, number>>[] = [
      { Transform: { x: 1, y: 2 }, Mesh: {} },
      { Transform: { x: 3, y: 4 }, Mesh: {}, Car: {} },
      { Transform: { x: 5, y: 6 }, Light: {} },
    ];
    engine.state.things = Array.from({ length: 90_000 }, (_, i) => ({ id: `e${i + 10}.0`, name: null }));
    engine.state.things.forEach((thing, i) => {
      engine.state.world[thing.id] = kinds[i % 9 === 1 ? 1 : i % 30 === 2 ? 2 : 0]!;
    });
    opened();
    await loadHints(game.generation(), useStudio.getState().entities, true);
    const s = useStudio.getState();
    // Every nameless thing is known by its parts, and things of one kind share one list of them.
    expect(Object.keys(s.hints)).toHaveLength(90_000);
    expect(s.hints["e10.0"]).toEqual(["Transform", "Mesh"]);
    expect(s.hints["e11.0"]).toEqual(["Transform", "Mesh", "Car"]);
    expect(s.hints["e12.0"]).toEqual(["Transform", "Light"]);
    expect(s.hints["e13.0"]).toBe(s.hints["e10.0"]);
    // One count for all and one a part, then a list for each part only some things have: no
    // request for a thing, and none for the whole list.
    expect(queries().filter((q) => q.limit === 0)).toHaveLength(1 + PARTS.length);
    expect(queries().filter((q) => q.limit > 0).length).toBeLessThanOrEqual(3);
    expect(called("entity")).toEqual([]);
    expect(called("entities")).toEqual([]);
    expect(engine.state.calls.length).toBeLessThan(12);
    // Where a thing stands is asked for the rows in view, once each.
    expect(s.places).toEqual({});
    await seePlaces(["e10.0", "e11.0"]);
    expect(called("entity")).toEqual([
      ["entity", "e10.0"],
      ["entity", "e11.0"],
    ]);
    expect(useStudio.getState().places).toEqual({ "e10.0": "1, 2", "e11.0": "3, 4" });
    await seePlaces(["e10.0", "e11.0"]);
    expect(called("entity")).toHaveLength(2);
  });
});

describe("the list of things while the game plays", () => {
  const spark = (i: number) => ({ id: `e${i}.0`, name: null });

  it("is read every time it is asked while it costs nothing, as a small game's does", async () => {
    engine.state.things = [spark(1), spark(2)];
    opened(true);
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    for (let i = 0; i < 3; i++) await refreshEntities();
    // How many there are is asked first, each time.
    expect(queries().filter((q) => q.limit === 0).length).toBeGreaterThanOrEqual(3);
    expect(called("entities")).toHaveLength(3);
  });

  it("of a large world is read when its share of the engine's time has come: a twentieth when the count changed, a hundredth when not", async () => {
    engine.state.things = Array.from({ length: 1000 }, (_, i) => spark(i));
    engine.state.listMs = 400;
    opened(true);
    // The first read says what the list costs: 400 ms.
    await refreshEntities();
    expect(called("entities")).toHaveLength(1);
    // Twice a second after it, with the count as it was: asked how many, the list left alone.
    for (let i = 0; i < 10; i++) {
      engine.state.now += 500;
      // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
      await refreshEntities();
    }
    expect(called("entities")).toHaveLength(1);
    expect(queries().filter((q) => q.limit === 0).length).toBeGreaterThanOrEqual(11);
    // A thing is made: the count changed, and eight seconds (twenty times 400 ms) have passed.
    engine.state.things.push(spark(5000));
    engine.state.now += 3500;
    await refreshEntities();
    expect(called("entities")).toHaveLength(2);
    expect(useStudio.getState().entities).toHaveLength(1001);
    // Another, at once: its share has not come, and the list waits.
    engine.state.things.push(spark(5001));
    engine.state.now += 500;
    await refreshEntities();
    expect(called("entities")).toHaveLength(2);
    engine.state.now += 8000;
    await refreshEntities();
    expect(called("entities")).toHaveLength(3);
    // With the count as it is, the list is read again after forty seconds: things made and
    // removed in equal number are seen then.
    engine.state.now += 30_000;
    await refreshEntities();
    expect(called("entities")).toHaveLength(3);
    engine.state.now += 10_000;
    await refreshEntities();
    expect(called("entities")).toHaveLength(4);
  });

  it("of an engine that says the world's revision is not read at all while it holds, and read when it moved", async () => {
    engine.state.things = Array.from({ length: 1000 }, (_, i) => spark(i));
    engine.state.listMs = 400;
    engine.state.revision = "00000000000000a1";
    opened(true);
    await refreshEntities();
    expect(called("entities")).toHaveLength(1);
    // A minute of play with nothing made or named: the revision each time, never the list nor a count.
    for (let i = 0; i < 120; i++) {
      engine.state.now += 500;
      // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
      await refreshEntities();
    }
    expect(called("entities")).toHaveLength(1);
    expect(queries()).toEqual([]);
    expect(called("read").filter((c) => c[1] === "world.revision").length).toBeGreaterThanOrEqual(121);
    // A thing is made: the revision moves, and the list is read when its share has come.
    engine.state.things.push(spark(5000));
    engine.state.revision = "00000000000000a2";
    engine.state.now += 500;
    await refreshEntities();
    expect(called("entities")).toHaveLength(2);
    expect(useStudio.getState().entities).toHaveLength(1001);
    engine.state.now += 500;
    await refreshEntities();
    expect(called("entities")).toHaveLength(2);
  });

  it("is not asked for while one is on its way: megabytes are not read twice at once", async () => {
    engine.state.things = [spark(1)];
    opened(true);
    const read = listSoon();
    expect(listing()).toBe(true);
    await refreshEntities();
    expect(engine.state.calls).toEqual([]);
    read();
    read();
    expect(listing()).toBe(false);
    await refreshEntities();
    expect(called("entities")).toHaveLength(1);
  });

  it("of a paused game is always read", async () => {
    engine.state.things = [spark(1)];
    engine.state.listMs = 400;
    opened(false);
    await refreshEntities(true);
    await refreshEntities(true);
    expect(called("entities")).toHaveLength(2);
  });
});

describe("a game just started", () => {
  it("says its first picture is being made until it comes, and its things read until they are listed", async () => {
    engine.state.things = [{ id: "e1.0", name: "ground" }];
    engine.state.world = { "e1.0": { Transform: { x: 1, y: 2 } } };
    let made: ((frame: unknown) => void) | null = null;
    const commands = engine.commands as Record<string, unknown>;
    commands.engineCapture = () =>
      new Promise((done) => {
        made = (frame) => done({ status: "ok", data: frame });
      });
    commands.engineComponents = () => Promise.resolve({ status: "ok", data: PARTS });
    commands.engineReloads = () => Promise.resolve({ status: "ok", data: [] });
    commands.engineProfile = () => Promise.resolve({ status: "error", error: { kind: "unavailable", message: "" } });
    useStudio.setState({ phase: "ready", reading: true });
    // The engine builds the game's pipelines first, and says how far it is.
    engine.state.warm = [
      { ready: 3, of: 40 },
      { ready: 40, of: 40 },
    ];
    const opening = refreshGame();
    await vi.waitFor(() => expect(useWarm.getState().warm).toEqual({ ready: 3, of: 40 }));
    expect(useStudio.getState().drawing).toBe(true);
    // Asked and not answered: the picture is being made, and the game is not called empty.
    await vi.waitFor(() => expect(made).not.toBeNull());
    const warmed = called("read").filter((c) => c[1] === "game.warm");
    expect(warmed).toHaveLength(2);
    expect(useWarm.getState().warm).toBeNull();
    expect(useStudio.getState()).toMatchObject({ drawing: true, reading: true, picture: null, entities: [] });
    expect(listing()).toBe(true);
    expect(called("entities")).toEqual([]);
    made!({ png: "", width: 4, height: 2, step: 0, took: null });
    await opening;
    const s = useStudio.getState();
    expect(s).toMatchObject({ drawing: false, reading: false });
    expect(s.entities).toHaveLength(1);
    expect(listing()).toBe(false);
  });
});
