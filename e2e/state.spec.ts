/**
 * What scripts keep between steps, in the dock (rest frame 6): the State tab opens a panel
 * over the lanes with a card a script, as the engine stored each `state` table at the end of
 * the step the game is at. The engine's side answers as the pinned engine's `script.state`
 * does: every script by its file, its keys by name, a table with keys 1 to n as a list.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures of the panel there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

async function openGame(page: Page, keeps: "scripts" | "default" | "older" = "scripts") {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((keeps) => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    if (keeps === "older") game.stateAt = null;
    if (keeps !== "scripts") return;
    // Three scripts: one whose values move with the step, one that keeps tables, one that keeps nothing.
    game.stateAt = (step) => ({
      "ball.luau": { vx: 90 + step * 1.5, vy: -12.5 },
      "demo.luau": {
        air: step % 2 === 1,
        coyote: 6,
        going: "up",
        seen: [3, 5],
        slimes: { slime_1: { dir: 1, home: 45 }, slime_2: { dir: step > 2 ? -1 : 1, home: 300 } },
      },
      "idle.luau": {},
    });
  }, keeps);
  await detectStudioProject(page);
}

const run = (page: Page, action: string, arg?: unknown) =>
  page.evaluate(
    async ({ action, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(action, arg);
    },
    { action, arg },
  );

async function theme(page: Page, theme: "dark" | "light") {
  await page.evaluate(async (theme) => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const look of ["dark", "light"] as const) {
    await theme(page, look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
}

const token = (page: Page, name: string) =>
  page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

const tab = (page: Page) => page.getByRole("button", { name: "State", exact: true });
const panel = (page: Page) => page.getByTestId("studio-state");
const card = (page: Page, script: string) => panel(page).getByRole("group", { name: `State of ${script}` });
/** The dock line: the tabs, and at their right what it says. */
const dockLine = (page: Page) => tab(page).locator("xpath=../..");

test("the State tab opens a card a script over the lanes, as stored at the end of the step", async ({
  workbench: page,
}) => {
  await openGame(page);
  await expect(panel(page)).toHaveCount(0);
  // The tab stands after Saves in the dock line, and the keyboard opens it.
  await tab(page).focus();
  await page.keyboard.press("Enter");
  await expect(tab(page)).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("region", { name: "State", exact: true })).toBeVisible();
  await expect(panel(page)).toContainText(
    "What scripts keep between steps, as stored at the end of step 0. Read only: the scripts write it.",
  );
  // The first answer has nothing before it to be told against: no count is made up.
  await expect(panel(page).getByTestId("studio-state-changed")).toHaveCount(0);
  // A card a script, by its file, with how many keys it keeps; a script that keeps nothing has no card, as the frame.
  await expect(card(page, "ball.luau")).toContainText("ball.luau2 keys");
  await expect(card(page, "demo.luau")).toContainText("demo.luau5 keys");
  await expect(card(page, "idle.luau")).toHaveCount(0);
  // Keys and values as a script writes them: text between quotes, a real minus, a list in braces.
  await expect(card(page, "ball.luau")).toContainText("vx90");
  await expect(card(page, "ball.luau")).toContainText("vy−12.5");
  await expect(card(page, "demo.luau")).toContainText("airfalse");
  await expect(card(page, "demo.luau")).toContainText('going"up"');
  await expect(card(page, "demo.luau")).toContainText("seen{ 2 }");
  // The file in the code face at 600, a row 22 high in the code face at 11, the value at the right.
  const file = card(page, "ball.luau").getByText("ball.luau", { exact: true });
  expect(await file.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("600");
  expect(await file.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/mono/i);
  const row = card(page, "ball.luau").getByText("vx", { exact: true }).locator("..");
  expect(await row.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(22);
  expect(await row.evaluate((el) => getComputedStyle(el).fontSize)).toBe("11px");
  const edges = await row.evaluate((el) => {
    const value = el.lastElementChild!.getBoundingClientRect();
    return Math.round(el.getBoundingClientRect().right - value.right);
  });
  expect(edges).toBe(0);
  // The dock line names the command that answered and the step it answered for.
  await expect(dockLine(page)).toContainText("script.state at step 0 · follows the rail");
  await shoot(page, "R6-state");
  // The close button shuts it, and so does the tab pressed again.
  await panel(page).getByRole("button", { name: "Close the state" }).click();
  await expect(panel(page)).toHaveCount(0);
  await tab(page).click();
  await expect(panel(page)).toBeVisible();
  await tab(page).click();
  await expect(panel(page)).toHaveCount(0);
});

test("the state follows the game, and what changed in the step stands in the first ink", async ({
  workbench: page,
}) => {
  await openGame(page);
  await tab(page).click();
  await expect(card(page, "ball.luau")).toContainText("vx90");
  await run(page, "studio.game.step");
  await expect(panel(page)).toContainText("as stored at the end of step 1.");
  await expect(card(page, "ball.luau")).toContainText("vx91.5");
  // vx and air changed in the step; vy did not.
  await expect(panel(page).getByTestId("studio-state-changed")).toHaveText("2 changed in this step");
  const value = (script: string, key: string) =>
    card(page, script).getByText(key, { exact: true }).locator("..").locator("> :last-child");
  expect(await value("ball.luau", "vx").evaluate((el) => getComputedStyle(el).color)).toBe(await token(page, "--ink"));
  expect(await value("ball.luau", "vx").evaluate((el) => getComputedStyle(el).fontWeight)).toBe("600");
  expect(await value("ball.luau", "vy").evaluate((el) => getComputedStyle(el).color)).toBe(await token(page, "--ink3"));
  expect(await value("ball.luau", "vy").evaluate((el) => getComputedStyle(el).fontWeight)).toBe("400");
  await expect(dockLine(page)).toContainText("script.state at step 1 · follows the rail");
  await shoot(page, "R6-changed");
  // Gone back to the start, there is no step before to be told against: nothing is counted.
  await run(page, "studio.game.seek", 0);
  await expect(panel(page)).toContainText("as stored at the end of step 0.");
  await expect(panel(page).getByTestId("studio-state-changed")).toHaveCount(0);
  await expect(card(page, "ball.luau")).toContainText("vx90");
});

test("a table opens in place, and a change inside it marks its line", async ({ workbench: page }) => {
  await openGame(page);
  await tab(page).click();
  const slimes = card(page, "demo.luau").getByRole("button", { name: "slimes" });
  await expect(slimes).toHaveAttribute("aria-expanded", "false");
  await expect(slimes).toContainText("{ 2 }");
  await expect(slimes).toHaveAttribute("title", "A table of 2 keys");
  await slimes.focus();
  await page.keyboard.press("Enter");
  await expect(slimes).toHaveAttribute("aria-expanded", "true");
  // A small table of plain values inside it is written on its own line, indented one step.
  await expect(card(page, "demo.luau")).toContainText("slime_1{ dir = 1, home = 45 }");
  const inner = card(page, "demo.luau").getByText("slime_2", { exact: true }).locator("..");
  await expect(inner).toHaveCSS("padding-left", "14px");
  // A list opens on its places, counted from 1 as a script counts them.
  await card(page, "demo.luau").getByRole("button", { name: "seen" }).click();
  await expect(card(page, "demo.luau")).toContainText("13");
  await expect(card(page, "demo.luau")).toContainText("25");
  // slime_2 turns at step 3: its line and the table's are marked, and counted.
  await run(page, "studio.game.step");
  await run(page, "studio.game.step");
  await expect(panel(page)).toContainText("as stored at the end of step 2.");
  await run(page, "studio.game.step");
  await expect(card(page, "demo.luau")).toContainText("slime_2{ dir = −1, home = 300 }");
  await expect(inner).toHaveAttribute("data-changed", "true");
  await expect(slimes).toHaveAttribute("data-changed", "true");
  await shoot(page, "R6-table");
  await slimes.click();
  await expect(card(page, "demo.luau")).not.toContainText("slime_1");
});

test("an engine that does not answer script.state says so, and a game's one script shows its card", async ({
  workbench: page,
}) => {
  await openGame(page, "older");
  await tab(page).click();
  await expect(panel(page)).toContainText("This engine is older: it does not say what scripts keep");
  await expect(panel(page).getByRole("group")).toHaveCount(0);
});

test("the stubbed game's own script keeps a score", async ({ workbench: page }) => {
  await openGame(page, "default");
  await run(page, "studio.state.show");
  await expect(card(page, "demo.luau")).toHaveText("demo.luau1 keyscore0");
  await run(page, "studio.state.close");
  await expect(panel(page)).toHaveCount(0);
});

test("R6: the head's close is the frame's 22, so what changed ends 10 before it at x 1061", async ({
  workbench: page,
}) => {
  await openGame(page);
  await tab(page).click();
  await expect(card(page, "ball.luau")).toBeVisible();
  await run(page, "studio.game.step");
  const changed = page.getByTestId("studio-state-changed");
  await expect(changed).toHaveText(/changed in this step$/);
  const close = page.getByRole("button", { name: "Close the state" });
  const c = (await close.boundingBox())!;
  expect([Math.round(c.width), Math.round(c.height)]).toEqual([22, 22]);
  const w = (await changed.boundingBox())!;
  expect(Math.round(c.x - (w.x + w.width))).toBe(10);
  await shoot(page, "R6-head");
});
