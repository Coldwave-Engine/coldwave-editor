/**
 * Why? after a value set by hand and taken back with Undo, when the engine kept no write under
 * the two: it is not known who wrote what stands, and the card never offers the undone value
 * as what it was before ("Before 140.0 at step 3281" after ⌘Z, a value that no
 * longer stood anywhere). The stubbed engine answers `blame.value` as r289 answers it then: the
 * taking back is one more write by the same hand over the 140, and the set under it is the
 * oldest write it kept.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id as string, arg);
    },
    [id, arg] as const,
  );

test("Why? on a value set and taken back says the writer is not known, and never the undone value before it", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const n = (value: number) => ({ kind: "number", value });
    const hand = (first: number, old: number, to: number) => ({
      kind: "client",
      file: null,
      line: null,
      function: null,
      callers: [],
      system: null,
      who: "You",
      agent: false,
      first,
      last: first,
      writes: 1,
      old: n(old),
      new: n(to),
    });
    h.engine_blame_value = () => ({
      step: 3282,
      value: n(120),
      since: 3270,
      writer: hand(3282, 140, 120),
      history: [hand(3282, 140, 120), hand(3281, 120, 140)],
    });
  });
  await detectStudioProject(page);
  await run(page, "studio.selectEntity", "e3.0");
  await run(page, "studio.why.value", { component: "Transform", field: "x" });
  const card = page.getByTestId("studio-why");
  await expect(card).toBeVisible();
  await expect(card.locator('[data-why="before"]')).toContainText("not known: before the game was watched");
  await expect(card).toContainText("not known: written before the game was watched");
  await expect(card).not.toContainText("140");
});
