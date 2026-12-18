import { afterEach, expect, it, vi } from "vitest";
import type { EngineFrame } from "@/platform/ipc";
import { attachBefore, clearBefore, showBefore } from "./trialBefore";
const frame = (step: number) => ({ step, png: "" }) as EngineFrame;
function setup() {
  const canvas = document.createElement("canvas");
  const drawImage = vi.fn();
  vi.spyOn(canvas, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  const picture = { width: 10, height: 10, close: vi.fn() } as unknown as ImageBitmap;
  let resolve!: (picture: ImageBitmap) => void;
  vi.stubGlobal(
    "createImageBitmap",
    () =>
      new Promise<ImageBitmap>((done) => {
        resolve = done;
      }),
  );
  attachBefore(canvas);
  return { canvas, drawImage, picture, finish: () => resolve(picture) };
}
afterEach(() => {
  clearBefore();
  attachBefore(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("marks the step only when that picture has been painted", async () => {
  const { canvas, drawImage, finish } = setup();
  const pending = showBefore(frame(20));
  expect(canvas.dataset.step).toBeUndefined();
  finish();
  await pending;
  expect(drawImage).toHaveBeenCalledOnce();
  expect(canvas.dataset.step).toBe("20");
});
it("discards a decoded picture after Compare closes", async () => {
  const { canvas, drawImage, picture, finish } = setup();
  const pending = showBefore(frame(20));
  clearBefore();
  finish();
  await pending;
  expect(drawImage).not.toHaveBeenCalled();
  expect(picture.close).toHaveBeenCalledOnce();
  expect(canvas.dataset.step).toBeUndefined();
});

it("keeps a newer decoded picture when an older decode finishes last", async () => {
  const { canvas, drawImage, picture, finish } = setup();
  const old = showBefore(frame(10));
  const newer = { width: 12, height: 12, close: vi.fn() } as unknown as ImageBitmap;
  vi.stubGlobal("createImageBitmap", async () => newer);
  await showBefore(frame(20));
  finish();
  await old;
  expect(canvas.dataset.step).toBe("20");
  expect(drawImage).toHaveBeenCalledExactlyOnceWith(newer, 0, 0);
  expect(picture.close).toHaveBeenCalledOnce();
});
