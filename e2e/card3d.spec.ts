/**
 * The card in the picture of a picked 3D thing (D10): its place as the docked Inspector says
 * it, Position X, Y and Z, Turn and Size, never a flat card of X and Y.
 */
import { expect, test } from "./fixtures";
import { idOf, openCarGame } from "./carFixture";

test.use({ viewport: { width: 1442, height: 862 } });

test("a 3D thing's card says its Position in three, its Turn and its Size", async ({ workbench: page }) => {
  await openCarGame(page);
  await page.evaluate(async (pick) => {
    const contributions = "/src/workbench/contributions.ts";
    (await import(/* @vite-ignore */ contributions)).toolWindowService().hide("studio.inspector");
    const actions = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ actions)).executeAction("studio.selectEntity", pick);
  }, idOf("xgate"));
  const card = page.getByTestId("studio-card");
  // Where the card stands follows the thing in the picture; what it says is what is checked here.
  await expect(card).toBeAttached();
  const place = card.getByTestId("studio-card-place3d");
  for (const name of ["Position", "Turn", "Size"])
    await expect(place.getByText(name, { exact: true }).locator("xpath=ancestor::div[1]").locator("input")).toHaveCount(
      3,
    );
  // One X: no flat X and Y beside the three.
  await expect(card.locator('input[aria-label="Transform x"]')).toHaveCount(1);
  await expect(card.locator('input[aria-label="Transform z"]')).toHaveCount(1);
});
