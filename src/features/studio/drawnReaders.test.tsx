/**
 * What is drawn in the whole picture is asked of the engine only while a window shows it: the
 * Things column reads it while its Layers tab is shown, the picture's tools while a thing has a
 * map. Round eleven: in a world of 100,001 things it was asked after every opening (Things'
 * column is always there), 5.6 s of the engine's time, every other question waiting behind it.
 * Counted on the controlled clock, not timed.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const asked = vi.hoisted(() => ({ whole: 0 }));

vi.mock("@/platform/ipc", () => ({
  isTauri: () => false,
  onIdeEvent: () => () => {},
  call: async (run: unknown) => run,
  commands: {
    engineBoxes: async (_x: number, _y: number, _w: number, _h: number, _eye: unknown, of: string[] | null) => {
      if (!of) asked.whole++;
      return [{ entity: "e1.0", x: 0, y: 0, w: 10, h: 10, fills: false, kind: "Tilemap", layer: 0 }];
    },
  },
}));
vi.mock("@/workbench/notificationStore", () => ({ notify: vi.fn() }));
vi.mock("@/editor/api", () => ({ onEditorEvent: () => () => {} }));

const { useDrawn, DRAWN_AFTER_MS } = await import("./Layers");
const { useStudio } = await import("./store");

beforeEach(() => {
  vi.useFakeTimers();
  asked.whole = 0;
  useStudio.setState({ phase: "ready", picture: { width: 960, height: 540 }, playing: false, step: 1 } as never);
});
afterEach(() => vi.useRealTimers());

/** The picture stands long enough to be asked about, and every answer is in. */
const stood = () => act(async () => void (await vi.advanceTimersByTimeAsync(DRAWN_AFTER_MS * 20)));

describe("what is drawn in the whole picture", () => {
  it("is not asked while no window that reads it shows it", async () => {
    const { result, rerender } = renderHook(({ on }) => useDrawn(on), { initialProps: { on: false } });
    await stood();
    expect([asked.whole, result.current]).toEqual([0, null]);
    // The Layers tab shown: asked once the picture has stood, and read.
    rerender({ on: true });
    await stood();
    expect(asked.whole).toBe(1);
    expect(result.current?.map((b) => b.id)).toEqual(["e1.0"]);
    // Shut again: the next picture is not asked about.
    rerender({ on: false });
    act(() => useStudio.setState({ step: 2 }));
    await stood();
    expect([asked.whole, result.current]).toEqual([1, null]);
  });
});
