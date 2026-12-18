import { beforeEach, describe, expect, it, vi } from "vitest";

/** Each eye the host was asked to draw from, as it was asked. */
const asked: unknown[] = [];

vi.mock("@/platform/ipc", () => ({
  call: async (got: Promise<unknown>) => got,
  commands: new Proxy(
    {},
    {
      get:
        (_, method: string) =>
        async (...args: unknown[]) => {
          if (method !== "engineEye") return null;
          asked.push(args[0]);
          const eye = args[0] as { width: number | null; height: number | null } | null;
          return { step: 0, width: eye?.width ?? 960, height: eye?.height ?? 540, png: "", ms: 1 };
        },
    },
  ),
}));

import { fitPane, holdSize, lookFrom, useOwnEye, type Eye } from "./ownEye";

const eye = (x: number): Eye => ({ at: [x, 2, 6], turn: [0, 0, 0, 1], fov: 60 });
const sizes = () =>
  asked.map((a) => (a ? `${(a as { width: number }).width}x${(a as { height: number }).height}` : null));

describe("the size an eye of the editor's own is drawn at", () => {
  beforeEach(async () => {
    useOwnEye.setState({ has: true, eye: null, pane: null, holding: null });
    await lookFrom(null);
    asked.length = 0;
  });

  it("is the pane's room, so that the picture fills it, and follows the pane", async () => {
    fitPane({ width: 804.6, height: 544.2 });
    // No eye yet: nothing is drawn for a new pane.
    expect(asked).toEqual([]);
    await lookFrom(eye(1));
    expect(sizes()).toEqual(["804x544"]);
    // A narrower pane: drawn again at its room.
    fitPane({ width: 700, height: 544 });
    await vi.waitFor(() => expect(sizes()).toEqual(["804x544", "700x544"]));
    // The same room again asks nothing.
    fitPane({ width: 700.2, height: 544.9 });
    expect(asked).toHaveLength(2);
  });

  it("is held from a press to its letting go: one picture size while the eye is moved", async () => {
    fitPane({ width: 804, height: 544 });
    await lookFrom(eye(1));
    holdSize(true);
    await lookFrom(eye(2));
    fitPane({ width: 640, height: 400 });
    await lookFrom(eye(3));
    expect(sizes()).toEqual(["804x544", "804x544", "804x544"]);
    // Let go: the pane's room again.
    holdSize(false);
    await vi.waitFor(() => expect(sizes().at(-1)).toBe("640x400"));
    expect((asked.at(-1) as { at: number[] }).at[0]).toBe(3);
  });

  it("is the pane's room at the screen's scale: twice its pixels on a screen of two to one", async () => {
    const was = window.devicePixelRatio;
    Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
    try {
      fitPane({ width: 852, height: 628 });
      await lookFrom(eye(1));
      expect(sizes()).toEqual(["1704x1256"]);
      // Held through a gesture, the same pixels.
      holdSize(true);
      await lookFrom(eye(2));
      holdSize(false);
      expect(sizes()).toEqual(["1704x1256", "1704x1256"]);
    } finally {
      Object.defineProperty(window, "devicePixelRatio", { value: was, configurable: true });
    }
  });

  it("is the game's own picture, at the frame's size, with no eye", async () => {
    fitPane({ width: 804, height: 544 });
    await lookFrom(eye(1));
    await lookFrom(null);
    expect(asked.at(-1)).toBeNull();
  });
});
