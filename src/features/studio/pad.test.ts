import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ keys: [] as [string, boolean][], sticks: [] as [string, number][] }));

vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return {
    useStudio: create(() => ({ keyboard: false })),
    keyChanged: (code: string, down: boolean) => void sent.keys.push([code, down]),
    stickMoved: (name: string, value: number) => void sent.sticks.push([name, value]),
  };
});

import { deadCentre, installPad, padState } from "./pad";
import { useStudio } from "./store";

const pad = (pressed: number[], axes: number[]) => ({
  connected: true,
  mapping: "standard",
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })),
  axes,
});
const frame = () => new Promise((done) => requestAnimationFrame(done));

let off = () => {};
let pads: unknown[] = [];
beforeEach(() => {
  Object.assign(sent, { keys: [], sticks: [] });
  pads = [];
  vi.stubGlobal("navigator", { getGamepads: () => pads });
  useStudio.setState({ keyboard: false });
  off = installPad();
});
afterEach(() => {
  off();
  vi.unstubAllGlobals();
});

describe("a gamepad", () => {
  it("has the engine's dead centre: inside a fifth is rest, past it the travel covers 0 to 1", () => {
    expect(deadCentre(0.1)).toBe(0);
    expect(deadCentre(-0.2)).toBe(-0);
    expect(deadCentre(0.6)).toBeCloseTo(0.5);
    expect(deadCentre(-1)).toBe(-1);
  });

  it("is its buttons by the engine's names and its sticks with up as 1", () => {
    const { down, sticks } = padState(pad([0, 9, 12], [0.6, -1, 0, 0.1]));
    expect([...down].filter(([, on]) => on).map(([name]) => name)).toEqual(["PadA", "PadStart", "PadUp"]);
    expect(down.size).toBe(16);
    expect(sticks.get("PadLeftX")).toBeCloseTo(0.5);
    expect(sticks.get("PadLeftY")).toBe(1);
    expect(sticks.get("PadRightY")).toBe(-0);
  });

  it("is read only while the game has the keys, and only a pad with the standard layout", async () => {
    pads = [null, { ...pad([1], [0, 0, 0, 0]), mapping: "" }, pad([0], [1, 0, 0, 0])];
    await frame();
    expect(sent.keys).toEqual([]);
    useStudio.setState({ keyboard: true });
    await frame();
    expect(sent.keys.filter(([, on]) => on)).toEqual([["PadA", true]]);
    expect(sent.sticks).toContainEqual(["PadLeftX", 1]);
    useStudio.setState({ keyboard: false });
    const seen = sent.keys.length;
    await frame();
    await frame();
    expect(sent.keys).toHaveLength(seen);
  });
});
