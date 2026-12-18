/**
 * The game's menu, from the game's name at the left of the bar: New game, Open a game…, Open
 * recent, and above them the folder's project files when it holds more than one. The door's
 * answer is stubbed as `engine_project_files` gives it for a folder with game.toml and
 * game3d.toml; ide-engine's real_projects test holds the door to the engine.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

async function openGame(page: Page, files: { file: string; space: string; scenes: number }[]) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((files) => {
    const h = window.__ipc.handlers;
    let open = files[0]!.file;
    h.engine_project_files = () => ({ files, open });
    h.engine_choose_project_file = ({ file }) => {
      open = file as string;
      return null;
    };
  }, files);
  await detectStudioProject(page);
  await expect(
    page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      const { applyThemeAttributes } = await import(/* @vite-ignore */ path);
      applyThemeAttributes(theme);
    }, theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

/** The game's name in the bar, which opens its menu. */
const crumb = (page: Page) => page.getByRole("button", { name: "The game acme-api" });

test("a game with one project file: the menu holds New game, Open a game… and Open recent", async ({
  workbench: page,
}) => {
  await openGame(page, [{ file: "game.toml", space: "2d", scenes: 3 }]);
  await crumb(page).click();
  const menu = page.getByRole("menu", { name: "Game" });
  await expect(menu.getByRole("menuitem")).toHaveText(["New game", "Open a game…", "Open recent"]);
  await expect(menu).not.toContainText("Project files in this folder");
  // The frame's place: 6 px under the bar's line (y 43), its edge 3 px left of the name's button, 220 wide.
  await expect.poll(async () => (await menu.boundingBox())!.y).toBe(43);
  const [at, name] = [(await menu.boundingBox())!, (await crumb(page).boundingBox())!];
  expect(Math.round((name.x - at.x) * 10) / 10).toBe(3);
  expect(at.width).toBe(220);
  await shoot(page, "game-menu-one");
});

test("a folder with two project files lists them first, and the game opens with the one chosen", async ({
  workbench: page,
}) => {
  await openGame(page, [
    { file: "game.toml", space: "2d", scenes: 3 },
    { file: "game3d.toml", space: "3d", scenes: 1 },
  ]);
  await crumb(page).click();
  const menu = page.getByRole("menu", { name: "Game" });
  await expect(menu).toContainText("Project files in this folder2");
  const files = menu.getByRole("menuitemradio");
  await expect(files).toHaveText([/^game\.toml2D · 3 scenes$/, /^game3d\.toml3D · 1 scene$/]);
  await expect(files.first()).toHaveAttribute("aria-checked", "true");
  await expect(menu.getByRole("menuitem")).toHaveText(["New game", "Open a game…", "Open recent"]);
  await shoot(page, "game-menu-two");
  const asked = (await ipcCalls(page, "engine_status")).length;
  // While the game is found again its scene is empty and not yet described: the scene's card
  // is drawn then, and must not draw itself over and over until the Inspector gives up.
  const loops: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Maximum update depth|getSnapshot should be cached|crashed/.test(m.text()))
      loops.push(m.text().slice(0, 160));
  });
  await files.nth(1).click();
  await expect.poll(() => ipcCalls(page, "engine_choose_project_file")).toEqual([{ file: "game3d.toml" }]);
  // The game is found again in its folder, now with that file.
  await expect.poll(async () => (await ipcCalls(page, "engine_status")).length).toBeGreaterThan(asked);
  await crumb(page).click();
  await expect(page.getByRole("menu", { name: "Game" }).getByRole("menuitemradio").nth(1)).toHaveAttribute(
    "aria-checked",
    "true",
  );
  expect(loops).toEqual([]);
});
