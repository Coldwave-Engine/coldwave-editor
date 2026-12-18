import { studioPicturesReady } from "./steadyFixture";
/**
 * Compare in a 3D game (depth frame 5, held to agents frame 2 as the 2D picture is): the
 * car game put on trial, Compare on, the kept game left of a line over the game's picture
 * and the game with the changes right of it, each side named at the line, the foot's chip.
 * The kept game is a second engine of the game as kept, which draws from the game's camera:
 * both sides are the game's camera's, so an eye of the editor's own goes back to the game's
 * camera when Compare starts, and the world round the game's picture (drawn from the game
 * on trial) is not drawn while the two are compared.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { openCarGame, PICTURE } from "./carFixture";
import { changeOnTrial, testLineSettled } from "./studioFixture";
import { stubTrialTexts } from "./trialFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');
const corner = (page: Page) => page.getByTestId("studio-picture-tag");

test("a 3D game on trial is compared on the game's camera: before left of the line, after right, each named, the foot's chip", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  // Looked at from above first: Compare takes the picture back to the game's camera.
  await page.getByRole("img", { name: "The game", exact: true }).locator("xpath=..").focus();
  await page.keyboard.press("7");
  await expect(corner(page)).toHaveAttribute("data-view", "top");
  // Let go of the game's keys so the change can show itself when its files are quiet.
  await conversation(page).getByRole("textbox", { name: "Message" }).click();

  await stubTrialTexts(page, {
    "road.toml": {
      kind: "changed",
      text: true,
      before: '[sun]\nLight = { kind = "sun", energy = 2 }\n',
      after: '[sun]\nLight = { kind = "sun", energy = 1.2 }\n',
      added: 1,
      removed: 1,
    },
  });
  await changeOnTrial(page, ["road.toml"]);
  const bar = conversation(page).getByRole("group", { name: "A change on trial" });
  await expect(bar).toContainText("1 change on trial");
  const compare = bar.getByRole("button", { name: "Compare" });
  const before = page.getByTestId("studio-before");
  // A click after an isVisible probe could turn the automatic comparison back off.
  await expect(before).toBeVisible();
  await expect(compare).toHaveAttribute("aria-pressed", "true");

  // Both sides are the game's camera's: the corner says so, and the editor's eye was let go.
  await expect(corner(page)).toHaveAttribute("data-view", "game");
  await expect(corner(page)).toHaveText("The game's camera · 60°");
  expect((await ipcCalls(page, "engine_eye")).at(-1)!.eye).toBeNull();
  // The game's own picture, at its shape; nothing drawn round it from the game on trial.
  const picture = (await page.getByRole("img", { name: "The game", exact: true }).boundingBox())!;
  expect(picture.width / picture.height).toBeCloseTo(PICTURE.width / PICTURE.height, 2);
  await expect(page.getByTestId("studio-game-surround")).toHaveCount(0);

  // The line, each side named at it, and the foot's chip: as the 2D picture's.
  const stage = page.locator("[data-stage]");
  await expect(stage.getByRole("slider", { name: "Divider between before and after" })).toBeVisible();
  await expect(stage.locator('[data-side="before"]')).toHaveText("Beforethe run as kept");
  await expect(stage.locator('[data-side="after"]')).toHaveText("Afterwith the changes on trial");
  await expect(page.getByTestId("studio-compare-tag")).toHaveText(
    /^Before \| Afterstep \d+ · drag the line · hold\\for before everywhere$/,
  );
  // The kept game's picture fills the before side over the game's own.
  const kept = (await before.boundingBox())!;
  expect(Math.abs(kept.x - picture.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(kept.height - picture.height)).toBeLessThanOrEqual(1);
  await shoot(page, "compare-3d");

  // Compare off: the world round the game's picture again.
  await compare.click();
  await expect(before).toHaveCount(0);
  await expect(page.getByTestId("studio-game-surround")).toBeVisible();
});
