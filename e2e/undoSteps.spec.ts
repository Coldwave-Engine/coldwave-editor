/**
 * The game's undo stack from the keys and the title bar: a rename is the step Undo takes back
 * and Redo makes again, with the open tab following the file's name; and a decision about a
 * change is asked about first in the dock's passing line, from the keys wherever the window has
 * them.
 */
import type { Page } from "@playwright/test";
import { fileRow, fromMenu, openCode, shots } from "./codeFixture";
import { expect, stubDesktop, test } from "./fixtures";
import { stubGameFileDoor } from "./gameFilesFixture";
import { changeOnTrial, detectStudioProject, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);

const tabOf = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

test("a rename is the step Undo takes back from the keys, and Redo makes it again, the open tab following", async ({
  workbench: page,
}) => {
  await openCode(page);
  await stubGameFileDoor(page);
  const files = page.getByRole("listbox", { name: "The game's files" });
  const card = page.getByTestId("studio-file-card");
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });

  // A step before it, undone: Redo can make it again.
  const sound = await fileRow(page, "sounds/jump.wav", "sounds");
  await fromMenu(page, sound, "Remove from the game");
  await card.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(files.locator('[data-file="sounds/jump.wav"]')).toHaveCount(0);
  await undo.click();
  await expect(files.locator('[data-file="sounds/jump.wav"]')).toBeVisible();
  await expect(redo).toBeEnabled();
  await expect(undo).toBeDisabled();

  // The scene open in a tab, renamed: the rename is the step on top, and what Redo held is gone.
  const scene = await fileRow(page, "common.toml");
  await scene.click();
  await expect(tabOf(page, "common.toml")).toHaveAttribute("aria-selected", "true");
  await fromMenu(page, scene, "Rename…");
  const name = card.getByRole("textbox", { name: "Name" });
  await name.fill("shared.toml");
  await expect(card).toContainText("Can be taken back, byte for byte");
  await name.press("Enter");
  await expect(card).toHaveCount(0);
  await expect(tabOf(page, "shared.toml")).toHaveAttribute("aria-selected", "true");
  await expect(undo).toBeEnabled();
  await expect(undo).toHaveAttribute("title", "Undo  ⌘Z");
  await expect(redo).toBeDisabled();
  await expect(redo).toHaveAttribute("title", "Nothing to redo");
  await shots(page, "undo-after-rename");

  // ⌘Z over the game takes the rename back: the tab is the file's by its name again.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.getByRole("img", { name: "The game", exact: true }).hover();
  await page.keyboard.press("Meta+z");
  await expect(tabOf(page, "common.toml")).toHaveAttribute("aria-selected", "true");
  await expect(files.locator('[data-file="common.toml"]')).toBeVisible();
  await expect(files.locator('[data-file="shared.toml"]')).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  // ⌘⇧Z makes it again, and the tab follows.
  await page.keyboard.press("Meta+Shift+z");
  await expect(tabOf(page, "shared.toml")).toHaveAttribute("aria-selected", "true");
  await expect(files.locator('[data-file="shared.toml"]')).toBeVisible();
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
});

/** What the dock says and lets pass (passingNote.tsx), by its words. */
const passing = (page: Page, words: string) => page.locator("span[title]").filter({ hasText: words });

test("Undo and Redo of a decision ask in the dock's passing line, from the keys wherever the window has them", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect(picture).toHaveAttribute("data-step", "0");
  const trial = page.getByRole("group", { name: "A change on trial" });
  await changeOnTrial(page, ["demo.luau"]);
  await expect(trial).toContainText("1 change on trial");
  // Not this one, pressed with the pointer: the pointer stays on the conversation, off the game.
  await trial.getByRole("button", { name: "Not this one" }).click();
  await expect(trial).toHaveCount(0);
  expect(await page.evaluate(() => window.__studio.trialEnded)).toBe("putBack");

  // ⌘Z: the first press asks, in the dock's line, which decision it takes back and how.
  await page.keyboard.press("Meta+z");
  const asksUndo = passing(page, "Undo: put back demo.luau · press ⌘Z again");
  await expect(asksUndo).toBeVisible();
  await expect(asksUndo).toHaveAttribute("title", "demo.luau");
  await expect(trial).toHaveCount(0);
  // The second press does it, and the question is no longer said.
  await page.keyboard.press("Meta+z");
  await expect(trial).toContainText("1 change on trial");
  await expect(asksUndo).toHaveCount(0);

  // ⌘⇧Z the same, wherever the keys are (here on the conversation's button, off the game).
  await trial.getByRole("button", { name: "Keep", exact: true }).focus();
  await page.keyboard.press("Meta+Shift+z");
  const asksRedo = passing(page, "Redo: put back demo.luau · press ⇧⌘Z again");
  await expect(asksRedo).toBeVisible();
  await expect(trial).toContainText("1 change on trial");
  await page.keyboard.press("Meta+Shift+z");
  await expect(trial).toHaveCount(0);
  await expect(asksRedo).toHaveCount(0);

  await page.keyboard.press("Meta+z");
  await expect(asksUndo).toBeVisible();
  await shots(page, "undo-asks");

  // In Chinese the question is said in Chinese.
  await page.evaluate(async () => {
    const path = "/src/platform/i18n.ts";
    await (await import(/* @vite-ignore */ path)).setLocale("zh");
  });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.evaluate(async () => {
    const path = "/src/features/studio/trial.ts";
    (await import(/* @vite-ignore */ path)).useTrial.setState({ asking: null });
  });
  await page.keyboard.press("Meta+z");
  const asksZh = passing(page, "撤销：放回 demo.luau · 再按一次 ⌘Z");
  await expect(asksZh).toBeVisible();
  await shots(page, "undo-asks-zh");
  await page.evaluate(async () => {
    const path = "/src/platform/i18n.ts";
    await (await import(/* @vite-ignore */ path)).setLocale("en");
  });
});
