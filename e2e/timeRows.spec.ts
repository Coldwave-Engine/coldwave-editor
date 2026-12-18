import { studioPicturesReady } from "./steadyFixture";
/**
 * The time frames' rows held to the pixel: each test measures what its frame draws, at 1442 × 862,
 * so the place, the size and the words cannot drift.
 */
import { mkdirSync, readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, PINNED_RELEASE, stubStudioEngine, testLineSettled } from "./studioFixture";

/** Set to a folder to save the screenshots of both themes there. */
const SHOTS = process.env.STUDIO_SHOTS;

async function openGame(page: Page) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
}

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const seek = (page: Page, step: number) =>
  page.evaluate(async (step) => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.seek", step);
  }, step);

const box = async (page: Page, query: string) => (await page.locator(query).boundingBox())!;

/** Held at a line of the first 2D game's script, in the Debug layout (time frame 5). */
async function holdInDebug(page: Page) {
  const source = readFileSync(
    new URL("../crates/ide-engine/tests/fixtures/first-2d/demo.luau", import.meta.url),
    "utf8",
  );
  const lines = source.split("\n");
  const at = 1 + lines.findIndex((l) => l.includes("vy -= TUNING.gravity"));
  const caller = 1 + lines.findIndex((l) => l.trim() === "move(player, dt)");
  await page.evaluate((text) => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    for (const path of Object.keys(files)) if (path.endsWith("/demo.luau")) files[path] = text;
  }, source);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(({ at, caller }) => window.__studio.holdAt(at, 257, "player", "move", caller), { at, caller });
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.layout.debug");
  });
  return at;
}

test("T5: the Debug picker stands beside the target, and the dock says where it stopped in the frame's words", async ({
  workbench: page,
}) => {
  await openGame(page);
  const at = await holdInDebug(page);

  // The bar: undo and redo, the line, then Debug, the target and Export, each 6–8 apart; time frame
  // 5 draws Debug at x 1079–1155, the target from 1162.
  const debug = await box(page, '[data-testid="studio-arrangement"]');
  const target = await box(page, '[data-testid="studio-target"]');
  const exported = await box(page, '[data-testid="studio-export"]');
  const gap = exported.x - (target.x + target.width);
  expect(Math.round(target.x - (debug.x + debug.width))).toBe(Math.round(gap));
  expect(Math.abs(debug.x - 1079), `Debug at ${debug.x}`).toBeLessThanOrEqual(1);

  // The dock: "Stopped" in the line's brighter ink, then where, the engine and the step that waits,
  // in the interface's face, as the other lines of the dock.
  const line = page.getByTestId("studio-stop-line");
  await expect(line).toHaveText(`Stopped at demo.luau:${at} · engine ${PINNED_RELEASE} · the rest of step 257 waits`);
  const face = await line.evaluate((el) => getComputedStyle(el).fontFamily);
  expect(face).not.toMatch(/Mono/);
  const lead = await line.locator("b").evaluate((el) => [el.textContent, getComputedStyle(el).fontWeight]);
  expect(lead).toEqual(["Stopped", "500"]);
  await shots(page, "T5-debug");
});

test("T6: three shots and the + strip after them fill the row, the strip 16 wide at x 1074 as time frame 6", async ({
  workbench: page,
}) => {
  await openGame(page);
  const transport = page.getByRole("toolbar", { name: "Game" }).locator("..");
  await transport.getByRole("button", { name: "Record this run" }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(540));
  await transport.getByRole("button", { name: "Stop recording" }).click();
  const dialog = page.getByRole("dialog", { name: "A test from this run" });
  await expect(dialog).toBeVisible();
  const add = dialog.getByRole("button", { name: "A shot at the moment on the rail" });
  // Two shots: the strip is its own 30, after them.
  await seek(page, 330);
  await add.click();
  await expect(dialog.locator("figcaption")).toHaveText(["0:05.5", "the end"]);
  expect(Math.round((await add.boundingBox())!.width)).toBe(30);
  // Three, as the frame has them (0:03.7, 0:05.5, the end): the strip stays on their line and
  // takes what is left of it, x 1074-1089, as tall as a shot.
  await seek(page, 222);
  await add.click();
  await expect(dialog.locator("figcaption")).toHaveText(["0:03.7", "0:05.5", "the end"]);
  const strip = (await add.boundingBox())!;
  const shot = (await dialog.locator("figure").last().boundingBox())!;
  expect(Math.round(strip.y)).toBe(Math.round(shot.y));
  expect([Math.round(strip.x), Math.round(strip.width), Math.round(strip.height)]).toEqual([1074, 16, 47]);
  await shots(page, "T6-shots");
});
