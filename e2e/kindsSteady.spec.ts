/**
 * A thing's kind in Things and in Find is what its parts draw, as the engine lists the things
 * with each part (`world.entities {with}`), read with the things themselves. What is in the
 * picture at a moment (`frame.in`) does not decide it: the real app once opened a game on a flat list
 * all marked Unseen, grouped seconds later, and a 3D game's Solids 20 become Unseen 38 after a
 * Why? on a pixel.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, type StudioEngineOptions } from "./studioFixture";

async function openGame(page: Page, options: StudioEngineOptions, before: () => Promise<void>) {
  await stubDesktop(page);
  await stubStudioEngine(page, options);
  await before();
  await detectStudioProject(page);
}

const list = (page: Page) => page.getByRole("region", { name: "Things" }).getByRole("listbox", { name: "Things" });

/** What the engine draws in the picture, answered as `answer` says from now on. */
async function boxes(page: Page, answer: "never" | "nothing") {
  await page.evaluate((answer) => {
    const h = window.__ipc.handlers;
    h.engine_boxes = answer === "never" ? () => new Promise(() => {}) : () => [];
  }, answer);
}

test("Things are grouped by kind from the first paint, before the picture says what it draws", async ({
  workbench: page,
}) => {
  await openGame(page, { crowd: 172, camera: true }, () => boxes(page, "never"));
  await expect(page.getByTestId("studio-things")).toHaveText("181");
  // The picture has not answered, and never will: the kinds are the parts'.
  await expect(list(page).locator("[data-kind]")).toHaveText([/^Pictures\s*173$/, /^Shapes\s*5$/]);
  await expect(list(page).getByRole("option", { name: "view", exact: true })).toBeVisible();
});

test("a thing keeps its kind when the picture no longer draws it", async ({ workbench: page }) => {
  await openGame(page, { crowd: 172, camera: true }, async () => {});
  const kinds = list(page).locator("[data-kind]");
  await expect(kinds).toHaveText([/^Pictures\s*173$/, /^Shapes\s*5$/]);
  // Nothing is in the picture now (the eye looks elsewhere, as after a Why? on a pixel), and
  // the game stands at another step: the picture is read again, and the kinds are as they were.
  await boxes(page, "nothing");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.step");
  });
  await expect(page.getByText(/step 1\b/).first()).toBeVisible();
  await expect(kinds).toHaveText([/^Pictures\s*173$/, /^Shapes\s*5$/]);
  // Find calls a thing by its kind too: the player, drawn as a rectangle, is a shape.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("player");
  const found = page
    .getByRole("dialog")
    .getByRole("option", { name: /player/ })
    .first();
  await expect(found).toContainText("Shapes");
  await expect(found).not.toContainText("Unseen");
});
