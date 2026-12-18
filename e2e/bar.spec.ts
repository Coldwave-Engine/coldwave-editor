/**
 * The window's bar in a game's layouts: the search stands in the middle of what its two ends
 * leave (from the end of the game's name and Game | Code to the start of Undo), as the frame's
 * does, whatever the game is called.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

/** The game opened under `name`, its bar measured: the left group's end, the field, Undo's start. */
async function barOf(page: Page, name: string, width: number) {
  await page.setViewportSize({ width, height: 862 });
  await stubDesktop(page);
  await page.evaluate(async (name) => {
    const path = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ path);
    const project = useProject.getState().project;
    useProject.setState({ project: { ...project, name } });
  }, name);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const field = page.locator("[data-find-field]");
  await expect(field).toBeVisible();
  const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
  const left = await box('[data-title-item="studio.layout"]');
  const right = await box('[data-title-item="studio.steps"]');
  const at = (await field.boundingBox())!;
  return { leftEnd: left.x + left.width, rightStart: right.x, field: at };
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      const { applyThemeAttributes } = await import(/* @vite-ignore */ path);
      applyThemeAttributes(theme);
    }, theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

for (const width of [1442, 1180]) {
  for (const [name, shot] of [
    ["pong", "bar-short-name"],
    ["the-lantern-keepers-long-night", "bar-long-name"],
  ] as const) {
    test(`the search stands in the middle of the bar's two ends, ${width} wide, for a game named ${name}`, async ({
      workbench: page,
    }) => {
      await barOf(page, name, width);
      // Within a pixel of the frame's middle: never the window's. The bar's ends arrive one by
      // one, so this is asked until it holds.
      await expect
        .poll(async () => {
          const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
          const left = await box('[data-title-item="studio.layout"]');
          const right = await box('[data-title-item="studio.steps"]');
          const field = await box("[data-find-field]");
          return Math.abs(field.x + field.width / 2 - (left.x + left.width + right.x) / 2);
        })
        .toBeLessThanOrEqual(1);
      await shoot(page, `${shot}-${width}`);
    });
  }
}
