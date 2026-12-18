/**
 * A 3D game that binds no actions: its picture still takes the
 * keys of the picture itself, the views 7, 1, 3, 5 and 0 and the tools' letters, as a game with
 * actions does while it is paused.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { openCarGame } from "./carFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const game = (page: Page) => page.getByRole("img", { name: "The game", exact: true });
const corner = (page: Page) => page.getByTestId("studio-picture-tag");
const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "Tools", exact: true }).getByRole("button", { name, exact: true });

test("a 3D game with no actions takes the views' keys and the tools' letters on its picture", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car", noActions: true });
  await expect(page.getByTestId("studio-keyboard-unavailable")).toHaveText("This game has no keys to play with");
  const picture = game(page).locator("xpath=..");
  await expect(picture).toHaveAttribute("tabindex", "0");
  await picture.focus();
  await expect(picture).toBeFocused();
  await page.keyboard.press("7");
  await expect(corner(page)).toHaveAttribute("data-view", "top");
  await page.keyboard.press("1");
  await expect(corner(page)).toHaveAttribute("data-view", "front");
  await page.keyboard.press("0");
  await expect(corner(page)).toHaveText("The game's camera · 60°");
  await page.keyboard.press("t");
  await expect(tool(page, "Turn")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("s");
  await expect(tool(page, "Size")).toHaveAttribute("aria-pressed", "true");
  // Nothing to play: the picture never says the keys go to the game.
  await expect(page.getByText("Keys go to the game · Esc gives them back")).toHaveCount(0);
});
