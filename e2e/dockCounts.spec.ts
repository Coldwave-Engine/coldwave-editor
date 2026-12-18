import { studioPicturesReady } from "./steadyFixture";
/**
 * The dock keeps its counts (ms · draws · things) beside whatever its line says, as every frame
 * draws them (time frames 1–7, rest 5, 7, 9, the window at 1100): a seek, a stop, a recording, the
 * pace. Where both do not fit the line is cut, never the counts. Only under a picture column of 700
 * (the frame's fold: a window of 1077 beside the rail, 1037 beside the shared pane) do the counts
 * go, and the line stays, cut as the frame's at 900. With STUDIO_SHOTS set, pictures dark and light.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
}

async function openGame(page: Page) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => (window.__studio.costs = { 1300: 0.35, 1250: 0.35, 257: 0.35 }));
  await detectStudioProject(page);
  await testLineSettled(page);
}

/** The dock's line and its counts, measured: what is shown, where, and whether the line is cut. */
function dockAt(page: Page) {
  return page.evaluate(() => {
    const stats = document.querySelector<HTMLElement>('[data-testid="studio-stats"]');
    const end = document.querySelector<HTMLElement>('[data-dock-end=""]')!;
    const dock = end.parentElement!.getBoundingClientRect();
    const shown = (el: Element | null) => {
      if (!el) return false;
      const b = el.getBoundingClientRect();
      return (
        b.width > 0 && b.left >= dock.left && b.right <= dock.right && b.top >= dock.top && b.bottom <= dock.bottom
      );
    };
    // The line: what stands in the end before the counts.
    const line = [...end.children].find((el) => !el.contains(stats) && el.getBoundingClientRect().width > 0) ?? null;
    const lineBox = line?.getBoundingClientRect();
    // What stands just before the counts: the line, or the stop's Ask after it.
    const before = stats?.parentElement?.previousElementSibling?.getBoundingClientRect();
    return {
      counts: shown(stats),
      stats: stats?.innerText ?? null,
      line: shown(line) ? Math.round(lineBox!.width) : 0,
      apart: stats && before ? Math.round(stats.getBoundingClientRect().left - before.right) : null,
      // The counts end 12 inside the dock's right, as the frame's (its padding).
      right: stats ? Math.round(dock.right - stats.getBoundingClientRect().right) : null,
    };
  });
}

async function countsBeside(page: Page, what: string, apart = 17, least = 40) {
  const seen = await dockAt(page);
  expect(seen.counts, `the counts beside ${what}`).toBe(true);
  expect(seen.line, `the line of ${what}`).toBeGreaterThan(least);
  // 8, the rule, 8, as the frame spaces them.
  expect(seen.apart, `between ${what} and the counts`).toBe(apart);
  expect(seen.right).toBe(12);
}

const seek = (page: Page, step: number) =>
  page.evaluate(async (step) => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.seek", step);
  }, step);

test("a seek, a stop and a recording each keep the counts beside the dock's line", async ({ workbench: page }) => {
  await openGame(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(1300));
  await game.getByRole("button", { name: "Pause", exact: true }).click();

  // Time frame 1: the seek's line, then "0.35 ms · 12 draws · 8 things".
  await seek(page, 1250);
  await expect(page.getByTestId("studio-seek-line")).toHaveText(
    "Step 1,250 from the keyframe at 1,200: 50 steps, 3 ms",
  );
  await countsBeside(page, "a seek");
  await shots(page, "dock-seek");

  // Time frame 6: the stop's line keeps them too.
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.holdAt(18, 257, "player"));
  await expect(page.getByTestId("studio-stop-line")).toBeVisible();
  // Ask stands where the frame has none (its Ask is the frozen composer's placeholder): it folds to
  // its mark, its words its title, before the stop's words are cut to nothing.
  await countsBeside(page, "a stop");
  const ask = page.locator("footer").getByRole("button", { name: "Ask about this stop" });
  await expect(ask).toHaveAttribute("data-folded", "");
  await expect(ask).toHaveAttribute("title", "Ask the agent about this stop");
  expect(Math.round((await ask.boundingBox())!.width)).toBe(20);
  // Wider, Ask has its words again.
  await page.setViewportSize({ width: 1800, height: 862 });
  await expect(ask).toHaveText("Ask about this stop");
  await page.setViewportSize({ width: 1442, height: 862 });
  await expect(ask).toHaveAttribute("data-folded", "");
  await shots(page, "dock-stop");
});

test("a recording keeps the counts beside its line, and so does the run as it is named", async ({
  workbench: page,
}) => {
  await openGame(page);
  const transport = page.getByRole("toolbar", { name: "Game" }).locator("..");
  await transport.getByRole("button", { name: "Record this run" }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(540));
  await countsBeside(page, "a recording");
  await transport.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.locator("footer")).toContainText("Recorded 540 steps · name it to keep it as a test");
  await countsBeside(page, "the run recorded");
  // Time frame 7.
  await shots(page, "dock-recorded");
});

test("narrower, the line is cut before the counts go; under a 700 picture the counts go and the line stays", async ({
  workbench: page,
}) => {
  await openGame(page);
  // What the dock shows at a width, once the window has folded to it: counts, and a line of over 40.
  const at = async (width: number, counts: boolean) => {
    await page.setViewportSize({ width, height: 862 });
    await expect
      .poll(
        async () => {
          const seen = await dockAt(page);
          return { counts: seen.counts, line: seen.line > 40 };
        },
        { message: `the dock at ${width}` },
      )
      .toEqual({ counts, line: true });
    return dockAt(page);
  };
  await countsBeside(page, "the engine's line at 1442");
  // 1100: the rail, a picture of 722: the frame keeps the counts after its cut line.
  const seen = await at(1100, true);
  expect([seen.apart, seen.right]).toEqual([17, 12]);
  await shots(page, "dock-1100");
  // The frame's fold: a picture of 699 at 1077 beside the rail, at 1037 beside the shared pane.
  await at(1078, true);
  await at(1077, false);
  await at(1038, true);
  await at(1037, false);
  // 900: the frame's "engine r72 · 60 steps a second · same on every…": the line, cut, no counts.
  await at(900, false);
  await shots(page, "dock-900");
});
