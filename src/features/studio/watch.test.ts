import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  /** The field's value after each step of the recorded run; a string answer is a refusal. */
  value: (step: number): unknown => step,
  refuse: null as string | null,
  asked: [] as Record<string, unknown>[],
  /** The value the game holds now. */
  now: 300 as unknown,
}));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/ipc", () => ({
  commands: {
    engineRead: (method: string, params: string) => {
      const asked = JSON.parse(params) as Record<string, number | string>;
      if (method === "world.get") {
        return Promise.resolve(JSON.stringify({ components: { Transform: { x: engine.now } } }));
      }
      if (method !== "world.series") return Promise.resolve("{}");
      engine.asked.push(asked);
      if (engine.refuse) return Promise.reject(new Error(engine.refuse));
      const from = Number(asked.from ?? 0);
      const to = Number(asked.to);
      if (asked.buckets === undefined) {
        const values = Array.from({ length: to - from + 1 }, (_, i) => ({
          step: from + i,
          value: engine.value(from + i),
        }));
        return Promise.resolve(JSON.stringify({ values, buckets: null }));
      }
      const count = Math.min(Number(asked.buckets), to - from + 1);
      const buckets = Array.from({ length: count }, (_, k) => {
        const first = from + Math.floor((k * (to - from + 1)) / count);
        const last = from + Math.floor(((k + 1) * (to - from + 1)) / count) - 1;
        const numbers = [];
        for (let s = first; s <= last; s++)
          if (typeof engine.value(s) === "number") numbers.push(engine.value(s) as number);
        return {
          from: first,
          to: last,
          min: numbers.length ? Math.min(...numbers) : null,
          max: numbers.length ? Math.max(...numbers) : null,
          last: engine.value(last),
        };
      });
      return Promise.resolve(JSON.stringify({ values: null, buckets }));
    },
  },
  isTauri: () => true,
  call: <T>(result: Promise<T>) => result,
}));

import { useKept } from "./kept";
import { resetStudio, useStudio } from "./store";
import {
  installWatch,
  pointNear,
  refreshWatch,
  setWatchShape,
  stopWatching,
  useWatch,
  valueAt,
  watchColumns,
  watchValue,
} from "./watch";

const HERO = { entity: "hero", name: "hero", component: "Transform", field: "x" };
let off: () => void;

beforeEach(() => {
  resetStudio();
  Object.assign(engine, { value: (step: number) => step, refuse: null, asked: [], now: 300 });
  useStudio.setState({
    phase: "ready",
    project: "/games/hero/game.toml",
    step: 300,
    entities: [{ id: "e1.0", name: "hero" }] as never,
  });
  // Gone back to step 300 of a run kept to 600.
  useKept.setState({ step: 300, to: 600 });
  off = installWatch();
  setWatchShape(100, 600);
});

afterEach(() => {
  off();
  setWatchShape(0, 600);
});

describe("the watched value's row", () => {
  it("reads the recorded run up to where the game stands, then on to the rail's end, one stretch a column", async () => {
    await watchValue(HERO);
    // 100 columns over a rail of 600 steps: the 301 values from step 0 fill 50 of them.
    expect(engine.asked.at(-2)).toEqual({
      entity: "hero",
      component: "Transform",
      field: "x",
      from: 0,
      to: 300,
      buckets: 50,
    });
    // And the run kept ahead of the game, the other 300 steps in the other 50 (time frame 2's whole run).
    expect(engine.asked.at(-1)).toMatchObject({ from: 301, to: 600, buckets: 50 });
    expect(useWatch.getState().ahead.at(-1)).toMatchObject({ to: 600, last: 600 });
    const { stretches, engine: answers } = useWatch.getState();
    expect(answers).toBe("answers");
    expect(stretches.at(-1)).toMatchObject({ to: 300, last: 300 });
    expect(valueAt(stretches, 300)).toBe(300);
  });

  it("reads what the game holds now beside the recorded run, which a game changed by hand has left", async () => {
    engine.now = 213.84;
    await watchValue(HERO);
    await vi.waitFor(() => expect(useWatch.getState().now).toBe(213.84));
    expect(valueAt(useWatch.getState().stretches, 300)).toBe(300);
  });

  it("reads the window of a long run, and nothing past it step by step", async () => {
    useStudio.setState({ step: 9000 });
    setWatchShape(100, 7800, 6000);
    await refreshWatch();
    await watchValue(HERO);
    expect(engine.asked.at(-1)).toMatchObject({ from: 6000, to: 7800, buckets: 100 });
    const asked = engine.asked.length;
    await refreshWatch();
    expect(engine.asked).toHaveLength(asked);
  });

  it("reads only the steps the game took since, and the whole run again when it went back", async () => {
    await watchValue(HERO);
    useStudio.setState({ step: 310 });
    await refreshWatch();
    expect(engine.asked.at(-1)).toMatchObject({ from: 301, to: 310 });
    expect(engine.asked.at(-1)!.buckets).toBeUndefined();
    // Played on from 300, the run kept past it is gone: nothing ahead is read.
    expect(useWatch.getState().ahead).toEqual([]);
    expect(valueAt(useWatch.getState().stretches, 310)).toBe(310);

    useStudio.setState({ step: 120 });
    await refreshWatch();
    expect(engine.asked.at(-1)).toMatchObject({ from: 0, to: 120, buckets: 20 });
  });

  it("reads a watch started while a read of the one before is on its way", async () => {
    await watchValue(HERO);
    setWatchShape(120, 600);
    await watchValue({ ...HERO, field: "y" });
    expect(engine.asked.at(-1)).toMatchObject({ field: "y" });
    expect(useWatch.getState()).toMatchObject({ watched: { field: "y" }, engine: "answers" });
    expect(useWatch.getState().stretches.at(-1)).toMatchObject({ to: 300 });
  });

  it("says an engine that does not read a value over the run is older, and stops when asked", async () => {
    engine.refuse = 'E0412: there is no command or method named "world.series".';
    await watchValue(HERO);
    expect(useWatch.getState()).toMatchObject({ engine: "older", stretches: [] });
    stopWatching();
    expect(useWatch.getState().watched).toBeNull();
  });

  it("forgets what it watched when another game opens", async () => {
    await watchValue(HERO);
    useStudio.setState({ project: "/games/other/game.toml" });
    expect(useWatch.getState().watched).toBeNull();
  });

  it("gives each column its least, its most and its last value, a thing missing in it counting for nothing", () => {
    const stretches = [
      { from: 0, to: 1, min: 1, min_step: 0, max: 4, max_step: 1, last: 4, last_step: 1 },
      { from: 2, to: 3, min: 2, min_step: 3, max: 3, max_step: 2, last: 2, last_step: 3 },
      { from: 4, to: 5, min: null, min_step: null, max: null, max_step: null, last: null, last_step: 5 },
    ];
    // Two stretches a column, each value with the step the engine named for it.
    expect(watchColumns(stretches, 2, (step) => step / 4)).toEqual([
      { min: 1, minStep: 0, max: 4, maxStep: 1, last: 2, lastStep: 3, from: 0, to: 3 },
      { min: null, minStep: null, max: null, maxStep: null, last: null, lastStep: 5, from: 4, to: 5 },
    ]);
    expect(valueAt(stretches, 3)).toBe(2);
    expect(valueAt(stretches, 2)).toBeUndefined();
  });

  it("names the point of a column nearest the pointer: its most, its least or its last, with its step", () => {
    const column = { min: 1, minStep: 0, max: 4, maxStep: 1, last: 2, lastStep: 3, from: 0, to: 3 };
    const y = (v: number) => 100 - v * 10;
    expect(pointNear(column, 58, y)).toEqual({ value: 4, step: 1, which: "highest", from: 0, to: 3 });
    expect(pointNear(column, 92, y)).toEqual({ value: 1, step: 0, which: "lowest", from: 0, to: 3 });
    expect(pointNear(column, 80, y)).toEqual({ value: 2, step: 3, which: "last", from: 0, to: 3 });
    expect(pointNear(null, 80, y)).toBeNull();
  });
});
