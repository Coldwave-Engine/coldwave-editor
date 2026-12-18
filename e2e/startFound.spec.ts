/**
 * The start screen as a person first meets it (no games opened here yet, no coding agent), with
 * games on disk the editor never opened: the composer in the panel at the right, the full height,
 * where a game's conversation stands; the finished game playing with its words under its picture,
 * never over the game's own score, the finished games under it; and your games
 * found where they are (~/Documents/github, ~/Developer, ~/Desktop) by the engine door's rule,
 * each with its name, folder, when it changed and its picture when it has one. With START_SHOTS
 * naming a folder, it shoots the screen at the sizes people use, dark, and light at 1440.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, picturesReady, test } from "./fixtures";
import { HOME, stubHome, theme } from "./homeFixture";
import { FOUND, FOUND_NOW } from "./foundFixture";

const SHOTS = process.env.START_SHOTS;

async function firstRun(page: Page, size: { width: number; height: number }) {
  await page.clock.setFixedTime(new Date(FOUND_NOW));
  await page.setViewportSize(size);
  await stubHome(page, { place: "panel", noGames: true, noAgent: true, found: FOUND });
  const land = page.getByTestId("start-landing");
  await expect(land).toBeVisible();
  return land;
}

const found = (page: Page) => page.getByRole("listbox", { name: "Your games" }).getByRole("option");

test("your games are found where they are, by the engine's rule, and open from their cards", async ({
  workbench: page,
}) => {
  await firstRun(page, { width: 1440, height: 900 });
  await expect(page.getByTestId("start-found")).toHaveText("6 found on this computer");
  // The newest first: a title from the project file, else the folder's name.
  await expect(found(page).locator("b")).toHaveText([
    "Lantern Hall",
    "Tide Pool",
    "Harbor",
    "Orbit",
    "moth",
    "lantern-jam",
  ]);
  // Its folder, and when its project file changed.
  const held = page.getByRole("option", { name: "Lantern Hall" });
  await expect(held).toContainText("~/Documents/github/lantern-hall");
  await expect(page.getByRole("option", { name: "Harbor" })).toContainText("~/Documents/github/harbor-world/harbor");
  // A picture: the icon its project names, or the one the editor kept; else its first letter in the well.
  await expect(held.getByTestId("start-picture")).toBeVisible();
  await expect(page.getByRole("option", { name: "lantern-jam" }).getByTestId("start-picture")).toBeVisible();
  await expect(page.getByRole("option", { name: "Harbor" }).getByTestId("start-picture")).toHaveCount(0);
  await expect(page.getByRole("option", { name: "Harbor" }).locator("[data-well] i")).toHaveText("H");
  // Never a scene file, a site's TOML, a game deeper than three levels, or what a tool or a download fills.
  for (const not of ["web-site", "deep", "Home"]) await expect(page.getByRole("option", { name: not })).toHaveCount(0);
  const asked = (await ipcCalls(page, "engine_project_files")).map((c) => String(c.path));
  const listed = (await ipcCalls(page, "fs_read_dir")).map((c) => String(c.path));
  for (const path of [...asked, ...listed])
    expect(path).not.toMatch(/node_modules|\/\.cache|\/Library|\/Music|deep\/a\/b/);
  // Only the editor's own reads of the disk: nothing is sent anywhere.
  const sent = await page.evaluate(() => window.__ipc.calls.map((c) => c.cmd));
  expect(sent.filter((cmd) => /http|fetch|net|upload|telemetry/i.test(cmd))).toEqual([]);
  // A card opens its game.
  await held.click();
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: `${HOME}/Documents/github/lantern-hall` }]);
});

test("Look again walks the places again, and what was found is kept for the next run", async ({ workbench: page }) => {
  await firstRun(page, { width: 1440, height: 900 });
  await expect(found(page)).toHaveCount(6);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("coldwave.start.found") ?? "null"));
  expect(kept.games).toHaveLength(6);
  const before = (await ipcCalls(page, "engine_project_files")).length;
  const look = page.getByTestId("start-look");
  await expect(look).toHaveAttribute("title", /~\/Documents\/github.*on this computer only/);
  await look.click();
  await expect.poll(async () => (await ipcCalls(page, "engine_project_files")).length).toBeGreaterThan(before);
  await expect(look).toHaveText("Look again");
  await expect(found(page)).toHaveCount(6);
});

for (const size of [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 900, height: 862 },
]) {
  test(`at ${size.width} by ${size.height}: say the game you want in the panel at the right; the finished game, its kin and your games at the left`, async ({
    workbench: page,
  }) => {
    const land = await firstRun(page, size);
    await expect(found(page)).toHaveCount(6);
    const box = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!;
    // The panel at the right, the full height over the dock, as wide as a game's conversation.
    const panel = await box(land.getByTestId("start-ask"));
    const want = size.width >= 1860 ? 420 : size.width <= 1200 ? 320 : 340;
    expect(Math.round(panel.width)).toBe(want);
    expect(Math.round(panel.x + panel.width)).toBe(size.width);
    expect(panel.y).toBeLessThan(40);
    expect(Math.round(panel.y + panel.height)).toBe(size.height - 28);
    await expect(land.getByTestId("start-ask").getByRole("heading", { name: "Say the game you want" })).toBeVisible();
    // Its well at its foot, as a conversation's composer, 10 in from the panel's edges.
    const composer = await box(land.getByTestId("start-composer"));
    expect(Math.round(panel.y + panel.height - (composer.y + composer.height))).toBe(10);
    expect(Math.round(composer.x - panel.x)).toBe(11);
    // Left of it: the stage, the finished games under it, your games under them.
    const stage = await box(page.getByTestId("start-play"));
    const list = await box(page.getByRole("listbox", { name: "Finished games to start from" }));
    const yours = await box(page.getByRole("listbox", { name: "Your games" }));
    expect(stage.x + stage.width).toBeLessThan(panel.x);
    expect(list.x + list.width).toBeLessThan(panel.x);
    expect(list.y).toBeGreaterThan(stage.y + stage.height);
    expect(yours.y).toBeGreaterThan(list.y + list.height);
    // No coding agent: said in the composer's own row, with the way to set one up.
    const none = land.getByTestId("start-composer").getByTestId("start-no-agent");
    await expect(none).toContainText("No coding agent is set up");
    await expect(none.getByRole("button", { name: "Set one up…" })).toBeVisible();
    // The words of what plays stand under the picture, never on it.
    const caption = await box(page.getByTestId("start-caption"));
    expect(caption.y).toBeGreaterThanOrEqual(stage.y + stage.height);
    await expect(page.getByTestId("start-play").getByText("plays here; nothing is made yet")).toHaveCount(0);
    // A row of your games is whole in the window, and nothing is wider than it.
    if (size.width > 1200 && size.height >= 900) {
      const card = await box(found(page).first());
      expect(card.y + card.height).toBeLessThanOrEqual(size.height - 28);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    for (const mode of size.width === 1440 ? (["dark", "light"] as const) : (["dark"] as const)) {
      await theme(page, mode);
      await picturesReady(page.locator("body"), "the start screen's pictures");
      await page.screenshot({
        path: `${SHOTS}/start-A-panel-${size.width}x${size.height}-${mode}.png`,
        animations: "disabled",
      });
    }
  });
}
