/**
 * The Profiler of a 3D game, as the depth frame's sixth draws it: the head counts the passes as
 * the engine compiled them and those it dropped (the picture's draws are the dock line's); on the right, "The passes,
 * as compiled", each pass in the order it runs with the draws it made in the last picture. No
 * engine times a pass on the graphics card: the ms column says so and draws no number. The
 * engine's side answers as r191 answered the car game (`carFixture.ts`).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { openCarGame } from "./carFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const look of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, look);
    await expect(page.locator("html")).toHaveAttribute("data-theme", look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
}

test("a 3D game's Profiler lists the passes as compiled, with their draws, and counts them in its head", async ({
  workbench: page,
}) => {
  await openCarGame(page);
  const foot = page.locator("footer").filter({ has: page.getByRole("toolbar", { name: "Game" }) });
  await foot.getByRole("button", { name: "Profiler", exact: true }).click();
  const profiler = page.getByTestId("studio-profiler");
  await expect(profiler).toBeVisible();

  const table = profiler.getByRole("table", { name: "The passes, as compiled" });
  await expect(table).toBeVisible();
  const rows = table.getByRole("row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveText("passdrawsms");
  // In the order they run: the meshes (two draws), then the layers over them (none).
  await expect(rows.nth(1)).toHaveText("meshes2—");
  await expect(rows.nth(2)).toHaveText("layers0—");
  await expect(rows.nth(1).getByRole("cell").nth(2)).toHaveAttribute(
    "title",
    "This engine does not time a pass on the graphics card",
  );
  // The frame's measures: three columns, the last two 40 and 52 wide, rows 19 high, in the values' face.
  const cells = rows.nth(1).getByRole("cell");
  expect(Math.round((await cells.nth(1).boundingBox())!.width)).toBe(40);
  expect(Math.round((await cells.nth(2).boundingBox())!.width)).toBe(52);
  expect(Math.round((await rows.nth(1).boundingBox())!.height)).toBe(19);
  expect(await rows.nth(1).evaluate((r) => getComputedStyle(r).fontSize)).toBe("11px");
  // A 3D game's head counts passes (the draws and things are the dock line's); the worst steps give way to the passes.
  await expect(profiler).toContainText("2 passes, 0 culled");
  await expect(profiler).not.toContainText(/\d+ things/);
  await expect(profiler.getByRole("table", { name: "The worst steps" })).toHaveCount(0);
  await shoot(page, "profiler-passes-3d");
});
