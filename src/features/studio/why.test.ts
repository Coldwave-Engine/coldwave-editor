import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  calls: [] as string[],
  since: null as number | null,
  on: false,
  hits: 1,
  fail: false,
  hold: null as Promise<void> | null,
  /** The engine saw the person write the value (blame was on before their first write). */
  seen: false,
}));

const writer = (kind: string, first: number | null) => ({
  kind,
  file: kind === "script" ? "main.luau" : null,
  line: kind === "script" ? 84 : null,
  function: null,
  callers: [],
  system: null,
  first,
  last: first,
  writes: first === null ? null : 1,
  old: null,
  new: null,
});

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineBlame: async (on: boolean) => {
      world.calls.push(`blame ${on}`);
      if (!world.on) world.since = 90;
      world.on = on;
      return { step: 90, on, since: world.since, whole: world.since === 0 };
    },
    engineBlameValue: async (entity: string, component: string, field: string) => {
      world.calls.push(`value ${entity} ${component}.${field}`);
      if (world.fail) throw { kind: "invalidInput", message: "E0414: Transform has no field z" };
      return {
        step: 90,
        value: { kind: "number", value: 312.5 },
        since: world.since,
        writer: world.seen
          ? writer("client", 62)
          : writer(world.since === 0 ? "script" : "unknown", world.since === 0 ? 46 : null),
        history: [],
      };
    },
    engineBlameEntity: async (entity: string) => {
      world.calls.push(`entity ${entity}`);
      return { step: 90, name: "crate", since: world.since, made: writer("scene", 0) };
    },
    engineBlamePixel: async (x: number, y: number) => {
      world.calls.push(`pixel ${x},${y}`);
      const hit = (entity: string) => ({
        entity,
        name: entity,
        kind: "Sprite",
        layer: 3,
        alpha: 255,
        made: writer("scene", 0),
        placed: [
          { component: "Transform", field: "x", value: null, writer: writer("scene", 0) },
          { component: "Transform", field: "y", value: null, writer: writer("script", 46) },
        ],
      });
      return { step: 90, since: world.since, hits: ["e9.0", "e1.0"].slice(0, world.hits).map(hit) };
    },
  },
}));

vi.mock("./scrub", async (original) => ({
  ...(await original<typeof import("./scrub")>()),
  replayHere: async () => {
    world.calls.push("replay");
    if (world.hold) await world.hold;
    // Played again with writes kept: everything since the start is known.
    world.since = 0;
  },
}));

vi.mock("./store", async (original) => {
  const real = await original<typeof import("./store")>();
  return {
    ...real,
    selectEntity: (id: string | null) => real.useStudio.setState({ selection: id }),
  };
});

import { useStudio } from "./store";
import { resetTweaks, useTweaks } from "./tweaks";
import { closeWhy, resetWhy, useWhy, whyPixel, whyReplay, whyThing, whyValue } from "./why";

beforeEach(() => {
  Object.assign(world, { calls: [], since: null, on: false, hits: 1, fail: false, hold: null, seen: false });
  resetWhy();
  resetTweaks();
  useStudio.setState({
    phase: "ready",
    playing: false,
    step: 90,
    selection: "e7.0",
    picture: { width: 960, height: 540 },
  } as never);
});

describe("Why?", () => {
  it("plays the game again the first time, so the answer covers the whole game, and not after that", async () => {
    await whyValue("Transform", "x");
    expect(world.calls).toEqual([
      "blame true",
      "value e7.0 Transform.x",
      "entity e7.0",
      "replay",
      "blame true",
      "value e7.0 Transform.x",
      "entity e7.0",
    ]);
    const s = useWhy.getState();
    expect(s).toMatchObject({
      busy: null,
      whole: true,
      since: null,
      step: 90,
      field: { component: "Transform", field: "x" },
    });
    expect(s.value?.writer).toMatchObject({ kind: "script", file: "main.luau", line: 84, first: 46 });
    expect(s.made?.kind).toBe("scene");
    world.calls = [];
    await whyThing();
    expect(world.calls).toEqual(["blame true", "entity e7.0"]);
    expect(useWhy.getState()).toMatchObject({ value: null, field: null, whole: true });
  });

  // Break 44: the person's write, seen since before it, stays theirs; a replay would read the
  // value back from the scene file it was written to and say "the same since step 0".
  it("does not play the game again when the engine saw who wrote the value", async () => {
    world.seen = true;
    await whyValue("Transform", "x");
    expect(world.calls).toEqual(["blame true", "value e7.0 Transform.x", "entity e7.0"]);
    expect(useWhy.getState().value?.writer).toMatchObject({ kind: "client", first: 62 });
    expect(useWhy.getState()).toMatchObject({ whole: false, since: 90 });
  });

  it("says it is replaying only when the replay has taken 300 ms, and not after it", async () => {
    vi.useFakeTimers();
    try {
      let done = () => {};
      world.hold = new Promise<void>((resolve) => (done = resolve));
      const asking = whyValue("Transform", "x");
      await vi.advanceTimersByTimeAsync(299);
      expect(useWhy.getState()).toMatchObject({ busy: "replaying", slow: false });
      await vi.advanceTimersByTimeAsync(1);
      expect(useWhy.getState().slow).toBe(true);
      done();
      await asking;
      expect(useWhy.getState()).toMatchObject({ busy: null, slow: false, whole: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("never undoes a value set by hand that is in no file: it answers from now on, and replays only when told to", async () => {
    useTweaks.setState({
      unwritten: [
        {
          name: null,
          label: "e9.0",
          component: "Bullet",
          field: "speed",
          value: { kind: "number", value: 9 },
          entity: "e9.0",
          before: null,
        },
      ],
    });
    await whyValue("Transform", "x");
    expect(world.calls).not.toContain("replay");
    expect(useWhy.getState()).toMatchObject({ busy: null, whole: false, since: 90, held: true });
    // Told to: the game is played again, and what was held in the game alone is gone with it.
    await whyReplay();
    expect(world.calls).toContain("replay");
    expect(useWhy.getState()).toMatchObject({ whole: true, since: null, held: false });
    expect(useTweaks.getState().unwritten).toEqual([]);
  });

  it("does not replay a playing game: it says since when it knows", async () => {
    useStudio.setState({ playing: true });
    await whyValue("Transform", "x");
    expect(world.calls).not.toContain("replay");
    expect(useWhy.getState()).toMatchObject({ whole: false, since: 90 });
    expect(useWhy.getState().value?.writer.kind).toBe("unknown");
  });

  it("asks a pixel from the top of the frame, picks what is in front and explains the value of its place written last", async () => {
    world.hits = 2;
    await whyPixel(200.4, 118);
    expect(world.calls).toContain("pixel 200,422");
    expect(useStudio.getState().selection).toBe("e9.0");
    const s = useWhy.getState();
    expect(s.ask).toMatchObject({ kind: "pixel", entity: "e9.0" });
    expect(s).toMatchObject({ behind: 1, field: { component: "Transform", field: "y" } });
    expect(world.calls).toContain("value e9.0 Transform.y");
  });

  it("says so when nothing is drawn there, or when the engine refuses, and closes clean", async () => {
    world.hits = 0;
    await whyPixel(5, 5);
    expect(useWhy.getState()).toMatchObject({ ask: null, problem: "Nothing is drawn there" });
    world.fail = true;
    await whyValue("Transform", "z");
    expect(useWhy.getState().problem).toContain("no field z");
    expect(useWhy.getState().busy).toBeNull();
    closeWhy();
    expect(useWhy.getState()).toMatchObject({ ask: null, problem: null });
  });
});
