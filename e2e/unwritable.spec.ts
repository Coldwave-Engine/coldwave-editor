/**
 * A game in a folder that cannot be written (a copy made read-only): it opens and plays like
 * any game, the dock says once that the folder cannot be written, and a value set in the card
 * is refused by the host in words: the dock says it calmly, and the field and the running game
 * go back to what the file holds.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;
/** The host's words for a write into such a folder (ops/engine/unwritable.rs). */
const REFUSED = "Not written: the folder cannot be written.";

async function openLockedGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((refused) => {
    const h = window.__ipc.handlers;
    h.engine_folder_writes = () => false;
    h.engine_keep_value = () => {
      throw { kind: "permissionDenied", message: refused };
    };
  }, REFUSED);
  await detectStudioProject(page);
  const inspector = page.locator('[data-toolwindow="studio.inspector"]');
  await expect(inspector).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/workbench/contributions.ts";
    (await import(/* @vite-ignore */ path)).toolWindowService().hide("studio.inspector");
  });
  await expect(inspector).toBeHidden();
}

test("a game whose folder cannot be written says so once, and a value it cannot write goes back to the file's", async ({
  workbench: page,
}) => {
  await openLockedGame(page);
  const surface = page.getByTestId("studio-surface");
  // Said once, as the game opens, in the dock's line; nothing over the corner.
  await expect(
    surface.getByText("This folder cannot be written: the game plays, and changes are not kept"),
  ).toBeVisible();
  await expect.poll(() => ipcCalls(page, "engine_folder_writes").then((c) => c.length)).toBe(1);
  await expect(page.getByRole("alert")).toHaveCount(0);

  // The game plays as any: the player is picked and its x set in the card.
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  await page.mouse.click(box.x + (120 / 960) * box.width, box.y + (1 - 118 / 540) * box.height);
  const card = page.getByTestId("studio-card");
  const x = card.getByRole("textbox", { name: "Transform x" });
  await expect(x).toHaveValue("120.0");
  await x.fill("150");
  await x.press("Enter");
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({ component: "Transform", field: "x", value: { value: 150 } });
  // The host refuses the write: the dock says so in the editor's words, the host's behind them.
  await expect.poll(() => ipcCalls(page, "engine_keep_value").then((c) => c.length)).toBe(1);
  const said = surface.getByRole("status").filter({ hasText: "Not written: the folder cannot be written" });
  await expect(said).toBeVisible();
  await expect(said).toHaveAttribute("title", REFUSED);
  // The field and the running game hold what the file holds again; nothing is marked as set.
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({ component: "Transform", field: "x", value: { value: 120 } });
  await expect(x).toHaveValue("120.0");
  await expect(page.locator("[data-set]")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  // Typed again, the same value is asked again (and refused again): the field never keeps it.
  await x.fill("150");
  await x.press("Enter");
  await expect.poll(() => ipcCalls(page, "engine_keep_value").then((c) => c.length)).toBe(2);
  await expect(x).toHaveValue("120.0");
  if (!SHOTS) return;
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.setViewportSize({ width: 1442, height: 862 });
    await page.screenshot({ path: `${SHOTS}/not-written-${theme}.png`, animations: "disabled" });
  }
});
