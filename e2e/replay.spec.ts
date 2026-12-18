/** Playing on from a moment gone back to: the rail reaches the run kept's end while the game
 *  plays along it, and once a key ends the run, where the game stands. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

/** Set to a folder to save the screenshots of both themes there. */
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

async function openGame(page: Page) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
}

test("played on from a moment gone back to, the rail reaches the run kept's end, and a key ends it", async ({
  workbench: page,
}) => {
  await openGame(page);
  // A key cuts the run kept at the step the game stands at, as the door does.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const setInput = h.engine_set_input!;
    h.engine_set_input = (args) => {
      window.__studio.played = window.__studio.step;
      return setInput(args);
    };
  });
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(241));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.seek", 96);
  });
  const rail = page.getByRole("slider", { name: "Moment of the game" });
  await expect(rail).toHaveAttribute("aria-valuemax", "241");
  // Played along the run kept: its end stays the rail's, and the playhead never passes it.
  await game.getByRole("button", { name: "Play", exact: true }).click();
  for (const step of [120, 151, 216]) {
    await page.evaluate((step) => window.__studio.frame(step), step);
    await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", String(step));
    await expect(rail).toHaveAttribute("aria-valuemax", "241");
  }
  await shots(page, "replay-end");
  // A key: the run is new from here; the rail reaches where the game stands.
  await page.getByLabel("The game: focus it to play with the keyboard").focus();
  await page.keyboard.down("Space");
  await expect.poll(() => ipcCalls(page, "engine_set_input")).not.toHaveLength(0);
  await page.keyboard.up("Space");
  await page.evaluate(() => window.__studio.frame(220));
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "220");
  const max = Number(await rail.getAttribute("aria-valuemax"));
  const now = Number(await rail.getAttribute("aria-valuenow"));
  expect(max).toBeGreaterThanOrEqual(now);
  expect(max).toBeLessThan(241);
});
