import { afterEach, expect, it, vi } from "vitest";
import { waitingPictures } from "../../../e2e/studioPictures";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function image(attributes: string) {
  document.body.insertAdjacentHTML("beforeend", `<img ${attributes}>`);
  const img = document.body.lastElementChild as HTMLImageElement;
  vi.spyOn(img, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  return img;
}

it("ignores the text editor's source-less cursor buffer even though it has a layout rect", async () => {
  image('class="cm-widgetBuffer" aria-hidden="true"');
  expect(await waitingPictures(document.body)).toEqual([]);
});

it("still waits for an actual missing picture, including decorative pictures", async () => {
  image('aria-hidden="true"');
  image('src="/pending.png" aria-hidden="true"');
  image('class="cm-widgetBuffer" aria-hidden="true" src="/real.png"');
  expect(await waitingPictures(document.body)).toEqual(["(no src)", "/pending.png", "/real.png"]);
});

it("waits for a loaded picture to finish decoding", async () => {
  const img = image('src="/ready.png"');
  vi.spyOn(img, "complete", "get").mockReturnValue(true);
  vi.spyOn(img, "naturalWidth", "get").mockReturnValue(16);
  let finish!: () => void;
  img.decode = vi.fn(
    () =>
      new Promise<void>((done) => {
        finish = done;
      }),
  );
  let done = false;
  const ready = waitingPictures(document.body).then((waiting) => {
    done = true;
    return waiting;
  });
  await Promise.resolve();
  expect(done).toBe(false);
  finish();
  expect(await ready).toEqual([]);
});
