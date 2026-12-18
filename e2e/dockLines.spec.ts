/**
 * The dock keeps its seven tabs, and its resting line beside them and the counts is whole at
 * 1442 × 862, in English and in Chinese. A longer line keeps the
 * counts beside it and is cut, as time frame 3 cuts its own.
 */
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, PINNED_RELEASE, stubStudioEngine } from "./studioFixture";

const setLocale = (page: Page, locale: string) =>
  page.evaluate(async (to) => {
    const path = "/src/platform/i18n.ts";
    await (await import(/* @vite-ignore */ path)).setLocale(to);
  }, locale);

/** The line's words all shown: nothing cut by its end. */
async function whole(line: Locator) {
  await expect(line).toBeVisible();
  expect(await line.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
}

/** The counts stand beside the line, inside the dock: the line is cut first. */
async function besideCounts(page: Page, line: Locator) {
  await expect(line).toBeVisible();
  const stats = page.getByTestId("studio-stats");
  await expect(stats).toBeVisible();
  const [a, b] = [(await line.boundingBox())!, (await stats.boundingBox())!];
  expect(Math.round(b.x - (a.x + a.width))).toBe(17);
}

/** The game's own run fails at step 1,234 of 2,009 (the walk's Ballast is that long), told against the run as accepted. */
const failing = (page: Page, until: number | null | undefined) =>
  page.evaluate(
    async ({ until }) => {
      const said = "at step 1234: player.Transform.x is 131.5 and was 131.0";
      window.__studio.test = {
        passed: false,
        runs: 3,
        failed: 3,
        run: "demo.toml",
        own: true,
        said,
        line: "player.Transform.x is 131.5 and was 131.0",
        step: 1234,
        steps: 2009,
        ...(until === undefined ? null : { against: "accepted", until }),
        problem: null,
      };
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction("studio.game.test");
    },
    { until },
  );

test("beside the seven tabs, the dock's resting line is whole with the counts, and a longer line keeps them, in English and Chinese", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const engine = page.getByTestId("studio-engine-line");
  const tabs = ["Output", "Problems", "Tests", "Profiler", "Saves", "State", "Assets"];
  const dock = engine.locator("xpath=../..");
  for (const name of tabs) await expect(dock.locator("button", { hasText: new RegExp(`^${name}`) })).toBeVisible();

  // The engine's own line, whole beside the counts.
  await expect(engine).toHaveText(`engine ${PINNED_RELEASE} · same on every machine`);
  await whole(engine);
  await besideCounts(page, engine);

  // A run that differs: where, and to where (the counts of Tests and Problems beside the tabs).
  const differs = page.getByTestId("studio-test-line");
  const said = {
    end: "demo.toml · 2,009 steps · differs from step 1,234 to the end",
    to: "demo.toml · 2,009 steps · differs from step 1,234 to step 1,600",
    at: "demo.toml · 2,009 steps · differs first at step 1,234",
  };
  const zh = {
    end: "demo.toml · 2,009 步 · 从第 1,234 步起不同，直到结尾",
    to: "demo.toml · 2,009 步 · 从第 1,234 步起不同，直到第 1,600 步",
    at: "demo.toml · 2,009 步 · 第一个不同在第 1,234 步",
  };
  for (const [how, until] of [
    ["end", null],
    ["to", 1600],
    ["at", undefined],
  ] as const) {
    await failing(page, until);
    await expect(differs).toHaveText(said[how], { timeout: 8000 });
    await besideCounts(page, differs);
    await setLocale(page, "zh");
    await expect(differs).toHaveText(zh[how]);
    await besideCounts(page, differs);
    await setLocale(page, "en");
  }
});
