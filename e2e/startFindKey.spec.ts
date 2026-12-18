/**
 * The start screen's find: ⌘K and its bar's field open the same list under the field (your
 * games, the finished games, a start's few actions), a query narrows it, and ↵ runs the row in
 * front as the landing's own control for it does. With STUDIO_SHOTS set, pictures of it, dark and light.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { GAMES, stubHome, theme } from "./homeFixture";

const SHOTS = process.env.STUDIO_SHOTS;

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
  await theme(page, "dark");
}

test.use({ viewport: { width: 1442, height: 862 } });

test("⌘K on the start screen opens its find under the field; a query narrows it and ↵ runs the row", async ({
  workbench: page,
}) => {
  await stubHome(page);
  await expect(page.getByTestId("start-landing")).toBeVisible();
  const find = page.getByRole("dialog", { name: "Find", exact: true });
  const field = page.getByRole("button", { name: "Find a game, a template or an action" });
  await expect(find).toBeHidden();

  await page.keyboard.press("Meta+k");
  await expect(find).toBeVisible();
  // Upstream's search, with its code tabs, is not what opens.
  await expect(page.getByRole("dialog", { name: "Search Everywhere" })).toBeHidden();
  const query = page.getByRole("combobox", { name: "Find a game, a template or an action" });
  await expect(query).toBeFocused();
  const groups = find.getByRole("group");
  await expect(groups).toHaveCount(3);
  expect(await groups.evaluateAll((all) => all.map((g) => g.getAttribute("aria-label")))).toEqual([
    "Your games",
    "Finished games",
    "Actions",
  ]);
  // It hangs under the field, centred on it.
  const [box, under] = [(await field.boundingBox())!, (await find.boundingBox())!];
  expect(under.y).toBeGreaterThan(box.y + box.height);
  expect(Math.abs(under.x + under.width / 2 - (box.x + box.width / 2))).toBeLessThan(1);
  await shots(page, "start-find");

  // Your brickyard by its name, then the brick breaker by its line.
  await query.fill("brick");
  await expect(find.getByRole("option")).toHaveCount(2);
  await expect(find.getByRole("option", { selected: true })).toContainText("brickyard");
  await expect(find.getByRole("option").nth(1)).toContainText("Breaker");
  await shots(page, "start-find-query");
  await page.keyboard.press("Enter");
  await expect(find).toBeHidden();
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: `${GAMES}/brickyard` }]);
});

test("the field opens the same find, and Escape or ⌘K again shuts it", async ({ workbench: page }) => {
  await stubHome(page);
  const find = page.getByRole("dialog", { name: "Find", exact: true });
  await page.getByRole("button", { name: "Find a game, a template or an action" }).click();
  await expect(find).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(find).toBeHidden();
  await page.keyboard.press("Meta+k");
  await expect(find).toBeVisible();
  await page.keyboard.press("Meta+k");
  await expect(find).toBeHidden();
  await page.keyboard.press("Meta+k");
  // The actions that open a find are not among its answers: run from it, they would only open it again.
  await page.getByRole("combobox", { name: "Find a game, a template or an action" }).fill("find");
  await expect(find.getByRole("option", { name: /Find a game, a template or an action|Find anything/ })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Find a game, a template or an action" }).fill("qqq");
  await expect(find.getByText("Nothing is called “qqq”.")).toBeVisible();
});
