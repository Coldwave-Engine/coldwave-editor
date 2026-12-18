/**
 * A playing game's picture that comes as its pixels (the engine's shared picture, read by the
 * door) is put on the canvas as it is: no PNG decoded on the way. Counted, not timed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EngineFrame } from "@/platform/ipc";
import { attachCanvas, lastShown, offerFrame, resetFeed } from "./frames";

const frame = (step: number): EngineFrame => ({
  step,
  width: 4,
  height: 2,
  png: "",
  ms: 2,
  sentAt: Date.now(),
  view: null,
  viewProjection: null,
  wound: null,
  keptTo: null,
  keyframes: null,
  took: null,
});

class Pixels {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}
}

afterEach(() => {
  attachCanvas(null);
  resetFeed();
  vi.unstubAllGlobals();
});

describe("a picture that comes as its pixels", () => {
  it("is put on the canvas as it is, with no picture decoded", async () => {
    const decoded = vi.fn();
    vi.stubGlobal("createImageBitmap", decoded);
    vi.stubGlobal("ImageData", Pixels);
    const put = vi.fn();
    attachCanvas({ width: 0, height: 0, dataset: {}, getContext: () => ({ putImageData: put }) } as never);
    for (let step = 1; step <= 3; step++) offerFrame(frame(step), new Uint8Array(4 * 2 * 4).fill(step));
    await new Promise((r) => setTimeout(r, 0));
    expect(decoded).not.toHaveBeenCalled();
    expect(put).toHaveBeenCalledTimes(3);
    expect(put.mock.calls[2]![0]).toMatchObject({ width: 4, height: 2 });
    expect(lastShown()?.step).toBe(3);
  });

  it("is told from a PNG file of the same length by the PNG's signature", async () => {
    const decoded = vi.fn(() => Promise.reject(new Error("not drawn here")));
    vi.stubGlobal("createImageBitmap", decoded);
    vi.stubGlobal("ImageData", Pixels);
    const png = new Uint8Array(4 * 2 * 4);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    offerFrame(frame(1), png);
    await new Promise((r) => setTimeout(r, 0));
    expect(decoded).toHaveBeenCalledTimes(1);
  });
});
