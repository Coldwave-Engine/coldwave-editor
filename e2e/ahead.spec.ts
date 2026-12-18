/** The lanes past a moment gone back to: the same run's events and step costs stay drawn to
 *  the run kept's end, and go the moment the run changes (a key, a script saved). */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, saveStudioFile, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [mode, label] of [
    ["dark", "dusk"],
    ["light", "dawn"],
  ] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${label}.png`, animations: "disabled" });
  }
}

const seek = (page: Page, step: number) =>
  page.evaluate(async (step) => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.seek", step);
  }, step);

/** How far right the Step cost lane draws, as a share of the lane. */
async function costReach(lane: Locator): Promise<number> {
  const box = (await lane.boundingBox())!;
  // The bars (calm, busy and spike), not the line across the whole lane.
  const bars = lane.locator('path[class*="costCalm"], path[class*="costBusy"], path[class*="costSpike"]');
  const right = await bars.evaluateAll((paths) =>
    Math.max(0, ...paths.map((p) => (p.getAttribute("d") ? p.getBoundingClientRect().right : 0))),
  );
  return (right - box.x) / box.width;
}

async function playedTo(page: Page, step: number) {
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate((step) => window.__studio.frame(step), step);
  await game.getByRole("button", { name: "Pause", exact: true }).click();
}

test("gone back in a run kept, the lanes ahead stay drawn to its end until the run changes", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    window.__studio.events = [30, 150, 200].map((step) => ({ step, name: "serve", entity: "ball", other: null }));
    // A key cuts the run kept at the step the game stands at, as the door does.
    const h = window.__ipc.handlers;
    const setInput = h.engine_set_input!;
    h.engine_set_input = (args) => {
      window.__studio.played = window.__studio.step;
      return setInput(args);
    };
  });
  await detectStudioProject(page);
  await playedTo(page, 241);
  const events = page.getByRole("group", { name: "Events" });
  const costs = page.getByRole("group", { name: "Step cost" });
  await expect(events.getByRole("button")).toHaveCount(3);
  const whole = await costReach(costs);

  // Gone back to 96: the engine forgets what came after, the lanes keep the same run's.
  await seek(page, 96);
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "96");
  await expect(events.getByRole("button")).toHaveCount(3);
  await expect.poll(() => costReach(costs)).toBeGreaterThan(whole - 0.02);
  await shots(page, "lanes-ahead");

  // A key: the run is new from here; what was kept ahead goes before the next picture.
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByLabel("The game: focus it to play with the keyboard").focus();
  await page.keyboard.down("Space");
  await expect.poll(() => ipcCalls(page, "engine_set_input")).not.toHaveLength(0);
  await page.keyboard.up("Space");
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__studio.frame(110));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(events.getByRole("button")).toHaveCount(1);
  await expect.poll(() => costReach(costs)).toBeLessThan(whole - 0.05);

  // Played to 241 again, gone back, and a script saved there: a new run, the lanes end with it.
  await playedTo(page, 241);
  await seek(page, 96);
  await expect(events.getByRole("button")).toHaveCount(3);
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 260\n");
  await expect.poll(() => ipcCalls(page, "engine_reload")).toHaveLength(1);
  await expect(events.getByRole("button")).toHaveCount(1);
});
