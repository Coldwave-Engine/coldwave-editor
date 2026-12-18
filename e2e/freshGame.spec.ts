/**
 * Another game opened starts clean (the real app's walk of main 3cc5905): no layout, dock
 * panel, tool or dock sentence of the game before is carried into it.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const held = (page: Page) =>
  page.evaluate(async () => {
    const [arrangement, handles] = ["/src/features/studio/arrangement.ts", "/src/features/studio/handles.ts"];
    return {
      arrangement: (await import(/* @vite-ignore */ arrangement)).useArrangement.getState().arrangement,
      tool: (await import(/* @vite-ignore */ handles)).useTool.getState().tool,
    };
  });

test("the next game opened has the layout at rest, no panel of the last one, the Move tool and no sentence of the last one's pick", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  // The last game: the Debug layout, the Tests panel open, the Size tool in hand.
  await page.evaluate(async () => {
    const [actions, handles] = ["/src/platform/actions.ts", "/src/features/studio/handles.ts"];
    await (await import(/* @vite-ignore */ actions)).executeAction("studio.layout.debug");
    (await import(/* @vite-ignore */ handles)).useTool.setState({ tool: "scale" });
  });
  // The dock's Tests tab: its name gains the runs that pass ("Tests1/1") once the game's test
  // has answered, which may come before or after this press.
  await page.getByRole("button", { name: /^Tests\s?(\d+\/\d+)?$/ }).click();
  await expect(page.getByRole("region", { name: "Tests" })).toBeVisible();
  await expect(page.getByTestId("studio-arrangement")).toHaveText("Debug");
  expect(await held(page)).toEqual({ arrangement: "debug", tool: "scale" });

  // Another game is opened.
  await detectStudioProject(page);
  await expect(page.getByRole("region", { name: "Tests" })).toHaveCount(0);
  await expect(page.getByTestId("studio-arrangement")).toHaveCount(0);
  expect(await held(page)).toEqual({ arrangement: "game", tool: "move" });
  await expect(page.getByText(/is not in /)).toHaveCount(0);
});
