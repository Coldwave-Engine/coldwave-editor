/**
 * The engine inside the app is damaged (the editor's frames, "Never a dead end"): the start
 * screen says so in one sentence where a game would be, your games still listed with their
 * pictures, the engine's numbers small under the presses; Repair says why it cannot fetch the
 * engine yet, and choosing another engine is the way on. The host's check is
 * crates/ide-engine/src/integrity.rs; here engine_status answers as it does for a damaged engine.
 */
import { expect, picturesReady, test } from "./fixtures";
import { stubHome, theme } from "./homeFixture";

const SHOTS = process.env.HOME_SHOTS;

test("a damaged engine is one sentence and the way on, with your games still there", async ({ workbench: page }) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubHome(page, { damaged: true });
  const land = page.getByTestId("start-landing");
  await expect(land).toBeVisible();
  const said = land.getByTestId("start-damaged");
  await expect(said).toContainText("The engine inside the app is damaged.");
  await expect(said).toContainText("One of its files does not match its number, so no game can run.");
  // The numbers, small: the engine's revision, the file, the first eight digits of each.
  await expect(land.getByTestId("start-damage-numbers")).toHaveText(
    "engine r289 · players/web/gpu/coldwave.wasm · 7a41f0c2 expected, 3c0e9d17 found",
  );
  // Repair cannot fetch the engine yet, and says why; choosing an engine is the press that works.
  const repair = land.getByTestId("start-repair");
  await expect(repair).toBeDisabled();
  await expect(repair).toHaveAttribute(
    "title",
    "Repair fetches the engine again, and where it is fetched from is not set yet",
  );
  await expect(said.getByRole("button", { name: "Choose the engine…" })).toBeEnabled();
  // Your games are still listed, and no game is offered to open.
  await expect(page.getByRole("option", { name: "lantern-run" })).toBeVisible();
  await expect(page.getByTestId("start-continue")).toHaveCount(0);
  await expect(land.getByText("The engine is damaged")).toBeVisible();
  for (const mode of ["dark", "light"] as const) {
    await theme(page, mode);
    if (SHOTS) await picturesReady(page.locator("body"), "the landing's pictures");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-m6-damaged-${mode}.png`, animations: "disabled" });
  }
});
