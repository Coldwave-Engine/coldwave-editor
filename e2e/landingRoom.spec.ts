/**
 * The landing at the window sizes people use, with every finished game the engine has (r274's
 * eight, embers among them): the count said once and the same everywhere, every row of the list
 * alike, the game in front using the width it is given, the composer in the panel at the right
 * (a game's conversation's place), and no coding agent said in its row with the way to set one up.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { stubHome, theme } from "./homeFixture";
import { FOUND, FOUND_NOW } from "./foundFixture";

/** Set to a folder to save the screenshots of both themes there. */
const SHOTS = process.env.STUDIO_SHOTS;

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
}

const SIZES = [
  { width: 1288, height: 832 },
  { width: 1442, height: 862 },
  { width: 1920, height: 1080 },
  { width: 2576, height: 1440 },
];

for (const size of SIZES) {
  test(`the landing uses its width and says its finished games once, at ${size.width} by ${size.height}`, async ({
    workbench: page,
  }) => {
    await page.setViewportSize(size);
    await stubHome(page, { place: "panel", embers: "drawn", noAgent: true });
    const land = page.getByTestId("start-landing");
    const list = land.getByRole("listbox", { name: "Finished games to start from" });
    await expect(list.getByRole("option")).toHaveCount(8);
    await expect(list.locator("img")).toHaveCount(8);
    await shots(page, `landing-${size.width}`);

    // (a) The count is the list's, in the head and in the panel's words, from one number.
    const right = land.getByRole("complementary", { name: "Start from a finished game" });
    await expect(right).toContainText("Start from a finished game8");
    await expect(land).not.toContainText("seven");

    // (b) Embers is a picture like the others in the one row, named, what it is on its tip.
    const embers = list.getByRole("option", { name: /^Embers/ });
    await expect(embers.locator("b")).toHaveText("Embers");
    await expect(embers).toHaveAttribute("title", /^A 3D arena/);
    const tops = await list
      .getByRole("option")
      .evaluateAll((all) => new Set(all.map((o) => Math.round(o.getBoundingClientRect().top))).size);
    expect(tops).toBe(1);

    // (c) The stage, the finished games under it and a row of your games under them, all whole
    // left of the panel; the stage as wide as the page lets it be.
    const panel = (await land.getByTestId("start-ask").boundingBox())!;
    const stage = (await land.getByTestId("start-stage").boundingBox())!;
    const row = (await list.boundingBox())!;
    expect(stage.x + stage.width).toBeLessThan(panel.x);
    // No band of nothing on one side only: past what the stage can use, the page stands in the middle.
    const words = (await land.getByText("Your games", { exact: true }).boundingBox())!;
    expect(Math.abs(panel.x - (stage.x + stage.width) - words.x)).toBeLessThanOrEqual(16);
    expect(row.y).toBeGreaterThan(stage.y + stage.height);
    const shelf = (await land.getByRole("listbox", { name: "Your games" }).boundingBox())!;
    expect(shelf.y).toBeGreaterThan(row.y + row.height);
    const card = (await land.getByRole("listbox", { name: "Your games" }).getByRole("option").first().boundingBox())!;
    expect(card.y + card.height).toBeLessThanOrEqual(size.height - 28);

    // (d) The composer is the panel's foot, the panel the full height at the right.
    const field = (await land.getByTestId("start-composer").boundingBox())!;
    expect(Math.round(panel.x + panel.width)).toBe(size.width);
    expect(Math.round(panel.y + panel.height - (field.y + field.height))).toBe(10);
    await expect(land.getByTestId("start-ask")).toContainText("the nearest of the 8 finished games");

    // (e) No agent: said in the composer's own row, with the way to set one up; nothing is sent meanwhile.
    const none = land.getByTestId("start-composer").getByTestId("start-no-agent");
    await expect(none).toContainText("No coding agent is set up");
    const line = (await none.boundingBox())!;
    expect(line.y).toBeGreaterThanOrEqual(field.y);
    expect(line.x + line.width).toBeLessThanOrEqual(field.x + field.width);
    expect(line.y + line.height).toBeLessThanOrEqual(field.y + field.height);
    await land.getByRole("textbox", { name: "Say the game you want" }).fill("a maze with a lantern");
    await expect(land.getByRole("button", { name: "Send" })).toBeDisabled();
    await none.getByRole("button", { name: "Set one up…" }).click();
    // The editor's own place to install an agent: the settings, at the agents' registry.
    await expect(page.getByRole("dialog", { name: /Settings/ })).toBeVisible();
  });
}

test("a finished game whose picture is still being drawn says so in its place", async ({ workbench: page }) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubHome(page, { place: "panel", embers: "drawing" });
  const embers = page.getByRole("option", { name: /^Embers/ });
  await expect(embers).toContainText("Drawing…");
  await expect(embers.locator("img")).toHaveCount(0);
});

test("narrow, the finished games are one row, and no agent is said in the composer's row", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await stubHome(page, { place: "panel", embers: "drawn", noAgent: true });
  // The engine's eight finished games are listed before anything is measured.
  await expect(page.getByRole("listbox", { name: "Finished games to start from" }).getByRole("option")).toHaveCount(8);
  await shots(page, "landing-1100");
  const field = (await page.getByTestId("start-composer").boundingBox())!;
  const line = (await page.getByTestId("start-no-agent").boundingBox())!;
  expect(line.y + line.height).toBeLessThanOrEqual(field.y + field.height);
  const rows = await page
    .getByRole("listbox", { name: "Finished games to start from" })
    .getByRole("option")
    .evaluateAll((options) => new Set(options.map((o) => Math.round(o.getBoundingClientRect().top))).size);
  expect(rows).toBe(1);
});

for (const size of [
  { width: 1100, height: 800 },
  { width: 1000, height: 760 },
  { width: 1200, height: 862 },
]) {
  test(`narrow at ${size.width} by ${size.height}, the panel keeps the right and the page is one column`, async ({
    workbench: page,
  }) => {
    await page.setViewportSize(size);
    await stubHome(page, { place: "panel", embers: "drawn" });
    const land = page.getByTestId("start-landing");
    await expect(land).toHaveAttribute("data-narrow", "true");
    await expect(page.getByRole("listbox", { name: "Finished games to start from" }).getByRole("option")).toHaveCount(
      8,
    );
    await shots(page, `narrow-${size.width}x${size.height}`);
    const panel = (await land.getByTestId("start-ask").boundingBox())!;
    expect(Math.round(panel.width)).toBe(320);
    const field = (await page.getByTestId("start-composer").boundingBox())!;
    expect(field.y + field.height).toBeLessThanOrEqual(size.height - 28);
    // The stage as wide as the page, then the finished games, then your games, clear of one another.
    const stage = (await page.getByTestId("start-stage").boundingBox())!;
    const finished = (await page.getByRole("listbox", { name: "Finished games to start from" }).boundingBox())!;
    const shelf = (await page.getByRole("listbox", { name: "Your games" }).boundingBox())!;
    expect(Math.abs(stage.width - finished.width)).toBeLessThanOrEqual(1);
    expect(stage.x + stage.width).toBeLessThan(panel.x);
    expect(finished.y).toBeGreaterThan(stage.y + stage.height);
    expect(shelf.y).toBeGreaterThan(finished.y + finished.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
    // Every card of the shelf whole in its width.
    const whole = await page.getByRole("listbox", { name: "Your games" }).evaluate((row) => {
      const box = row.getBoundingClientRect();
      return [...row.querySelectorAll('[role="option"]')].every(
        (card) => card.getBoundingClientRect().right <= box.right + 0.5,
      );
    });
    expect(whole).toBe(true);
  });
}

test("narrow at 900 by 862, two rows of your games show until all are asked for", async ({ workbench: page }) => {
  await page.setViewportSize({ width: 900, height: 862 });
  await page.clock.setFixedTime(new Date(FOUND_NOW));
  await stubHome(page, { place: "panel", embers: "drawn", found: FOUND });
  const games = page.getByRole("listbox", { name: "Your games" }).getByRole("option");
  // Five opened here and six found: two rows, and the way to the rest.
  await expect(page.getByTestId("start-found")).toHaveText("5 opened here · 6 found on this computer");
  const perRow = await page
    .getByRole("listbox", { name: "Your games" })
    .evaluate((row) => getComputedStyle(row).gridTemplateColumns.split(" ").length);
  expect(perRow).toBeGreaterThanOrEqual(3);
  await expect(games).toHaveCount(2 * perRow);
  const control = page.getByTestId("start-shelf-more");
  await expect(control).toHaveText("Show all 11");
  await expect(control).toHaveAttribute("aria-expanded", "false");
  // A key reaches it, and presses it.
  await control.focus();
  await page.keyboard.press("Enter");
  await expect(control).toHaveAttribute("aria-expanded", "true");
  await expect(games).toHaveCount(11);
  await control.scrollIntoViewIfNeeded();
  await shots(page, "narrow-all-900x862");
  await control.click();
  await expect(games).toHaveCount(2 * perRow);
});
