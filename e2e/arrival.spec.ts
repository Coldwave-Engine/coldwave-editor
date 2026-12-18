/** H6: freeze every part of the real move at the same time, in both directions. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { GAMES, theme } from "./homeFixture";
import { closeArrival, finishArrival, prepareArrival } from "./arrivalFixture";

const SHOTS = process.env.H6_SHOTS ?? "test-results/h6-shots";
const picture = (page: Page) => page.locator('#root [data-stage] [role="img"][data-step]');
/**
 * The step the press on the landing asked the engine to come back to. A press on the stage opens
 * where the game was left (step 384), or, when the stage had drawn the session's picture under
 * the pointer first ("step 60 · press to open here"), at that picture's step: which of the two a
 * click is depends on whether the pointer's move was drawn before its press.
 */
async function askedStep(page: Page): Promise<string> {
  await expect.poll(() => ipcCalls(page, "engine_come_back").then((calls) => calls.length)).toBe(1);
  return String((await ipcCalls(page, "engine_come_back"))[0]!.step ?? 384);
}
async function healthy(page: Page) {
  await expect(page.locator("#root")).not.toContainText("This view could not be displayed");
  await expect(page.locator("#root")).not.toContainText("Cannot read properties of undefined");
  await expect(page.locator("#root")).not.toContainText("is not stubbed");
}
async function shot(page: Page, name: string) {
  await healthy(page);
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "allow" });
}
async function frames(page: Page, prefix: string, mode: string) {
  for (const [name, at] of [
    ["leaves", 0],
    ["halfway", 210],
    ["arrives", 420],
    ["scrub-back-halfway", 210],
    ["scrub-back-start", 0],
    ["scrub-forward-halfway", 210],
  ] as const) {
    await page.evaluate((at) => {
      window.__arrivalAnimations.forEach((animation) => {
        animation.currentTime = at;
      });
    }, at);
    // Count actual painters, including the held hero/card and live destination. Visibility
    // alone is insufficient: a box in a fully faded ancestor no longer paints anything.
    const visible = await page
      .locator(
        `[data-game-picture="${GAMES}/ballast"] img, #root [data-stage] canvas[role="img"][data-step], [data-travel-cover] canvas[role="img"], [data-travel]`,
      )
      .evaluateAll(
        (pictures) =>
          pictures.filter((picture) => {
            const box = picture.getBoundingClientRect();
            if (!box.width || !box.height || getComputedStyle(picture).visibility !== "visible") return false;
            for (let part: Element | null = picture; part; part = part.parentElement) {
              const style = getComputedStyle(part);
              if (style.display === "none" || Number(style.opacity) === 0) return false;
            }
            return true;
          }).length,
      );
    expect(visible, `${prefix} at ${at} ms: exactly one game picture paints`).toBe(1);
    await shot(page, `${prefix}-${name}-${mode}`);
  }
}
for (const mode of ["dark", "light"] as const) {
  for (const well of ["start-stage", "start-scrub"] as const) {
    test(`${mode}: ${well} holds from the click, travels once and closes back to the front`, async ({
      workbench: page,
    }) => {
      await page.setViewportSize({ width: 1442, height: 862 });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await prepareArrival(page);
      await theme(page, mode);
      await shot(page, `${well}-resting-${mode}`);
      const source = page.getByTestId(well).first();
      const from = (await source.boundingBox())!;
      await source.click();
      await expect.poll(() => ipcCalls(page, "open_project").then((calls) => calls.length)).toBe(1);
      // A slow engine has not answered yet. Its editor is behind the exact last landing frame.
      await expect(page.locator("[data-travel-cover]")).toBeVisible();
      await expect(page.locator("[data-travel]")).toHaveCount(0);
      await shot(page, `${well}-waiting-${mode}`);
      await page.evaluate(() => window.__arrivalReady());
      await expect(page.locator('[data-travel="in"]')).toBeVisible();
      await expect(picture(page)).toHaveAttribute("data-step", await askedStep(page));
      await expect(picture(page)).toHaveCSS("visibility", "hidden");
      const to = await picture(page).evaluate((element) => element.getBoundingClientRect().toJSON());
      const flight = await page.evaluate(() => {
        const effect = window.__arrivalAnimations[0]!.effect as KeyframeEffect;
        return { frames: effect.getKeyframes(), duration: effect.getTiming().duration };
      });
      expect(flight.duration).toBe(420);
      for (const [i, box] of [from, to].entries()) {
        const frame = flight.frames[i]!;
        for (const [property, value] of Object.entries({
          left: box.x,
          top: box.y,
          width: box.width,
          height: box.height,
        }))
          expect(parseFloat(String(frame[property]))).toBeCloseTo(value, 1);
      }
      await frames(page, well, mode);
      await finishArrival(page);
      await expect(page.locator("[data-travel], [data-travel-cover]")).toHaveCount(0);
      await expect(picture(page)).toBeVisible();
      await expect(page.locator("#root [data-agent-composer]")).toBeVisible();
      await shot(page, `${well}-settled-${mode}`);
      await closeArrival(page);
      await expect(page.locator('[data-travel="back"]')).toBeVisible();
      await expect(page.getByTestId("start-stage")).toHaveCSS("visibility", "hidden");
      await frames(page, `${well}-back`, mode);
      await finishArrival(page);
      await expect(page.locator("[data-travel], [data-travel-cover]")).toHaveCount(0);
      await expect(page.getByTestId("start-stage")).toBeVisible();
      await expect(page.getByTestId("start-continue")).toBeVisible();
      for (const well of ["start-stage", "start-scrub"])
        await expect(page.getByTestId(well).first().locator("img")).toBeVisible();
      await shot(page, `${well}-back-settled-${mode}`);
    });
  }
  test(`${mode}: reduced motion holds still in both directions`, async ({ workbench: page }) => {
    await page.setViewportSize({ width: 1442, height: 862 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prepareArrival(page, false);
    await theme(page, mode);
    await page.getByTestId("start-stage").click();
    await expect(picture(page)).toHaveAttribute("data-step", await askedStep(page));
    await expect(picture(page)).toBeVisible();
    await expect(page.locator("[data-travel], [data-travel-cover]")).toHaveCount(0);
    await shot(page, `reduced-${mode}`);
    await closeArrival(page);
    await expect(page.getByTestId("start-stage")).toBeVisible();
    await expect(page.locator("[data-travel], [data-travel-cover]")).toHaveCount(0);
    await shot(page, `reduced-back-${mode}`);
  });
  for (const reply of ["late", "refused", "never"] as const) {
    test(`${mode}: a ${reply} saved moment keeps the conversation working`, async ({ workbench: page }) => {
      await page.setViewportSize({ width: 1442, height: 862 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await prepareArrival(page, false);
      await theme(page, mode);
      await page.evaluate((reply) => {
        const h = window.__ipc.handlers;
        const back = h.engine_come_back!;
        h.engine_come_back =
          reply === "refused"
            ? () => {
                throw new Error("The saved moment is unavailable");
              }
            : (args) =>
                new Promise((resolve) => {
                  window.__answerReturn = () => resolve(back(args));
                });
      }, reply);
      await page.getByTestId("start-stage").click();
      await expect(
        page.getByText(
          reply === "refused"
            ? "The saved moment could not be opened. You can play from here."
            : "Opening the saved moment…",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page.locator("#root [data-agent-composer]")).toBeVisible();
      await shot(page, `return-${reply}-${mode}`);
      if (reply === "late") {
        await page.evaluate(() => window.__answerReturn());
        await expect(picture(page)).toHaveAttribute("data-step", await askedStep(page));
        await shot(page, `return-recovered-${mode}`);
      }
      // Even an unanswered return can leave through the ordinary Close Project action.
      await closeArrival(page);
      await expect(page.getByTestId("start-stage")).toBeVisible();
      await healthy(page);
    });
  }
}
