/**
 * The rest frames' rows held to the pixel (rest.html 1-3, at 1442 × 862): what each test
 * measures is its frame's, so the place, the ink and the words cannot drift.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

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
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
}

const box = async (of: Locator) => (await of.boundingBox())!;
const tone = (at: Locator, name: string) =>
  at.evaluate((el, name) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${name})`;
    el.append(probe);
    const is = getComputedStyle(probe).color;
    probe.remove();
    return is;
  }, name);
test("R1: a save card's Clear stands 2 in from the card's end, and the dock's tabs after Tests where the frame's are", async ({
  workbench: page,
}) => {
  await openGame(page);
  const tab = page.getByRole("button", { name: "Saves", exact: true });
  await tab.click();
  const saves = page.getByRole("region", { name: "Saves" });
  const profile = saves.getByRole("region", { name: "Save profile" });
  await expect(profile).toContainText("2 values");
  // Rest frame 1: Clear at x 468-514 on a card of 256 from 261.
  const card = await box(profile);
  const clear = await box(profile.getByRole("button", { name: "Clear" }));
  expect(Math.round(card.x + card.width - (clear.x + clear.width))).toBe(2);
  // "Tests 3/3": the count a space after the word, as the frame sets it; Profiler's ink then from
  // 455 (its box from 454.5) and Saves' from 513.
  await expect(page.getByRole("button", { name: /^Tests/ })).toHaveText("Tests 1/1");
  await shots(page, "R1-saves");
  const profiler = await box(page.getByRole("button", { name: "Profiler", exact: true }));
  expect(Math.abs(profiler.x - 454.5)).toBeLessThanOrEqual(0.5);
  expect(Math.round((await box(tab)).x - (profiler.x + profiler.width))).toBe(16);
});
test("R2: while the + menu is open, the dock's + is in the line's own brighter ink, as rest frame 2's", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.getByRole("button", { name: "Add a thing", exact: true }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  const said = page.getByTestId("studio-add-say");
  await expect(said).toHaveText("+ adds to demo, or to the game");
  const mark = said.locator("b");
  expect(await mark.evaluate((el) => getComputedStyle(el).color)).toBe(await tone(mark, "--ink2"));
  await shots(page, "R2-add");
});
test("R3: the name card says the open scene is not changed, the file's name 6 clear of the words, as rest frame 3", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.getByRole("button", { name: "Add a thing", exact: true }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "New scene…" }).click();
  const card = page.getByRole("dialog", { name: "A new scene" });
  await card.getByRole("textbox", { name: "Name" }).fill("level_2");
  const note = card.locator("p").filter({ hasText: "Makes" });
  await expect(note).toHaveText("Makes level_2.toml and adds it to the game's scenes. demo is not changed.");
  const name = note.locator("code");
  const words = await note.evaluate((el) => {
    const range = document.createRange();
    range.setStart(el.firstChild!, 0);
    range.setEnd(el.firstChild!, el.firstChild!.textContent!.length);
    return range.getBoundingClientRect().right;
  });
  expect(Math.round((await box(name)).x - words)).toBe(6);
  await shots(page, "R3-new-scene");
});
