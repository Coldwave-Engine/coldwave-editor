/** The keys list over the game ("Show the keys", ?): the keys of the place in front, as a person reads them. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
}

async function shots(page: Page, name: string) {
  const dir = process.env.STUDIO_SHOTS;
  if (!dir) return;
  await testLineSettled(page);
  mkdirSync(dir, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${dir}/${name}-${theme}.png`, animations: "disabled" });
  }
}

test("the keys of the game: each action offered here by its sentence, its keys in caps, a field to find one, no ids", async ({
  workbench: page,
}) => {
  await openGame(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  // The keys are asked for with ? over the game (or Show the keys in the command search); the dock line has no button for them.
  await expect(page.getByRole("button", { name: "Keys of the editor", exact: true })).toHaveCount(0);
  // A key the person rebound is the one the list shows. The picture's switches have no key of
  // their own: two are given one here, two are not.
  await page.evaluate(async () => {
    const path = "/src/platform/keymap.ts";
    (await import(/* @vite-ignore */ path)).useKeymap.setState({
      overrides: {
        "studio.game.stepBack": ["Shift+B"],
        "studio.view.snap": ["Alt+Shift+S"],
        "studio.view.camera": ["Alt+Shift+C"],
      },
    });
  });
  await page.getByRole("img", { name: "The game", exact: true }).hover();
  await page.keyboard.press("Shift+Slash");
  const list = page.getByRole("region", { name: "Keys of the editor" });
  const row = (id: string) => list.locator(`tr[data-action="${id}"]`);
  await expect(row("studio.game.playPause")).toContainText("Play or pause the game");
  await expect(row("studio.game.playPause")).toContainText("Space");
  await expect(row("studio.game.stepBack")).toContainText("⇧B");
  // A switch of the picture that has a key is a row under its setting's name, sorted in among
  // the others and counted in the head; one with no key is not a row.
  await expect(row("studio.view.snap").locator("th")).toHaveText("Snap to the tiles");
  await expect(row("studio.view.snap")).toContainText("⌥⇧S");
  await expect(row("studio.view.camera").locator("th")).toHaveText("The camera's frame");
  await expect(row("studio.view.grid")).toHaveCount(0);
  await expect(row("studio.view.bodies")).toHaveCount(0);
  const keyed = await list
    .locator("tr[data-action]")
    .filter({ has: page.locator("td span") })
    .locator("th")
    .allTextContents();
  expect(keyed).toContain("Snap to the tiles");
  expect(keyed).toEqual([...keyed].sort((a, b) => a.localeCompare(b)));
  await expect(list.locator("header")).toContainText(`${await list.locator("td span").count()} keys`);
  // No row prints an action's id, and none is an action not offered here (a layout not offered, an argument only the app gives).
  await expect(list).not.toContainText("studio.");
  await expect(row("studio.layout.focus")).toHaveCount(0);
  await expect(row("studio.game.seek")).toHaveCount(0);
  // Every row's action is offered in the place in front.
  const offered = await page.evaluate(
    async (ids) => {
      const path = "/src/platform/actions.ts";
      const m = await import(/* @vite-ignore */ path);
      return ids.map((id: string) => m.isActionEnabled(m.allActions().find((a: { id: string }) => a.id === id)));
    },
    await list.locator("tr[data-action]").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-action") ?? "")),
  );
  expect(offered.every(Boolean)).toBe(true);
  await shots(page, "shortcuts");
  // The field finds one.
  const find = list.getByRole("searchbox", { name: "Find a key" });
  await expect(find).toBeFocused();
  const all = await list.locator("tr[data-action]").count();
  await find.fill("pause");
  await expect(row("studio.game.playPause")).toHaveCount(1);
  await expect.poll(() => list.locator("tr[data-action]").count()).toBeLessThan(all);
  for (const text of await list.locator("tr[data-action] th").allTextContents())
    expect(text.toLowerCase()).toContain("pause");
  await shots(page, "shortcuts-find");
  await expect(list.getByRole("heading")).toHaveText("Keys of the editor");
  await expect(list).toContainText(/\d+ keys/);
  await expect(list.getByRole("button", { name: "Close" })).toHaveAttribute("title", "Close  Esc");
  await list.getByRole("button", { name: "Close" }).click();
  await expect(list).toHaveCount(0);
});
