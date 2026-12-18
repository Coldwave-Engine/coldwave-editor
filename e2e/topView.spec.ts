/**
 * A 3D game's Top view, as frame D9 draws it: rulers in metres along the picture's top (x) and
 * left edge (z), from where the flat eye stands and how much it shows, and each light's pool, a
 * dashed circle as far as its range reaches. The lights are the engine's (`world.query` of
 * `Light`), answered here as the pinned engine does for the car game's two lamps.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { openCarGame } from "./carFixture";
import { testLineSettled } from "./studioFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;
const corner = (page: Page) => page.getByTestId("studio-picture-tag");
const game = (page: Page) => page.getByRole("img", { name: "The game", exact: true });

type Asked = { at: number[]; ortho?: number | null; width?: number | null; height?: number | null };
const lastEye = async (page: Page) =>
  (await ipcCalls(page, "engine_eye")).map((c) => c.eye as Asked | null).at(-1) ?? null;

/** Two lamps that reach 4 m and 7 m, and an ambient light that reaches everywhere and has no pool. */
async function stubLights(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const read = h.engine_read!;
    h.engine_read = (args) => {
      const asked = JSON.parse((args.params as string) || "{}") as { with?: string[] };
      if (args.method === "world.query" && asked.with?.includes("Light"))
        return JSON.stringify({
          entities: [
            {
              id: "e40.0",
              name: "lamp_a",
              components: { Light: { kind: "point", range: 4 }, Transform: { x: 2, z: -3 } },
            },
            {
              id: "e41.0",
              name: "lamp_b",
              components: { Light: { kind: "spot", range: 7 }, Transform: { x: -5, z: 4 } },
            },
            {
              id: "e42.0",
              name: "sky",
              components: { Light: { kind: "ambient", range: 0 }, Transform: { x: 0, z: 0 } },
            },
          ],
          step: window.__studio.step,
          total: 3,
        });
      return read(args);
    };
  });
}

test("from above, metre rulers stand on both edges and each lamp's pool is drawn as far as it reaches", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  await stubLights(page);
  // Nothing of it from the game's camera.
  await expect(page.getByTestId("studio-top-pools")).toHaveCount(0);
  await game(page).locator("xpath=..").focus();
  await page.keyboard.press("7");
  await expect(corner(page)).toHaveText(/^Top · \d+ px a metre$/);
  const eye = (await lastEye(page))!;
  // The rulers: the world's x along the top, its z down the left side.
  await expect(page.getByTestId("studio-ruler-x")).toBeVisible();
  await expect(page.getByTestId("studio-ruler-y")).toHaveAttribute("aria-label", "The world's z");
  // The pools: the two that reach, none for the ambient light, each a circle as far as its range.
  const pools = page.getByTestId("studio-top-pools").locator("[data-light]");
  await expect(pools).toHaveCount(2);
  const pic = (await game(page).boundingBox())!;
  const perMetre = pic.height / eye.ortho!;
  const left = eye.at[0]! - (eye.ortho! * (pic.width / pic.height)) / 2;
  const top = eye.at[2]! - eye.ortho! / 2;
  const a = page.locator('[data-light="e40.0"] circle').first();
  expect(Number(await a.getAttribute("r"))).toBeCloseTo(4 * perMetre, 3);
  const stagePic = await page.getByTestId("studio-top-pools").boundingBox();
  const cx = Number(await a.getAttribute("cx")) + stagePic!.x;
  const cy = Number(await a.getAttribute("cy")) + stagePic!.y;
  expect(cx).toBeCloseTo(pic.x + (2 - left) * perMetre, 0);
  expect(cy).toBeCloseTo(pic.y + (-3 - top) * perMetre, 0);
  const b = page.locator('[data-light="e41.0"] circle').first();
  expect(Number(await b.getAttribute("r"))).toBeCloseTo(7 * perMetre, 3);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await testLineSettled(page);
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, theme);
      await page.screenshot({ path: `${SHOTS}/d9-top-${theme}.png`, animations: "disabled" });
    }
  }
  // Back to perspective: no rulers in metres, no pools.
  await page.keyboard.press("5");
  await expect(page.getByTestId("studio-top-pools")).toHaveCount(0);
});
