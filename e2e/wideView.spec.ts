/** Past the camera while paused: further out than fitted, or dragged while fitted, the engine draws a wider part of the world. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

/** The engine's two answers for a wider view: the camera's rectangle, and a picture of the part asked for. */
async function wideEngine(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const camera = { left: 0, bottom: 0, right: 960, top: 540 };
    h.engine_camera = () => camera;
    h.engine_set_view = (args) => {
      const frame = h.engine_capture!({}) as { width: number; height: number; view: unknown };
      const view = (args.view ?? null) as typeof camera | null;
      if (!view) return frame;
      // Drawn at the camera's own scale: twice the world across is twice the pixels.
      const by = (view.right - view.left) / (camera.right - camera.left);
      return { ...frame, width: Math.round(frame.width * by), height: Math.round(frame.height * by), view };
    };
  });
}

/** Pictures of the window in both themes, when STUDIO_SHOTS names a folder. */
async function shots(page: Page, name: string, only?: string) {
  const dir = process.env.STUDIO_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  // Whole pictures: the run's test has answered.
  await testLineSettled(page);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const path = `${dir}/${name}-${theme}.png`;
    if (only) await page.locator(only).screenshot({ path, animations: "disabled" });
    else await page.screenshot({ path, animations: "disabled" });
  }
}

const asked = async (page: Page) => (await ipcCalls(page, "engine_set_view")).map((a) => a.view ?? null);

async function wheelOut(page: Page) {
  const stage = (await page.locator("[data-stage]").boundingBox())!;
  const canvas = (await page.locator("[data-stage] canvas[role='img']").boundingBox())!;
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  expect(stage.width).toBeGreaterThan(0);
  // One notch out of about a half: exp(-277 * 0.0025).
  await page.mouse.wheel(0, 277);
}

test("wheeled out past fitted while paused, the engine draws twice the world about the pointer, and Fit brings the camera's back", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await wideEngine(page);
  await detectStudioProject(page);
  const tag = page.getByTestId("studio-picture-tag");
  await expect(tag).toHaveText(/^\d+%$/);
  const fitted = Number((await tag.textContent())!.replace("%", ""));
  await expect(tag).toHaveAttribute(
    "title",
    "demo, its camera 960 × 540. Zoom: wheel or pinch on the picture; 1 to 4; F frames the selection; 0 the room",
  );
  await wheelOut(page);
  await expect.poll(() => asked(page)).toHaveLength(1);
  const [view] = (await asked(page)) as { left: number; right: number; bottom: number; top: number }[];
  // About the picture's middle: twice the camera's 960 by 540, as much of it to each side.
  expect(view!.right - view!.left).toBeCloseTo(1920, -1);
  expect(view!.top - view!.bottom).toBeCloseTo(1080, -1);
  expect((view!.left + view!.right) / 2).toBeCloseTo(480, -1);
  expect((view!.bottom + view!.top) / 2).toBeCloseTo(270, -1);
  // The corner says it smaller, and is the button back to the camera's whole picture.
  await expect.poll(async () => Number((await tag.textContent())!.replace("%", ""))).toBeLessThan(fitted);
  await expect(tag).toHaveJSProperty("tagName", "BUTTON");
  // The world's size shown, not the picture's pixels, before the camera's own.
  await expect(tag).toHaveAttribute(
    "title",
    /^Showing 19[12]\d × 10[78]\d of the world; press to fit the camera\. demo, its camera 960 × 540\. Zoom: /,
  );
  await tag.click();
  await expect.poll(() => asked(page)).toEqual([view, null]);
  await expect(tag).toHaveText(`${fitted}%`);
});

test("dragged with the hand while fitted, the picture moves past the camera's edge, and playing shows the camera's own again", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await wideEngine(page);
  await detectStudioProject(page);
  const canvas = (await page.locator("[data-stage] canvas[role='img']").boundingBox())!;
  const [x, y] = [canvas.x + canvas.width / 2, canvas.y + canvas.height / 2];
  // The middle button drags the view.
  await page.mouse.move(x, y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(x + canvas.width / 4, y, { steps: 4 });
  await page.mouse.up({ button: "middle" });
  // The view follows the drag: a run of moves asks once, after it settles; moves slower than that
  // (a busy machine) ask on the way too. The last ask is where the drag ended, and every ask is
  // a step along it, never back.
  type View = { left: number; right: number; bottom: number; top: number };
  await expect
    .poll(async () => {
      const last = (await asked(page)).at(-1) as View | undefined;
      return last ? Math.abs(last.left + 240) < 5 : false;
    })
    .toBe(true);
  const all = (await asked(page)) as View[];
  const lefts = all.map((v) => v.left);
  expect(lefts.every((left, i) => left <= 0 && left >= -245 && (i === 0 || left <= lefts[i - 1]!))).toBe(true);
  const view = all.at(-1);
  // A quarter of the picture to the right shows a quarter of the world left of the camera; the same size.
  expect(view!.left).toBeCloseTo(-240, -1);
  expect(view!.right - view!.left).toBeCloseTo(960, 0);
  expect(view!.bottom).toBeCloseTo(0, 0);
  // Moved, the same size of the world as the camera's, and the corner fits it again.
  await expect(page.getByTestId("studio-picture-tag")).toHaveAttribute(
    "title",
    "Showing 960 × 540 of the world; press to fit the camera. demo, its camera 960 × 540. Zoom: wheel or pinch on the picture; 1 to 4; F frames the selection; 0 the room",
  );
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  // The engine forgets the wider view as it plays; the editor asks nothing more.
  await expect(page.getByTestId("studio-picture-tag")).not.toHaveJSProperty("tagName", "BUTTON");
  expect(await asked(page)).toHaveLength(all.length);
});

test("wheeled out past the camera, the eye's camera's frame outlines what the player sees and dims the rest; fitted, there is none", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await wideEngine(page);
  await detectStudioProject(page);
  const drawn = page.getByTestId("studio-camera-frame");
  // The picture is the camera's own: nothing to frame, its edge is the picture's.
  await expect(drawn).toHaveCount(0);
  await shots(page, "camera-fitted");
  await wheelOut(page);
  await expect.poll(() => asked(page)).toHaveLength(1);
  // Twice the world across: the camera is the middle half of the picture, every way.
  await expect(drawn).toHaveCount(1);
  const [box, pic] = [
    (await drawn.locator("rect").boundingBox())!,
    (await page.locator("[data-stage] canvas[role='img']").boundingBox())!,
  ];
  // The line sits on the rectangle's edge, its 1 px stroke half outside it.
  expect(Math.abs(box.x - (pic.x + pic.width / 4))).toBeLessThan(2);
  expect(Math.abs(box.width - pic.width / 2)).toBeLessThan(3);
  expect(Math.abs(box.y - (pic.y + pic.height / 4))).toBeLessThan(2);
  await expect(drawn).toHaveCSS("pointer-events", "none");
  const eye = page.getByRole("toolbar", { name: "What the picture shows" });
  await eye.getByRole("button", { name: "What the picture shows" }).click();
  const frame = eye.getByRole("button", { name: "The camera's frame", exact: true });
  await expect(frame).toHaveAttribute("aria-pressed", "true");
  await expect(frame).toHaveAttribute("title", "The camera's frame");
  await shots(page, "camera-eye", '[role="toolbar"][aria-label="What the picture shows"]');
  await page.keyboard.press("Escape");
  await shots(page, "camera-frame");
  // Off from the eye: no line, no dim.
  await eye.getByRole("button", { name: "What the picture shows" }).click();
  await frame.click();
  await expect(drawn).toHaveCount(0);
  await frame.click();
  await page.keyboard.press("Escape");
  await expect(drawn).toHaveCount(1);
  // Fitted again: the picture is the camera's, and the frame goes.
  await page.getByTestId("studio-picture-tag").click();
  await expect(drawn).toHaveCount(0);
  // Moved a quarter of the picture right with the hand: the camera's frame is that far right,
  // its own size, its right part past the picture's edge, and what of the picture is left of it dimmed.
  const canvas = (await page.locator("[data-stage] canvas[role='img']").boundingBox())!;
  const [x, y] = [canvas.x + canvas.width / 2, canvas.y + canvas.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(x + canvas.width / 4, y, { steps: 4 });
  await page.mouse.up({ button: "middle" });
  await expect(drawn).toHaveCount(1);
  // Once the moved picture is in: the frame a quarter of the picture right, the picture's width.
  const at = async () => {
    const [moved, now] = [
      (await drawn.locator("rect").boundingBox())!,
      (await page.locator("[data-stage] canvas[role='img']").boundingBox())!,
    ];
    return [Math.round(((moved.x - now.x) / now.width) * 100), Math.round((moved.width / now.width) * 100)];
  };
  await expect.poll(at).toEqual([25, 100]);
  // The keys' hint over the picture goes with the pointer.
  await page.mouse.move(10, 10);
  await shots(page, "camera-moved");
});
