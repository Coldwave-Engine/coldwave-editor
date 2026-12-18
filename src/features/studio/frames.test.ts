import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineFrame } from "@/platform/ipc";
import { attachCanvas, feedStats, lastShown, offerFrame, onShown, recentPictures, resetFeed } from "./frames";

const frame = (step: number, more: Partial<EngineFrame> = {}): EngineFrame => ({
  step,
  width: 4,
  height: 2,
  png: "AQI=",
  ms: 2,
  sentAt: Date.now(),
  view: null,
  viewProjection: null,
  wound: null,
  keptTo: null,
  keyframes: null,
  took: null,
  ...more,
});

/** A decoder the test finishes by hand. */
function fakeScreen() {
  const decodes: (() => void)[] = [];
  const closed: number[] = [];
  let made = 0;
  vi.stubGlobal("createImageBitmap", () => {
    const id = ++made;
    return new Promise((done) => decodes.push(() => done({ width: 4, height: 2, close: () => closed.push(id) })));
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return {
    closed,
    decoding: () => decodes.length,
    async decode() {
      decodes.shift()!();
      await settle();
    },
  };
}

beforeEach(resetFeed);
afterEach(() => {
  attachCanvas(null);
  vi.unstubAllGlobals();
});

describe("the picture feed", () => {
  it("shows a picture at once where there is nothing to decode with", () => {
    const steps: number[] = [];
    const off = onShown((shown) => steps.push(shown.step));
    offerFrame(frame(1));
    offerFrame(frame(2));
    off();
    offerFrame(frame(3));
    expect(steps).toEqual([1, 2]);
    expect(lastShown()).toEqual({ step: 3, width: 4, height: 2, ms: 2, view: null, matrix: null });
  });

  it("shows the next game's first picture when it came while the last game's was decoding", async () => {
    const screen = fakeScreen();
    offerFrame(frame(240));
    // The game opens again (its feed reset) while that picture decodes, and its first comes.
    resetFeed();
    offerFrame(frame(0));
    await screen.decode();
    expect(lastShown()).toBeNull();
    expect(screen.decoding()).toBe(1);
    await screen.decode();
    expect(lastShown()?.step).toBe(0);
  });

  it("keeps only the newest picture that arrives while one is being decoded", async () => {
    const screen = fakeScreen();
    const steps: number[] = [];
    onShown((shown) => steps.push(shown.step));
    offerFrame(frame(1));
    offerFrame(frame(2));
    offerFrame(frame(3));
    offerFrame(frame(4));
    // One decode at a time: the late ones did not queue up behind it.
    expect(screen.decoding()).toBe(1);
    await screen.decode();
    expect(steps).toEqual([1]);
    await screen.decode();
    expect(steps).toEqual([1, 4]);
    expect(screen.decoding()).toBe(0);
    expect(feedStats()).toMatchObject({ offered: 4, drawn: 2, dropped: 2 });
    // The picture that was replaced on the screen was let go.
    expect(screen.closed).toEqual([1]);
  });

  it("keeps the picture it shows when the engine says the next is the same one, and moves its step on", async () => {
    const screen = fakeScreen();
    const steps: number[] = [];
    onShown((shown) => steps.push(shown.step));
    offerFrame(frame(1, { png: "AQI=" }));
    await screen.decode();
    // The same picture at step 2: no PNG came, nothing is decoded, the bitmap stays on the canvas.
    offerFrame(frame(2, { png: "", same: true }));
    expect(screen.decoding()).toBe(0);
    expect(steps).toEqual([1, 2]);
    expect(screen.closed).toEqual([]);
    // One that comes while another decodes is that one's picture at its own step, not lost.
    offerFrame(frame(3, { png: "AwQ=" }));
    offerFrame(frame(4, { png: "", same: true }));
    await screen.decode();
    await screen.decode();
    expect(steps).toEqual([1, 2, 3, 4]);
    expect(lastShown()?.step).toBe(4);
  });

  it("draws on the canvas, marks its step, and draws again on a canvas that mounts later", async () => {
    const screen = fakeScreen();
    const drawn: unknown[] = [];
    const canvas = (): HTMLCanvasElement => {
      const el = document.createElement("canvas");
      el.getContext = (() => ({ drawImage: (image: unknown) => drawn.push(image), clearRect: () => {} })) as never;
      return el;
    };
    const first = canvas();
    attachCanvas(first);
    offerFrame(frame(7));
    expect(drawn).toHaveLength(0);
    await screen.decode();
    expect(drawn).toHaveLength(1);
    expect([first.width, first.height, first.dataset.step]).toEqual([4, 2, "7"]);
    const second = canvas();
    attachCanvas(second);
    expect(drawn).toHaveLength(2);
    expect(second.dataset.step).toBe("7");
  });

  it("throws away a picture decoded for a game that has gone", async () => {
    const screen = fakeScreen();
    offerFrame(frame(5));
    resetFeed();
    await screen.decode();
    expect(lastShown()).toBeNull();
    expect(screen.closed).toEqual([1]);
  });

  it("goes on showing pictures after one whose showing failed", async () => {
    const screen = fakeScreen();
    const steps: number[] = [];
    let broken = true;
    // A listener that fails once, as one of a view that is going away might.
    const offBroken = onShown(() => {
      if (broken) {
        broken = false;
        throw new Error("gone");
      }
    });
    const off = onShown((shown) => steps.push(shown.step));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    offerFrame(frame(1));
    await screen.decode();
    offerFrame(frame(2));
    await screen.decode();
    offerFrame(frame(3));
    await screen.decode();
    // Every picture was shown, and to every listener, the failing one's too after it failed.
    expect(steps).toEqual([1, 2, 3]);
    expect(lastShown()?.step).toBe(3);
    expect(errors).toHaveBeenCalledTimes(1);
    off();
    offBroken();
    errors.mockRestore();
  });

  it("keeps where each shown picture's time went: the engine, sent, waiting, decoded", async () => {
    const screen = fakeScreen();
    const wall = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const now = vi.spyOn(performance, "now").mockReturnValue(500);
    offerFrame(frame(1, { sentAt: 9_991, ms: 3 }));
    // The second arrives while the first is decoded, and waits for it.
    now.mockReturnValue(504);
    wall.mockReturnValue(10_004);
    offerFrame(frame(2, { sentAt: 9_996, ms: 3 }));
    now.mockReturnValue(507);
    await screen.decode();
    now.mockReturnValue(512);
    await screen.decode();
    expect(recentPictures(512)).toEqual([
      { step: 1, at: 507, engine: 3, sent: 9, waiting: 0, decoded: 7 },
      { step: 2, at: 512, engine: 3, sent: 8, waiting: 3, decoded: 5 },
    ]);
    // Ten seconds on, they are gone from the count.
    expect(recentPictures(10_513)).toEqual([]);
    vi.restoreAllMocks();
  });

  it("measures how old a picture is when it is shown, from the start of its step", () => {
    vi.spyOn(Date, "now").mockReturnValue(10_000);
    offerFrame(frame(1, { sentAt: 9_990, ms: 4 }));
    offerFrame(frame(2, { sentAt: 9_994, ms: 4 }));
    expect(feedStats()).toMatchObject({ medianMs: 14, p95Ms: 14 });
    vi.restoreAllMocks();
  });
});
