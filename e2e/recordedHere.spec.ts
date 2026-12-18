/**
 * A failing test's value in the Inspector, as T3 draws it: under the row of the value the run
 * differs on, what the recording has at the step on the rail ("the recording has 340.0 here"),
 * read from the run as accepted (`world.series {against: "accepted"}`: the stub's player stood
 * 20 to the left from step 80 on, studioSeries.ts). Only for that thing and that field, and only
 * over the steps the run differs at.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, saveStudioFile, stubStudioEngine, testLineSettled } from "./studioFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id as string, arg);
    },
    [id, arg] as const,
  );

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

test("under the value a failing test names, the Inspector says what the recording has at the step on the rail", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  await page.evaluate(() => {
    const line = "player.Transform.x is 360.0 and was 340.0";
    window.__studio.test = {
      passed: false,
      runs: 1,
      failed: 1,
      run: "demo.toml",
      own: true,
      said: `at step 80: ${line}`,
      line,
      step: 80,
      steps: 600,
      until: null,
      against: "accepted",
      problem: {
        file: "demo.luau",
        line: 1,
        code: null,
        error: true,
        message: `The test fails at step 80: ${line}`,
        entity: null,
      },
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  await expect(page.getByTestId("studio-test-card")).toContainText(/the run\s*differs at step 80/);
  await run(page, "studio.showInspector");
  await run(page, "studio.selectEntity", "e3.0");
  const inspector = page.locator('section[aria-label="Inspector"]');
  const place = inspector.getByRole("region", { name: "Transform", exact: true });
  await expect(place.getByRole("textbox", { name: "Transform x" })).toBeVisible();
  // Before the step it differs at, the runs are the same: nothing is said.
  const said = inspector.getByTestId("studio-recorded-here");
  await expect(said).toHaveCount(0);

  // Go there: at step 80 the recording has the player 20 to the left, under Position.
  await page.getByTestId("studio-test-card").getByRole("button", { name: "Go there" }).click();
  await expect.poll(() => picture.getAttribute("data-step")).toBe("80");
  await expect(said).toHaveText("the recording has 340.0 here");
  await expect(said).toHaveCount(1);
  // It stands under the Position row, in the value column.
  // The value column of the Position row: where its boxes begin.
  const row = (await place.locator('[class*="kvValue"]').first().boundingBox())!;
  const line = await said.evaluate((p) => {
    const words = document.createRange();
    words.selectNodeContents(p);
    const box = words.getClientRects()[0]!;
    return { x: box.left, y: box.top };
  });
  expect(line.y).toBeGreaterThanOrEqual(row.y + row.height - 1);
  expect(Math.abs(line.x - row.x)).toBeLessThanOrEqual(2);
  await shots(page, "T3-recorded-here");

  // Another thing picked: its rows say nothing of the test's value.
  await run(page, "studio.selectEntity", "e4.0");
  await expect(inspector.getByTestId("studio-recorded-here")).toHaveCount(0);
});
