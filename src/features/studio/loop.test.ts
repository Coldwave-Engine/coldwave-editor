import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as boolean[]);
vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: { engineSetLoop: async (on: boolean) => void sent.push(on) },
}));

vi.mock("./breakpoints", () => ({ breakingNow: () => false }));

import { useKept } from "./kept";
import { engageLoop, forgetKeysLine, keysSent, loopSaw, resetLoop, toggleLoop, useLoop } from "./loop";

beforeEach(() => {
  useKept.setState({ step: null, to: null, keyframes: null });
  resetLoop();
  sent.length = 0;
});

describe("Loop", () => {
  it("is on as a game opens, and tells the engine only once a run is kept past the moment on screen", async () => {
    expect(useLoop.getState()).toMatchObject({ on: true, engaged: false });
    // Played from step 0: nothing is kept past the picture, so nothing is told.
    loopSaw({ step: 0, keptTo: null });
    loopSaw({ step: 120, keptTo: null });
    expect(sent).toEqual([]);
    // Gone back to 30 of a run played to 540: the engine is told, once.
    useKept.setState({ step: 30, to: 540, keyframes: [] });
    loopSaw({ step: 30, keptTo: 540 });
    loopSaw({ step: 31, keptTo: 540 });
    await Promise.resolve();
    expect(sent).toEqual([true]);
    expect(useLoop.getState().engaged).toBe(true);
  });

  it("turned off, tells the engine at once; on again, only when it can be true; never while a breakpoint is set", async () => {
    await toggleLoop(false);
    expect(useLoop.getState()).toMatchObject({ on: false, engaged: false });
    expect(sent).toEqual([false]);
    await toggleLoop(true);
    expect(useLoop.getState().on).toBe(false);
    expect(sent).toEqual([false]);
    await toggleLoop(false);
    expect(useLoop.getState().on).toBe(true);
    // No run kept past the picture: the setting is on, the engine is not told.
    expect(sent).toEqual([false]);
    useKept.setState({ step: 0, to: 540, keyframes: [] });
    await toggleLoop(false);
    await toggleLoop(false);
    expect(sent).toEqual([false, false, true]);
  });

  it("a key pressed in a lap makes a new run from that step and ends the engine's loop, not the setting", async () => {
    keysSent(300);
    expect(useLoop.getState().keysFrom).toBeNull();
    useKept.setState({ step: 4000, to: 5000, keyframes: [] });
    await engageLoop(false);
    keysSent(4212);
    expect(useLoop.getState()).toEqual({ on: true, engaged: false, keysFrom: 4212 });
    // Gone back to a moment of the new run, the run is still new from 4,212; before it, it is not.
    forgetKeysLine(4300);
    expect(useLoop.getState().keysFrom).toBe(4212);
    forgetKeysLine(4100);
    expect(useLoop.getState().keysFrom).toBeNull();
  });

  it("a key while the game plays along a run kept past it, Loop or not, makes a new run from there", () => {
    useKept.setState({ step: 300, to: 540, keyframes: [] });
    keysSent(310);
    expect(useLoop.getState()).toMatchObject({ engaged: false, keysFrom: 310 });
    forgetKeysLine();
    // Past the run kept's end the game is live: a key there is only a key.
    keysSent(600);
    expect(useLoop.getState().keysFrom).toBeNull();
  });

  it("the engine's loop ends when a picture shows no run kept past it (a change by hand, a breakpoint set)", async () => {
    useKept.setState({ step: 0, to: 540, keyframes: [] });
    await engageLoop(false);
    loopSaw({ step: 120, keptTo: 540 });
    expect(useLoop.getState().engaged).toBe(true);
    loopSaw({ step: 121, keptTo: null });
    expect(useLoop.getState()).toMatchObject({ on: true, engaged: false });
  });
});
