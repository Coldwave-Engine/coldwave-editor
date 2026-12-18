/** The project's sound table follows the game card's existing read-only tables and Code links. */
import { mkdirSync } from "node:fs";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.use({ viewport: { width: 1442, height: 862 } });
const SHOTS = process.env.STUDIO_SHOTS;

test("sound distances show only written values and open their project table in Code", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    game.files[`${game.root}/game.toml`] += "\n[sound]\nnear = 1.25\nfar = 12\n";
  });
  await detectStudioProject(page);
  const card = page.getByTestId("studio-game-card");
  const sound = card.getByRole("group", { name: "Sound", exact: true });
  await sound.getByRole("button", { name: "Sound", exact: true }).click();
  await expect(sound.getByText("1.25 m", { exact: true })).toBeVisible();
  await expect(sound.getByText("12 m", { exact: true })).toBeVisible();
  await expect(sound.getByText("Full within", { exact: true })).toBeVisible();
  await expect(sound.getByText("Silent past", { exact: true })).toBeVisible();
  await expect(sound.getByRole("textbox")).toHaveCount(0);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await testLineSettled(page);
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.screenshot({ path: `${SHOTS}/game-sound-${theme}.png`, animations: "disabled" });
    }
  }
  await sound.getByRole("button", { name: /^game\.toml:\d+$/ }).click();
  await expect
    .poll(async () => (await ipcCalls(page, "fs_read_text")).some((c) => String(c.path).endsWith("/game.toml")))
    .toBe(true);
  // The project source opens as it does for Physics, so near/far can be edited there.
  await expect(
    page.getByRole("tablist", { name: "Views of the game" }).getByRole("tab", { name: "Code" }),
  ).toHaveAttribute("aria-selected", "true");
});
