/**
 * The editor's own source control dialogs (Push, Update), opened in a game, wear the kit: the
 * filled button and the check in ink and not in red, a pressed tool with no fill, the kit's
 * surface and type. In a folder that is not a game they are the editor's own, untouched. These
 * tests check what is ours (the game's layout mark and the kit's look), never upstream's own look.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import { openRepositoryDialog, stubGameRepository } from "./gameRepo";

/** The kit's colour `name` as the page computes it. */
const kit = (page: Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${n})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);

/** The window's mark of a game's layout, which the kit's look of upstream's dialogs hangs on (kit.css). */
const gameLayout = (page: Page) => page.locator("html[data-studio-layout]");

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await stubGameRepository(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

test("in a game, Push has an ink Push button and check, a quiet folder button, the kit's surface and type", async ({
  workbench: page,
}) => {
  await openGame(page);
  await openRepositoryDialog(page, "showPushDialog");
  const dialog = page.getByRole("dialog", { name: "Push Commits to origin/main" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("main.luau")).toBeVisible();
  await expect(gameLayout(page)).toHaveCount(1);
  const ink = await kit(page, "--ink");
  const ink3 = await kit(page, "--ink3");
  const s1 = await kit(page, "--s1");
  const s2 = await kit(page, "--s2");
  await expect(dialog).toHaveCSS("background-color", s2);
  await expect(dialog).toHaveCSS("font-size", "12px");
  await expect(dialog.locator("[data-dialog-titlebar]")).toHaveCSS("color", ink);
  // The primary button: the kit's filled one.
  const push = dialog.getByRole("button", { name: "Push", exact: true });
  await expect(push).toBeEnabled();
  await expect(push).toHaveCSS("background-color", ink);
  await expect(push).toHaveCSS("color", s1);
  // A checked box is the kit's check.
  const hooks = dialog.getByRole("checkbox", { name: "Run Git hooks" });
  await expect(hooks).toBeChecked();
  await expect(hooks.locator("xpath=following-sibling::span[1]")).toHaveCSS("background-color", ink);
  // The pressed tool over the file list: a mark in the third ink, nothing filled behind it.
  const pressed = dialog.locator('button[aria-pressed="true"]');
  await expect(pressed).toHaveCount(1);
  await expect(pressed).toHaveCSS("color", ink3);
  await expect(pressed).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  // Escape closes it.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("in a game, Update's button is in ink", async ({ workbench: page }) => {
  await openGame(page);
  await openRepositoryDialog(page, "showUpdateDialog");
  const dialog = page.getByRole("dialog", { name: "Update Project" });
  await expect(dialog).toBeVisible();
  await expect(gameLayout(page)).toHaveCount(1);
  await expect(dialog.locator("[data-dialog-default]")).toHaveCSS("background-color", await kit(page, "--ink"));
});

test("in a folder that is not a game, Push is the editor's own: no game layout, and a button that is not ink", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubGameRepository(page);
  await openRepositoryDialog(page, "showPushDialog");
  const dialog = page.getByRole("dialog", { name: "Push Commits to origin/main" });
  await expect(dialog).toBeVisible();
  await expect(gameLayout(page)).toHaveCount(0);
  const push = dialog.getByRole("button", { name: "Push", exact: true });
  await expect(push).toBeEnabled();
  await expect(push).not.toHaveCSS("background-color", await kit(page, "--ink"));
  await expect(dialog).not.toHaveCSS("font-size", "12px");
});
