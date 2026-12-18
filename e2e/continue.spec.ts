/**
 * Continue: a game opened from the landing comes back to the moment it was left, by playing
 * what was played; one whose files changed since stands at its start and says why.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const display = (page: Page) => page.getByRole("img", { name: "The game" });

async function pictureDrawn(page: Page, step: number) {
  await expect(display(page)).toHaveAttribute("data-step", String(step));
  await expect
    .poll(() =>
      display(page).evaluate((canvas: HTMLCanvasElement) => {
        // Drawn, not only sized: the middle of the real picture is not empty.
        const pixel = canvas.getContext("2d")!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
        return pixel[3] === 255 ? canvas.width : 0;
      }),
    )
    .toBe(960);
}

test("Continue comes back to the moment a game was left, or says its files changed since", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  // The moment a game was left: kept when its picture is, and come back to on Continue by
  // playing it again (`window.__kept`: the step it comes back to; null, a game whose files
  // changed since, which stands at its start).
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    h.engine_keep_moment = () => null;
    h.engine_come_back = () => {
      const kept = (window as unknown as { __kept?: number | null }).__kept ?? null;
      if (kept === null) {
        h.engine_reset!({});
        return null;
      }
      return h.engine_seek_recorded!({ step: kept });
    };
  });
  const askContinue = (kept: number | null) =>
    page.evaluate(async (kept) => {
      (window as unknown as { __kept: number | null }).__kept = kept;
      const projectPath = "/src/platform/project.ts";
      const root: string = (await import(/* @vite-ignore */ projectPath)).useProject.getState().project.root;
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction("studio.game.openWhereLeft", { folder: root });
    }, kept);
  await askContinue(240);
  expect(await ipcCalls(page, "engine_come_back")).toEqual([]);
  await detectStudioProject(page);
  await expect.poll(() => ipcCalls(page, "engine_come_back").then((c) => c.length)).toBe(1);
  await pictureDrawn(page, 240);
  // The same ask of a game whose files changed since: it stands at its start, and the foot says why.
  await askContinue(null);
  await detectStudioProject(page);
  await expect(page.getByText("The game's files changed since; it opens at the start")).toBeVisible();
  await pictureDrawn(page, 0);
});
