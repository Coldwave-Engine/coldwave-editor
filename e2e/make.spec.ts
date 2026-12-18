/**
 * Assets › Make at rest (Gen frame 7) at 1442 by 862, with the local stub only: Files / Make
 * switch, what a game needs by kind with how many it has, the ask, the connections that make the
 * kind with their price lines, and nothing made or spent: the press is the next step.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConnections } from "./connectionsFixture";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.GEN_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function openMake(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await stubConnections(page);
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.assets.show");
  });
  const dock = page.getByTestId("studio-assets");
  await dock.getByRole("group", { name: "What Assets shows" }).getByRole("button", { name: "Make" }).click();
  return dock.getByTestId("studio-make");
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

test("Make at rest: what a game needs by kind, the ask, and the stub with its price line; nothing is made", async ({
  workbench: page,
}) => {
  const make = await openMake(page);
  const kinds = make.getByRole("listbox", { name: "What a game needs" }).getByRole("option");
  await expect(kinds).toHaveCount(12);
  await expect(kinds.first()).toHaveAttribute("aria-selected", "true");
  await expect(kinds.filter({ hasText: "Sheets" })).toContainText(/\d+/);
  await expect(kinds.filter({ hasText: "Models" })).toContainText("none yet");
  await make.getByLabel("What to make, in your words").fill("a spiky snail that spits");
  const by = make.getByRole("group", { name: "Made by" });
  await expect(by).toContainText("Made by · connections that make sheets");
  await expect(by.getByRole("radio")).toHaveCount(1);
  await expect(by).toContainText("stub");
  await expect(by).toContainText("3 tries · stub · no cost");
  await by.getByLabel("Tries").fill("2");
  await expect(by).toContainText("2 tries · stub · no cost");
  await expect(by.getByRole("button", { name: "Make 2 tries" })).toBeEnabled();
  // A kind no connection makes is made by hand: its ways in, and no service offered.
  await kinds.filter({ hasText: "Models" }).click();
  await expect(make.getByTestId("make-by-hand")).toContainText("Models · bring one in");
  await expect(make.getByRole("radio")).toHaveCount(0);
  await kinds.filter({ hasText: "Sheets" }).click();
  // Nothing was asked of a connection until the press: Make at rest makes nothing.
  expect(await ipcCalls(page, "connection_try")).toEqual([]);
  expect(await ipcCalls(page, "make_tries")).toEqual([]);
  await shots(page, "g7-make");
});
