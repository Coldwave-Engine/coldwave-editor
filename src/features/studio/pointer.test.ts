import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ inputs: [] as [number, string, number][], keys: [] as [string, boolean][] }));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineSetInput: async (player: number, action: string, value: number) =>
      void sent.inputs.push([player, action, value]),
  },
}));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  const useStudio = create(() => ({
    playing: true,
    keyboard: true,
    picture: { width: 320, height: 180 } as { width: number; height: number } | null,
    pointer: { player: 0, x: "aim_x", y: "aim_y" } as { player: number; x: string; y: string } | null,
  }));
  return { useStudio, keyChanged: (code: string, down: boolean) => void sent.keys.push([code, down]) };
});

import { pointerMoved, pointerPlace, pointerPressed, resetPointer } from "./pointer";
import { useStudio } from "./store";

const frame = () => new Promise((done) => requestAnimationFrame(done));

beforeEach(() => {
  Object.assign(sent, { inputs: [], keys: [] });
  resetPointer();
  useStudio.setState({ playing: true, keyboard: true, pointer: { player: 0, x: "aim_x", y: "aim_y" } });
});

describe("the pointer, while the playing game has the keys", () => {
  it("is -1 to 1 across the frame, y up, and never past the edges", () => {
    expect(pointerPlace({ x: 0, y: 0 }, { width: 320, height: 180 })).toEqual({ x: -1, y: -1 });
    expect(pointerPlace({ x: 160, y: 135 }, { width: 320, height: 180 })).toEqual({ x: 0, y: 0.5 });
    expect(pointerPlace({ x: 400, y: -10 }, { width: 320, height: 180 })).toEqual({ x: 1, y: -1 });
  });

  it("goes to the game's two pointer actions, once a frame however often it moves", async () => {
    pointerMoved({ x: 80, y: 45 });
    pointerMoved({ x: 240, y: 135 });
    await frame();
    expect(sent.inputs).toEqual([
      [0, "aim_x", 0.5],
      [0, "aim_y", 0.5],
    ]);
  });

  it("is not the game's while it is paused, has not the keys, or names no pointer", async () => {
    for (const state of [{ playing: false }, { keyboard: false }, { pointer: null }]) {
      useStudio.setState({ playing: true, keyboard: true, pointer: { player: 0, x: "aim_x", y: "aim_y" }, ...state });
      pointerMoved({ x: 80, y: 45 });
      pointerPressed(0, true);
      // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
      await frame();
    }
    expect(sent.inputs).toEqual([]);
    // Without the keys or paused, a press is not the game's; with no pointer actions the button still is.
    expect(sent.keys).toEqual([["MouseLeft", true]]);
  });

  it("presses its buttons as the keys MouseLeft, MouseMiddle and MouseRight, and always lets go", () => {
    pointerPressed(0, true);
    pointerPressed(2, true);
    pointerPressed(1, true);
    pointerPressed(3, true);
    useStudio.setState({ playing: false });
    pointerPressed(0, false);
    expect(sent.keys).toEqual([
      ["MouseLeft", true],
      ["MouseRight", true],
      ["MouseMiddle", true],
      ["MouseLeft", false],
    ]);
  });
});
