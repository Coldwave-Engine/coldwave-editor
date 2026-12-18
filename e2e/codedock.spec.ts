/**
 * Code's dock (code frames 1 and 2): one line under the editor, the dock's tabs at its left and
 * the cursor's place and the engine's line at its right; a tab opens its panel under the line,
 * 170 high, and the text gives up the room. No upstream window stands for any of them.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

// Set STUDIO_SHOTS to a folder to keep pictures of the window, in both themes.
const SHOTS = process.env.STUDIO_SHOTS;

async function openCode(page: Page) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await expect(page.getByTestId("studio-code-dock")).toBeVisible();
}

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

const box = async (of: Locator) => (await of.boundingBox())!;

test("Code's dock is one line under the editor; a tab opens its panel under it, and the text gives way", async ({
  workbench: page,
}) => {
  await openCode(page);
  const dock = page.getByTestId("studio-code-dock");
  const area = page.locator("[data-editor-area]");
  // At rest: the one line at the editor's foot, the tabs at its left, the engine's line at its right.
  for (const name of ["Output", "Problems", "Profiler"]) await expect(dock.getByRole("button", { name })).toBeVisible();
  const engine = dock.getByTestId("studio-engine-line");
  await expect(engine).toContainText("same on every machine");
  expect(await engine.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/mono/i);
  // Nothing else is drawn under the editor: no status bar, here or across the window.
  await expect(page.locator('footer[aria-label="Status bar"]')).toHaveCount(0);
  const [line, under] = [await box(dock), await box(area)];
  expect(Math.round(line.height)).toBe(29);
  expect(Math.abs(line.y + line.height - (under.y + under.height))).toBeLessThanOrEqual(1);
  // A file open: the cursor's place stands before the engine's line, "1:1 · engine …".
  // It is opened from Code's first column, the game's files by kind: its script.
  const files = page.getByRole("listbox", { name: "The game's files" });
  await files.getByRole("option", { name: "demo.luau", exact: true }).dblclick();
  await expect(dock.getByTestId("studio-caret-place")).toHaveText("1:1");
  // One sentence with the engine's line: "1:1 · engine r… · same on every machine".
  const [place, said] = [await box(dock.getByTestId("studio-caret-place")), await box(engine)];
  expect(said.x - (place.x + place.width)).toBeLessThanOrEqual(1);
  // No upstream window: the Profiler is the dock's tab.
  await expect(page.locator('[data-toolwindow="studio.profiler"]')).toBeHidden();
  await shots(page, "codedock-rest");

  // Upstream's key for Problems, pressed among the files: the dock's Problems tab opens under the
  // line, 170 high, and the line sits on top of it; the text ends above the line.
  await page
    .locator(".cm-content")
    .first()
    .click()
    .catch(() => {});
  await page.keyboard.press("Meta+6");
  const problems = dock.getByRole("region", { name: "Problems" });
  await expect(problems).toBeVisible();
  await expect(dock.getByRole("button", { name: /problem/i }).first()).toHaveAttribute("aria-expanded", "true");
  const panel = await box(problems);
  expect(Math.round(panel.height)).toBe(170);
  const dockNow = await box(dock);
  expect(Math.round(panel.y - dockNow.y)).toBe(29);
  expect(Math.abs(dockNow.y + dockNow.height - (under.y + under.height))).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("studio-problems").first()).toBeVisible();
  await shots(page, "codedock-problems");

  // The Profiler: its tab opens its panel in the same place; no window opens for it.
  await dock.getByRole("button", { name: "Profiler" }).click();
  const profiler = dock.getByRole("region", { name: "Profiler" });
  await expect(profiler).toBeVisible();
  expect(Math.round((await box(profiler)).height)).toBe(170);
  await expect(problems).toHaveCount(0);
  await expect(page.locator('[data-toolwindow="studio.profiler"]')).toBeHidden();
  await shots(page, "codedock-profiler");

  // Back in the Game layout the same panel is open over the lanes.
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  await expect(page.getByTestId("studio-surface").first().getByRole("region", { name: "Profiler" })).toBeVisible();
});
