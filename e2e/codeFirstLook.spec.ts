/**
 * The text among a game's files is drawn in the kit's look (12 on 18, CodeText.css) from its
 * first line: the look used to come with the Code layout's dock, a module loaded a moment after
 * the editor, so the lines were first drawn 22 tall and then jumped to 18, the editor 8 higher.
 * Held here: the height of the first line the page ever has in the editor's area is the height
 * its lines settle at, and that is the look's 18.
 */
import { openCode } from "./codeFixture";
import { expect, test } from "./fixtures";

test.setTimeout(60_000);

test("the code's first line is drawn at the height its lines settle at", async ({ workbench: page }) => {
  // Watched from before the game opens: the first line in the editor's area, as it is first laid out.
  await page.evaluate(() => {
    const seen = window as unknown as { __firstLine: number | null };
    seen.__firstLine = null;
    new MutationObserver((_, watch) => {
      const line = document.querySelector<HTMLElement>("[data-editor-area] .cm-editor .cm-line");
      if (!line) return;
      seen.__firstLine = line.getBoundingClientRect().height;
      watch.disconnect();
    }).observe(document.documentElement, { subtree: true, childList: true });
  });
  await openCode(page);
  const lines = page.locator("[data-editor-area] .cm-editor .cm-line");
  await expect(lines.first()).toBeVisible();
  // Settled: what the lines are once everything the Code layout loads has come.
  await expect
    .poll(() => lines.first().evaluate((el) => el.getBoundingClientRect().height), { timeout: 5000 })
    .toBe(18);
  await page.waitForTimeout(1500);
  const [first, settled] = await page.evaluate(() => [
    (window as unknown as { __firstLine: number | null }).__firstLine,
    document.querySelector("[data-editor-area] .cm-editor .cm-line")!.getBoundingClientRect().height,
  ]);
  expect(settled).toBe(18);
  expect(first).toBe(settled);
});
