import { afterEach, describe, expect, it, vi } from "vitest";
import { captureThumbnail } from "./captureThumbnail";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("explicit capture thumbnail", () => {
  it("rejects non-PNGs, huge bytes and huge decoded dimensions before image decoding", async () => {
    const image = vi.fn();
    vi.stubGlobal("Image", image);
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    new DataView(bytes.buffer).setUint32(16, 100000);
    for (const value of ["<svg/>", "A".repeat(6_000_000), btoa(String.fromCharCode(...bytes))])
      // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
      expect(await captureThumbnail(value)).toBeUndefined();
    expect(image).not.toHaveBeenCalled();
  });
  it("resizes an existing inline capture to 320x180 and never loads a remote URL", async () => {
    const sources: string[] = [];
    vi.stubGlobal(
      "Image",
      class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(value: string) {
          sources.push(value);
          if (value) queueMicrotask(() => this.onload?.());
        }
      },
    );
    const draw = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: draw,
    } as unknown as CanvasRenderingContext2D);
    const encode = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      expect(this.width).toBe(320);
      expect(this.height).toBe(180);
      return "data:image/png;base64," + png;
    });
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    new DataView(bytes.buffer).setUint32(16, 1920);
    new DataView(bytes.buffer).setUint32(20, 1080);
    const value = btoa(String.fromCharCode(...bytes));
    expect(await captureThumbnail(value)).toBe("data:image/png;base64," + png);
    expect(draw).toHaveBeenCalledOnce();
    expect(encode).toHaveBeenCalledOnce();
    expect(sources).toEqual(["data:image/png;base64," + value, ""]);
  });
  it("bounds a failed decode and releases handlers", async () => {
    vi.useFakeTimers();
    const current = { onload: null, onerror: null, src: "" };
    vi.stubGlobal(
      "Image",
      vi.fn(function MockImage() {
        return current;
      }),
    );
    const result = captureThumbnail(png);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await result).toBeUndefined();
    expect(current!).toMatchObject({ onload: null, onerror: null, src: "" });
  });
});
