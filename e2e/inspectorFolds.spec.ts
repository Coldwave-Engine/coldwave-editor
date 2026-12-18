/**
 * A folded part of the docked Inspector opens and folds by a press on its words, and what is not
 * seen at its head's end takes no press. The walker of the stubbed game, as the pinned engine
 * lists it: its Mover is under its Body, as the frame has them.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id as string, arg);
    },
    [id, arg] as const,
  );
/** A folded part's words, at its head's end. */
const said = (page: Page, part: string) =>
  inspector(page).getByRole("region", { name: part }).locator("div > span").first();

async function openWalker(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await run(page, "studio.showInspector");
  await run(page, "studio.selectEntity", "e8.0");
}

test("a press on a folded part's words folds and unfolds it: what is not seen at the head's end takes no press", async ({
  workbench: page,
}) => {
  await openWalker(page);
  const panel = inspector(page);
  await panel.getByRole("button", { name: "Body", exact: true }).click();
  const mover = panel.getByRole("region", { name: "Mover" });
  const head = panel.getByRole("button", { name: "Walking", exact: true });
  const end = panel.getByRole("button", { name: "Remove Mover" }).locator("xpath=..");
  await expect(head).toHaveAttribute("aria-expanded", "false");

  // Not pointed at: "Remove" is not seen, and takes no press.
  await page.mouse.move(0, 0);
  await expect(end).toHaveCSS("opacity", "0");
  await expect(end).toHaveCSS("pointer-events", "none");
  // The right end of the words, where "Remove" lies when it is seen: the head itself is there.
  const words = (await said(page, "Mover").boundingBox())!;
  const at = { x: words.x + words.width - 4, y: words.y + words.height / 2 };
  const rested = (await end.boundingBox())!;
  expect(at.x).toBeGreaterThan(rested.x);
  expect(
    await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-expanded"),
      at,
    ),
  ).toBe("false");

  // A press there, as a person arrives and presses: the part unfolds, and is not taken off.
  await page.mouse.click(at.x, at.y);
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(mover.getByRole("textbox", { name: "Mover slope" })).toBeVisible();
  await page.mouse.move(0, 0);
  await page.mouse.click(at.x, at.y);
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(mover).toBeVisible();
  expect(await ipcCalls(page, "engine_edit_part")).toEqual([]);

  // Pointed at for a moment, "Remove" is seen and can be pressed; so it is with the keyboard on it.
  await expect(end).toHaveCSS("opacity", "1");
  await expect(end).toHaveCSS("pointer-events", "auto");
  await page.mouse.move(0, 0);
  await expect(end).toHaveCSS("pointer-events", "none");
  await panel.getByRole("button", { name: "Remove Mover" }).focus();
  await expect(end).toHaveCSS("opacity", "1");
  await expect(end).toHaveCSS("pointer-events", "auto");
});
