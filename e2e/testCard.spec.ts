/**
 * A failing test's card over the picture (time frame 3) has the frame's second line: how far the
 * run differs, as the engine says it (`until`: to the end, to a step, or not said), under the
 * first line's value, and the dock's line says the run whole beside the seven tabs. The engine
 * names the first value that differs only, so the line does not say that nothing else does.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, saveStudioFile, stubStudioEngine, testLineSettled } from "./studioFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

async function failing(page: Page, until: number | null | undefined) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await page.evaluate((until) => {
    const said = "at step 362: ball.Transform.x is 316.7 and was 317.4";
    window.__studio.test = {
      passed: false,
      runs: 1,
      failed: 1,
      run: "tests/the_run.run",
      own: true,
      said,
      line: "ball.Transform.x is 316.7 and was 317.4",
      step: 362,
      steps: 600,
      ...(until === undefined ? {} : { until }),
      against: "accepted",
      problem: {
        file: "ball.luau",
        line: 14,
        code: null,
        error: true,
        message: "The test fails at step 362: ball.Transform.x is 316.7 and was 317.4",
        entity: null,
      },
    };
  }, until);
  await saveStudioFile(page, "notes.txt", "a change\n");
  const card = page.getByTestId("studio-test-card");
  await expect(card).toContainText(/the run\s*differs at step 362/);
  return card;
}

test("a failing test's card says on its second line how far the run differs, as the engine says it", async ({
  workbench: page,
}) => {
  const card = await failing(page, null);
  const second = card.getByTestId("studio-test-card-reach");
  await expect(second).toHaveText("ball.x differs from step 362 to the end.");
  // The Differs row's head: its name and "from step 362" one under the other, inside its 26.
  const head = page.locator('[data-row="differs"] > span').first();
  const [named, beneath, rowBox] = await head.evaluate((el) => {
    const r = el.firstElementChild!.getBoundingClientRect();
    const b = el.lastElementChild!.getBoundingClientRect();
    const o = el.getBoundingClientRect();
    return [
      [r.top, r.bottom],
      [b.top, b.bottom],
      [o.top, o.bottom],
    ];
  });
  expect(beneath[0]!).toBeGreaterThanOrEqual(named[1]! - 0.5);
  expect(named[0]!).toBeGreaterThanOrEqual(rowBox[0]!);
  expect(beneath[1]!).toBeLessThanOrEqual(rowBox[1]!);
  // The frame's two rows: the first 24 high, the second 16 under it, 22 in from the card's edge.
  const [box, first, under] = await card.evaluate((el) => {
    const r = (e: Element) => e.getBoundingClientRect();
    const [one, two] = [
      el.querySelector("[data-card-row]")!,
      el.querySelector('[data-testid="studio-test-card-reach"]')!,
    ];
    return [r(el), r(one), r(two)].map((b) => ({ x: b.x, y: b.y, h: b.height }));
  });
  expect(first!.h).toBe(24);
  expect(under!.h).toBe(16);
  expect(Math.round(under!.y - (first!.y + first!.h))).toBe(3);
  expect(Math.round(under!.x - box!.x)).toBe(33);
  expect(box!.h).toBe(60);
  const ink = await second.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).color]);
  const ink3 = await page.evaluate(() => {
    const probe = document.createElement("i");
    probe.style.color = "var(--ink3)";
    document.body.append(probe);
    const said = getComputedStyle(probe).color;
    probe.remove();
    return said;
  });
  expect(ink).toEqual(["11.5px", ink3]);
  // The dock says the run: its file, its length and where it differs, with the counts beside it;
  // where both do not fit the line is cut, as time frame 3 cuts its own.
  const line = page.getByTestId("studio-test-line");
  await expect(line).toHaveText("tests/the_run.run · 600 steps · differs from step 362 to the end");
  await expect(page.getByTestId("studio-stats")).toBeVisible();
  const [said, stats] = [(await line.boundingBox())!, (await page.getByTestId("studio-stats").boundingBox())!];
  expect(Math.round(stats.x - (said.x + said.width))).toBe(17);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await testLineSettled(page);
    for (const look of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, look);
      await expect(page.locator("html")).toHaveAttribute("data-theme", look);
      await page.screenshot({ path: `${SHOTS}/T3-card-${look}.png`, animations: "disabled" });
    }
  }
});

test("a run that differs only for a while says to which step; an engine that does not say, only where it starts", async ({
  workbench: page,
}) => {
  const card = await failing(page, 420);
  await expect(card.getByTestId("studio-test-card-reach")).toHaveText("ball.x differs from step 362 to step 420.");
  await page.evaluate(() => {
    const told = { ...window.__studio.test! };
    delete (told as { until?: unknown }).until;
    window.__studio.test = told;
  });
  await saveStudioFile(page, "notes.txt", "another change\n");
  await expect(card.getByTestId("studio-test-card-reach")).toHaveText("ball.x differs first at step 362.");
});

test("beside the code the failing card is one row: the run, the step, Go there and More; the rest behind More", async ({
  workbench: page,
}) => {
  const card = await failing(page, null);
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  const column = page.locator('[data-toolwindow="studio.game"]');
  const compact = column.getByTestId("studio-test-card");
  await expect(compact).toHaveAttribute("data-compact", "");
  await expect(compact).toHaveText("Differs at step 362Go there");
  // The words are whole: nothing of them is cut.
  const words = compact.locator("span[title]");
  expect(await words.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const box = (await compact.boundingBox())!;
  const picture = (await column.getByRole("img", { name: "The game", exact: true }).boundingBox())!;
  // One row of 40 inside the column, its words not wrapped, over the picture's foot only.
  expect(Math.round(box.height)).toBe(40);
  expect(box.x + box.width).toBeLessThanOrEqual(1442);
  expect(box.height).toBeLessThan(picture.height / 3);
  await expect(compact.getByRole("button", { name: "Accept" })).toHaveCount(0);
  if (SHOTS) {
    await testLineSettled(page);
    for (const look of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, look);
      await page.screenshot({ path: `${SHOTS}/T3-code-compact-${look}.png`, animations: "disabled" });
    }
  }
  // More: the whole card, its value, how far, and Accept; Less folds it again.
  await compact.getByRole("button", { name: "More" }).click();
  await expect(card.getByTestId("studio-test-card-reach")).toHaveText("ball.x differs from step 362 to the end.");
  await expect(card.getByRole("button", { name: "Accept" })).toBeVisible();
  await card.getByRole("button", { name: "Less" }).click();
  await expect(card).toHaveAttribute("data-compact", "");
});
