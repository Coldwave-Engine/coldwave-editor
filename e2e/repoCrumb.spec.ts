/**
 * The repository's door in a game's bar: a quiet crumb after the scene with the branch and
 * what waits to be pushed, and its menu, whose rows open the editor's own dialogs. A game
 * whose folder is not a repository draws nothing of it.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import { stubGameRepository } from "./gameRepo";

/** Set to a folder to save the stills of both themes there. */
const SHOTS = process.env.STUDIO_SHOTS;

async function openGame(page: Page, repository: false | { pushed?: boolean }) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  if (repository) await stubGameRepository(page, repository);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const crumb = (page: Page) => page.getByTestId("studio-repo");

test("a game in a repository: the branch and what waits to be pushed stand after the game's name, and the menu's rows open the editor's dialogs", async ({
  workbench: page,
}) => {
  await openGame(page, {});
  await expect(crumb(page)).toBeVisible();
  await expect(crumb(page)).toHaveText("main↑1");
  await expect(crumb(page)).toHaveAttribute("title", "The game's folder is a repository: on main, 1 commit not pushed");
  // In the bar's first group, after the game's own crumb.
  const game = page.getByTestId("studio-game");
  expect((await crumb(page).boundingBox())!.x).toBeGreaterThan((await game.boundingBox())!.x);
  await shots(page, "repo");

  await crumb(page).click();
  const menu = page.getByRole("menu", { name: "Repository" });
  await expect(menu).toBeVisible();
  // Open, the crumb is not drawn pressed, with the pointer still over it.
  await expect(crumb(page)).toHaveAttribute("aria-expanded", "true");
  await crumb(page).hover({ force: true });
  expect(await crumb(page).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  await expect(menu).toContainText("Repository1 to push");
  // One sheet: nothing divides Push from the branches under it.
  await expect(menu.getByRole("separator")).toHaveCount(0);
  await expect(menu.getByRole("menuitem")).toHaveText([
    "UpdateBring in what others pushed",
    "Commit the changes…",
    "Push 1 commit…",
    "New branch…",
  ]);
  await expect(menu).toContainText("Branches2");
  await expect(menu.getByRole("menuitemradio")).toHaveText(["main", "tune-jump"]);
  await expect(menu.getByRole("menuitemradio", { name: "main" })).toHaveAttribute("aria-checked", "true");
  await expect(menu.getByRole("menuitemradio", { name: "tune-jump" })).toHaveAttribute("aria-checked", "false");
  await shots(page, "branches");

  await menu.getByRole("menuitem", { name: "Push 1 commit…" }).click();
  await expect(menu).toHaveCount(0);
  const push = page.getByRole("dialog", { name: "Push Commits to origin/main" });
  await expect(push).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(push).toHaveCount(0);

  await crumb(page).click();
  await menu.getByRole("menuitem", { name: /^Update/ }).click();
  await expect(page.getByRole("dialog", { name: "Update Project" })).toBeVisible();
});

test("with nothing to push the crumb has no arrow and Push is off; under 1040 wide the name hides and the mark stays", async ({
  workbench: page,
}) => {
  await openGame(page, { pushed: true });
  await expect(crumb(page)).toHaveText("main");
  await crumb(page).click();
  const menu = page.getByRole("menu", { name: "Repository" });
  await expect(menu.getByRole("menuitem", { name: "Push…" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await page.setViewportSize({ width: 1000, height: 862 });
  await expect(crumb(page)).toBeVisible();
  await expect(crumb(page).getByText("main", { exact: true })).toBeHidden();
  await expect(crumb(page).locator("svg").first()).toBeVisible();
});

test("a press on another branch checks it out by its name, and New branch… runs the editor's own action", async ({
  workbench: page,
}) => {
  await openGame(page, {});
  await page.evaluate(async () => {
    const seen = { checkouts: [] as unknown[], ran: [] as string[] };
    (window as unknown as { __repo: typeof seen }).__repo = seen;
    window.__ipc.handlers.vcs_checkout = (args: unknown) => {
      seen.checkouts.push(args);
      return { kind: "done" };
    };
    const path = "/src/platform/actions.ts";
    const { onActionExecuted } = await import(/* @vite-ignore */ path);
    onActionExecuted((id: string) => seen.ran.push(id));
  });
  const seen = () =>
    page.evaluate(
      () =>
        (window as unknown as { __repo: { checkouts: { branch: string; create: boolean }[]; ran: string[] } }).__repo,
    );
  const menu = page.getByRole("menu", { name: "Repository" });

  // The branch checked out already: a press shuts the menu and asks for nothing.
  await crumb(page).click();
  await menu.getByRole("menuitemradio", { name: "main" }).click();
  await expect(menu).toHaveCount(0);
  // Another branch: the editor's own checkout, asked for that branch by its name.
  await crumb(page).click();
  await menu.getByRole("menuitemradio", { name: "tune-jump" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await seen()).checkouts.length).toBe(1);
  expect((await seen()).checkouts[0]).toMatchObject({ branch: "refs/heads/tune-jump", create: false });

  // New branch… is the editor's own action.
  await crumb(page).click();
  await menu.getByRole("menuitem", { name: "New branch…" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await seen()).ran).toContain("vcs.newBranch");
  expect((await seen()).checkouts).toHaveLength(1);
});

test("a game whose folder is not a repository draws nothing of it", async ({ workbench: page }) => {
  await openGame(page, false);
  await expect(crumb(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Repository" })).toHaveCount(0);
});
