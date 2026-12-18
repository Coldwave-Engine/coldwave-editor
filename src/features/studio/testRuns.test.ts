import { beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({ reads: [] as Record<string, unknown>[], refuse: null as string | null }));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/ipc", () => ({
  commands: {
    engineRead: (method: string, params: string) => {
      const asked = JSON.parse(params) as Record<string, unknown>;
      engine.reads.push({ method, ...asked });
      if (engine.refuse) return Promise.reject(new Error(engine.refuse));
      if (method === "events.since")
        return Promise.resolve(
          JSON.stringify({
            against: "accepted",
            events: [{ n: 1, step: 200, name: "coin", entity: "hero", other: null, value: null }],
          }),
        );
      const shift = asked.against === "accepted" ? -20 : 0;
      return Promise.resolve(
        JSON.stringify({ buckets: [{ from: 0, to: 9, min: 100 + shift, max: 110 + shift, last: 110 + shift }] }),
      );
    },
  },
  call: <T>(result: Promise<T>) => result,
}));

import { useGameTest } from "./gameTest";
import { differing, readRuns, setRunsShape, useTestRuns } from "./testRuns";

const failing = {
  passed: false,
  runs: 1,
  failed: 1,
  run: "game.toml",
  own: true,
  line: "ball.Transform.x is 316.7 and was 317.4 (3 more values differ there)",
  said: "at step 362 ball.Transform.x is 316.7 and was 317.4 (3 more values differ there); last written by script ball.luau:15 in step.",
  step: 362,
  problem: null,
  each: [],
};

beforeEach(() => {
  engine.reads = [];
  engine.refuse = null;
  useGameTest.setState({ running: false, result: null, failure: null });
  setRunsShape(0, 0);
});

describe("both runs of a failing test", () => {
  it("reads the value that differs over the rail, as the game is now and as it was accepted", async () => {
    useGameTest.setState({ result: failing });
    setRunsShape(40, 600);
    await readRuns();
    expect(useTestRuns.getState().differs).toMatchObject({
      thing: "ball",
      component: "Transform",
      field: "x",
      step: 362,
      more: 3,
    });
    const series = engine.reads.filter((r) => r.method === "world.series");
    expect(series.find((r) => !("against" in r))).toEqual({
      method: "world.series",
      entity: "ball",
      component: "Transform",
      field: "x",
      from: 0,
      to: 600,
      buckets: 40,
    });
    expect(series.some((r) => r.against === "accepted")).toBe(true);
    // And the accepted game's events over the same stretch, for the Recorded row.
    expect(engine.reads.filter((r) => r.method === "events.since").at(-1)).toEqual({
      method: "events.since",
      against: "accepted",
      to: 600,
    });
    expect(useTestRuns.getState().events.map((e) => e.step)).toEqual([200]);
    expect(useTestRuns.getState().now[0]!.last).toBe(110);
    expect(useTestRuns.getState().accepted[0]!.last).toBe(90);
  });

  it("says how far the run differs only when the engine said what it was told against", () => {
    useGameTest.setState({ result: { ...failing, against: "accepted", until: 400 } });
    expect(differing()?.until).toBe(400);
    useGameTest.setState({ result: { ...failing, against: "accepted", until: null } });
    expect(differing()?.until).toBeNull();
    // An engine that wrote no JSON: no end is claimed.
    useGameTest.setState({ result: failing });
    expect(differing()?.until).toBeUndefined();
  });

  it("shows nothing for a passing run, another recording's, or an engine that keeps no accepted game", async () => {
    useGameTest.setState({ result: { ...failing, own: false } });
    await readRuns();
    expect(useTestRuns.getState().differs).toBeNull();
    useGameTest.setState({ result: failing });
    setRunsShape(40, 600);
    engine.refuse = 'E0413: world.series has no parameter "against"';
    await readRuns();
    expect(useTestRuns.getState().problem).toBe("older");
  });
});
