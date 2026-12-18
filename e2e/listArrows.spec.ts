/**
 * The arrows in Things: they move the list's selection to the next or previous thing and
 * never move the picked thing, even with the pointer over the game. Nothing is written.
 */
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

test("Up and Down in Things move the list's selection, never the picked thing", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const tree = page.getByRole("listbox", { name: "Things" });
  const rows = tree.locator("[data-thing]");
  await expect(rows.nth(2)).toBeVisible();
  const ids = await rows.evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.thing!));
  await rows.nth(0).click();
  await expect(rows.nth(0)).toHaveAttribute("aria-selected", "true");
  // The pointer over the game, as a person reaching for the list with the keys would leave it.
  const picture = page.getByRole("img", { name: "The game", exact: true });
  const box = (await picture.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await rows.nth(0).focus();
  const sets = (await ipcCalls(page, "engine_set")).length;
  await page.keyboard.press("ArrowDown");
  await expect(tree.locator(`[data-thing="${ids[1]}"]`)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(tree.locator(`[data-thing="${ids[2]}"]`)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await expect(tree.locator(`[data-thing="${ids[1]}"]`)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowLeft");
  // No thing moved, and nothing was kept in the scene's file.
  expect((await ipcCalls(page, "engine_set")).length).toBe(sets);
  expect(await ipcCalls(page, "engine_keep_value")).toEqual([]);
});
