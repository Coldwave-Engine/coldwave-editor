/** Loop's button in the transport: the frame's place and words, filled while on, and why it waits while a breakpoint is set. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubLoop } from "./loopStub";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
}

/** Sets the game's breakpoints to one line of demo.luau, or none. */
const breakpoint = (page: Page, on: boolean) =>
  page.evaluate(async (on) => {
    const studio = "/src/features/studio/store.ts";
    const door = "/src/features/studio/breakpointsDoor.ts";
    const project: string = (await import(/* @vite-ignore */ studio)).useStudio.getState().project;
    const script = `${project.replace(/\/[^/]*$/, "")}/demo.luau`;
    (await import(/* @vite-ignore */ door)).useBreakpoints.setState({
      byFile: on ? { [script]: [{ line: 2, enabled: true, logMessage: null }] } : {},
    });
  }, on);

test("Loop is on from the first picture, told to the engine once a run is kept past the moment on screen, and off at once", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await stubLoop(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  const loop = game.getByRole("button", { name: "Loop", exact: true });
  // The editor's setting, on as every frame draws it; nothing kept yet, so the engine is not told.
  await expect(loop).toHaveAttribute("aria-pressed", "true");
  await expect(loop).toBeEnabled();
  await expect(loop).toHaveAttribute("title", "Again from the start when the run ends");
  // Played from step 0 live: still nothing told (the engine would wrap an empty run).
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(540));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  expect(await ipcCalls(page, "engine_set_loop")).toEqual([]);
  // Gone back: a run is kept past the moment on screen, and the engine is told.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.seek", 0);
  });
  await expect.poll(() => ipcCalls(page, "engine_set_loop")).toEqual([{ on: true }]);
  await page.mouse.move(4, 4);
  await shots(page, "loop-on");
  // Off is told at once; on again, at once too, since a run is kept past the moment.
  await loop.click();
  await expect(loop).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => ipcCalls(page, "engine_set_loop")).toEqual([{ on: true }, { on: false }]);
  await loop.click();
  await expect(loop).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => ipcCalls(page, "engine_set_loop")).toEqual([{ on: true }, { on: false }, { on: true }]);
  // While a breakpoint can stop the game it plays live, never along a kept run: no Loop, and why.
  await breakpoint(page, true);
  await expect(loop).toBeDisabled();
  await expect(loop).toHaveAttribute("title", "Again from the start when the run ends · not while a breakpoint is set");
  await page.mouse.move(4, 4);
  await shots(page, "loop-breakpoint");
  await breakpoint(page, false);
  await expect(loop).toBeEnabled();
});
