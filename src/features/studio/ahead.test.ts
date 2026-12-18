import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { dropAhead, installAhead, keepAhead, useAhead } from "./ahead";
import { useGameEvents } from "./gameEvents";
import { useKept, useNewRun } from "./kept";
import { useLoop } from "./loop";
import { useStepCost } from "./stepCost";

const event = (step: number) => ({ n: step, step, name: "serve", entity: null, other: null, value: null });
let off: () => void;

beforeEach(() => {
  useGameEvents.setState({ events: [30, 150, 200].map(event) });
  useStepCost.setState({ steps: [100, 150, 220, 260].map((step) => ({ step, ms: 0.4 })) });
  useKept.setState({ step: 96, to: 241, keyframes: [] });
  useNewRun.setState({ run: null });
  useLoop.setState({ on: false, keysFrom: null });
  off = installAhead();
});
afterEach(() => {
  off();
  dropAhead();
});

const steps = () => {
  const ahead = useAhead.getState().ahead;
  return ahead && { events: ahead.events.map((e) => e.step), costs: ahead.costs.map((c) => c.step) };
};

describe("the lanes past a moment gone back to", () => {
  it("keep what the engine answered past it, to the run kept's end, while it is the same run", () => {
    keepAhead(96, 241, false);
    expect(steps()).toEqual({ events: [150, 200], costs: [100, 150, 220] });
    // Gone back further, once the lanes hold only up to 96: what was kept past it stays.
    useGameEvents.setState({ events: [event(30)] });
    useStepCost.setState({ steps: [{ step: 60, ms: 0.4 }] });
    keepAhead(40, 241, false);
    expect(steps()).toEqual({ events: [150, 200], costs: [60, 100, 150, 220] });
  });

  it("keep nothing of a run a script was loaded again in, or past no run kept", () => {
    keepAhead(96, 241, true);
    expect(steps()).toBeNull();
    keepAhead(96, null, false);
    expect(steps()).toBeNull();
  });

  it("let it go the moment a key makes a new run", () => {
    keepAhead(96, 241, false);
    useLoop.setState({ keysFrom: 120 });
    expect(steps()).toBeNull();
  });

  it("let it go the moment a script saved makes a new run", () => {
    keepAhead(96, 241, false);
    useNewRun.setState({ run: { from: 96, script: "demo.luau", furthest: 96, tested: false, passedBefore: true } });
    expect(steps()).toBeNull();
  });

  it("let it go the moment no run is kept (a new seed, another game)", () => {
    keepAhead(96, 241, false);
    useKept.setState({ step: 0, to: null, keyframes: [] });
    expect(steps()).toBeNull();
  });
});
