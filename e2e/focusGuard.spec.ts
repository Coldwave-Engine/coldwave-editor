/** The keys' guard: focus is never handed back and forth between two places of the side windows. */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

const run = (page: Page, id: string) =>
  page.evaluate(async (id) => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction(id);
  }, id);

test("the conversation asked for from a button of the dock takes the window without an error, and the focus is let go", async ({
  workbench: page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.holdAt(18, 257, "player"));
  await expect(page.getByRole("region", { name: "Stopped" })).toBeVisible();

  // The person's own press in the dock: the focus on its Stopped tab is theirs.
  const tab = page.locator("footer").getByRole("button", { name: "Stopped", exact: true });
  await tab.click();
  await expect(tab).toBeFocused();
  // The conversation takes the window by the action (as the palette and the menu run it): the
  // button is hidden with the dock, so nothing can take the focus back. The window and its
  // composer both reach for it, and it is let go: no caret where the person did not go.
  const nowhere = () => page.evaluate(() => document.activeElement === document.body);
  const text = page.locator('[data-toolwindow="agents"]').getByRole("textbox", { name: "Message" });
  await run(page, "studio.layout.focus");
  await expect(page.getByRole("tab", { name: "Game", exact: true })).toHaveAttribute("aria-selected", "false");
  await expect.poll(async () => (await text.boundingBox())?.width ?? 0).toBeGreaterThan(400);
  await expect.poll(nowhere).toBe(true);
  // Given back, the game's window is as it was and the composer still has not taken the keys.
  await run(page, "studio.layout.focus");
  await expect(page.getByRole("tab", { name: "Game", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(tab).toBeVisible();
  await expect.poll(nowhere).toBe(true);
  expect(errors.filter((text) => /Maximum call stack/.test(text))).toEqual([]);
});

test("a number being typed over in the Inspector stays open when the conversation comes up late and reaches for the keys", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    game.files[`${game.root}/game.toml`] =
      'name = "First 2D"\nscene = "demo.toml"\nscripts = ["demo.luau"]\n\n[tuning]\njump = { value = 280, min = 100, max = 500, step = 20 }\n';
    game.tuning = [{ name: "jump", value: 280, default: 280, min: 100, max: 500, step: 20 }];
  });
  await detectStudioProject(page);
  const row = page.locator('section[aria-label="Inspector"]').locator('[data-tuning="jump"]');
  await row.getByRole("spinbutton", { name: "tuning.jump" }).click();
  const typed = row.getByRole("textbox", { name: "tuning.jump" });
  await expect(typed).toBeFocused();
  await page.keyboard.type("30");
  // The composer takes the focus whenever it is shown (upstream's), here as late as a busy
  // machine brings it: the guard hands the keys back, and the field is as the person left it,
  // its caret after what they typed. Nothing was set for them.
  await page
    .locator('[data-toolwindow="agents"]')
    .getByRole("textbox", { name: "Message" })
    .evaluate((el: HTMLElement) => el.focus());
  await expect(typed).toBeFocused();
  await expect(typed).toHaveValue("30");
  expect(await ipcCalls(page, "engine_tuning_set")).toHaveLength(0);
  await page.keyboard.type("0");
  await page.keyboard.press("Enter");
  await expect(row.getByRole("spinbutton", { name: "tuning.jump" })).toHaveText("300");
  expect((await ipcCalls(page, "engine_tuning_set")).map((c) => [c.name, c.value])).toEqual([["jump", 300]]);
});

test("a part's value being typed in the Inspector is not sent when the conversation comes up late and reaches for the keys", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.selectEntity", "e3.0");
  });
  const x = page
    .locator('section[aria-label="Inspector"]')
    .getByRole("region", { name: "Transform" })
    .getByRole("textbox", { name: "Transform x" });
  await x.click();
  await x.fill("14");
  const before = (await ipcCalls(page, "engine_set")).length;
  // The composer reaches for the focus as it does when it is shown; the guard hands the keys back.
  await page
    .locator('[data-toolwindow="agents"]')
    .getByRole("textbox", { name: "Message" })
    .evaluate((el: HTMLElement) => el.focus());
  await expect(x).toBeFocused();
  await expect(x).toHaveValue("14");
  // Nothing half-typed went to the engine, and the person goes on typing where they were.
  await page.waitForTimeout(300);
  expect((await ipcCalls(page, "engine_set")).length).toBe(before);
  await page.keyboard.type("0");
  await expect(x).toHaveValue("140");
  await x.press("Enter");
  await expect.poll(async () => (await ipcCalls(page, "engine_set")).length).toBe(before + 1);
});
