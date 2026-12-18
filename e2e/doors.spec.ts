/**
 * The doors of a game's window: no upstream tool window opens over a game's layouts. Each opens
 * the frame's place for its thing (Problems is the dock's tab), or nothing. Every window is read
 * from the registry at test time, so a window a later upstream brings is walked too, and fails
 * here by opening.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

async function openGame(page: Page) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

test("in a game no upstream tool window opens: each opens the frame's place for its thing, or nothing", async ({
  workbench: page,
}) => {
  await openGame(page);
  // The frame's places, by layout: the things and the Inspector beside the game; among the files,
  // the game, the game's files by kind and their search; the conversation and its list in both. The Profiler and
  // the Problems are the dock's tabs in both.
  // Everything else is read from the registry below, so
  // a window a later upstream brings is walked too, and fails here by opening.
  const placed = (layout: string, id: string) =>
    id === "agents" ||
    id === "agent-sessions" ||
    (layout === "code"
      ? ["studio.game", "studio.files", "find"].includes(id)
      : ["studio.scene", "studio.inspector"].includes(id));
  const state = () =>
    page.evaluate(async () => {
      const store = "/src/workbench/toolwindows/store.ts";
      const layouts = "/src/features/studio/layout.ts";
      const dock = "/src/features/studio/dock.ts";
      return {
        visible: Object.values((await import(/* @vite-ignore */ store)).useToolWindowLayout.getState().visible).filter(
          Boolean,
        ) as string[],
        layout: (await import(/* @vite-ignore */ layouts)).useStudioLayout.getState().layout as string,
        dock: (await import(/* @vite-ignore */ dock)).useDock.getState().panel as string | null,
      };
    });
  const ids = await page.evaluate(async () => {
    const path = "/src/workbench/contributions.ts";
    return [...(await import(/* @vite-ignore */ path)).useContributions.getState().toolWindows.keys()] as string[];
  });
  expect(ids.length).toBeGreaterThan(5);
  for (const layout of ["Game", "Code"]) {
    for (const id of ids) {
      await tab(page, layout).click();
      // Every way a window is opened: its own action (its key, the command search) and a show.
      await page.evaluate(async (id) => {
        const actions = "/src/platform/actions.ts";
        const services = "/src/workbench/contributions.ts";
        await (await import(/* @vite-ignore */ actions)).executeAction(`toolwindow.${id}`);
        (await import(/* @vite-ignore */ services)).toolWindowService().show(id, true);
      }, id);
      const now = await state();
      const where = now.layout === "studio" ? "studio" : "code";
      for (const open of now.visible) expect(placed(where, open), `${layout}: opening ${id} showed ${open}`).toBe(true);
      // Problems and the Profiler are the dock's tabs, in either layout, which stays as it was.
      if (id === "problems" || id === "studio.profiler")
        expect([now.layout, now.dock]).toEqual([
          layout === "Game" ? "studio" : "code",
          id === "problems" ? "problems" : "profiler",
        ]);
      await expect(page.getByTestId("studio-surface").first(), `${layout}: ${id}`).toBeVisible();
      // The list of all conversations stands in the conversation's own place (its menu's "All
      // conversations…"); every other window leaves the conversation in view.
      if (id === "agent-sessions") {
        await page.evaluate(async () => {
          const services = "/src/workbench/contributions.ts";
          (await import(/* @vite-ignore */ services)).toolWindowService().show("agents");
        });
      }
      await expect(conversation(page).getByRole("textbox", { name: "Message" }), `${layout}: ${id}`).toBeVisible();
    }
  }

  // Meta+6, upstream's key for Problems, pressed beside the game: the dock's Problems tab.
  await tab(page, "Game").click();
  await page.getByRole("img", { name: "The game", exact: true }).click();
  await page.keyboard.press("Meta+6");
  await expect(page.getByTestId("studio-problems")).toBeVisible();
  await expect(page.locator('section[aria-label="Problems"]')).toHaveCount(0);
  const shots = process.env.STUDIO_SHOTS;
  for (const theme of shots ? (["dark", "light"] as const) : []) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await page.screenshot({ path: `${shots}/doors-meta6-${theme}.png`, animations: "disabled" });
  }
});
