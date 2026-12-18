import type { EngineFrame } from "@/platform/ipc";

let canvas: HTMLCanvasElement | null = null;
let bitmap: ImageBitmap | null = null;
let asked = 0;
/** The step of the kept game's picture, for a canvas that mounts after it arrived. */
let beforeStep: number | null = null;

function paint() {
  if (!canvas || !bitmap) return;
  if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
  if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.drawImage(bitmap, 0, 0);
  canvas.dataset.step = String(beforeStep);
}

export async function showBefore(frame: EngineFrame) {
  const mine = ++asked;
  if (typeof createImageBitmap !== "function") return;
  try {
    const text = atob(frame.png);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    const picture = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    if (mine !== asked) {
      picture.close();
      return;
    }
    beforeStep = frame.step;
    bitmap?.close();
    bitmap = picture;
    paint();
  } catch {
    // Not a picture: the one before stays.
  }
}

/** The canvas the kept game is drawn on, or null when it goes away. */
export function attachBefore(element: HTMLCanvasElement | null) {
  canvas = element;
  if (canvas) delete canvas.dataset.step;
  paint();
}

export function clearBefore() {
  asked++;
  if (canvas) delete canvas.dataset.step;
  bitmap?.close();
  bitmap = null;
  beforeStep = null;
}
