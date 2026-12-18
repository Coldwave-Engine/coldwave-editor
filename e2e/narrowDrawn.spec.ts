/**
 * The narrow window at the drawn widths (F14 and M10, Make's "A narrow window"; D10, a 3D game
 * 900 wide). The picture, the transport and the composer never fold; under 1180 the left column
 * is a rail, under 1040 the inspector and the conversation share one pane with two tabs, and a
 * picture column under 700 keeps the tool in hand. What a person or a step asks to show while
 * the window is narrow goes where the narrow layout keeps it: Show inspector is the shared
 * pane's Inspector tab (D10 draws it so), Show the scene slides Things out from the rail;
 * neither docks a column of its own beside the picture.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { openCarGame } from "./carFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);

const SHOTS = process.env.STUDIO_SHOTS;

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

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );

const inspectorWindow = (page: Page) => page.locator('[data-toolwindow="studio.inspector"]');
const sceneWindow = (page: Page) => page.locator('[data-toolwindow="studio.scene"]');
const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]:visible').first();

/** The picture, the transport and the composer: whole, inside the window. */
async function neverFolds(page: Page) {
  const { width, height } = page.viewportSize()!;
  for (const part of [
    page.getByRole("img", { name: "The game", exact: true }),
    page.getByRole("button", { name: /^(Play|Pause)/ }).first(),
    page.locator("[data-agent-composer]").first(),
  ]) {
    await expect(part).toBeVisible();
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
  }
}

test("D10: a 3D game 900 wide is the rail, the picture with the tool in hand, and one pane whose Inspector tab shows the picked thing", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 900, height: 862 });
  // The fixture shows the inspector and picks the car as the game opens, as a person would.
  await openCarGame(page, { pick: "car" });
  await expect(page.getByRole("toolbar", { name: "Panes" })).toBeVisible();
  await expect(sceneWindow(page)).toBeHidden();
  // Shown while the pane is shared, the inspector is its Inspector tab: no column of its own.
  const tab = conversation(page).getByRole("button", { name: /^Inspector/ });
  await expect(tab).toHaveAttribute("aria-pressed", "true");
  await expect(inspectorWindow(page)).toContainText("car");
  // Inside the one pane: under its head of tabs, over its composer, within the composer's width.
  const inspector = (await inspectorWindow(page)
    .getByRole("button", { name: "Transform", exact: true })
    .boundingBox())!;
  const head = (await tab.boundingBox())!;
  const composer = (await page.locator("[data-agent-composer]").first().boundingBox())!;
  expect(inspector.y).toBeGreaterThan(head.y);
  expect(inspector.y).toBeLessThan(composer.y);
  expect(inspector.x).toBeGreaterThanOrEqual(composer.x - 12);
  expect(inspector.x + inspector.width).toBeLessThanOrEqual(composer.x + composer.width + 12);
  // The 3D view keeps its corner; the tools keep the one in hand.
  await expect(page.getByTestId("studio-picture-tag")).toHaveText(/^The game's camera/);
  const tools = page.getByRole("toolbar", { name: "Tools" });
  await expect(tools).toHaveAttribute("data-tight", "");
  await expect(tools.getByRole("button", { name: "Move", exact: true })).toBeVisible();
  await neverFolds(page);
  await shots(page, "d10");
});

test("Show the scene while the left column is a rail slides Things out over the picture, and wide again the column is back", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1100, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  await run(page, "studio.showScene");
  await expect(page.getByRole("dialog", { name: "Things" })).toBeVisible();
  await expect(sceneWindow(page)).toBeHidden();
  await expect(page.getByRole("toolbar", { name: "Panes" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1442, height: 862 });
  await expect(sceneWindow(page)).toBeVisible();
});

test("M10: a window 700 by 420 keeps the picture, the transport and the composer whole, beside the rail and the shared pane", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 700, height: 420 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  await expect(page.getByRole("toolbar", { name: "Panes" })).toBeVisible();
  await expect(conversation(page).getByRole("button", { name: /^Inspector/ })).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "Tools" })).toHaveAttribute("data-tight", "");
  await neverFolds(page);
  // As the frame draws it: Things slid out over the picture, a thing picked in it.
  await page.getByRole("toolbar", { name: "Panes" }).getByRole("button", { name: "Things" }).click();
  await page
    .getByRole("dialog", { name: "Things" })
    .getByRole("option", { name: /walker/i })
    .click();
  await neverFolds(page);
  await shots(page, "m10");
});
