/** The transport at rest as it narrows. Beside the code (340) it is the Editor frame's Code state:
 *  the keys and the whole clock, and neither Loop, the speed, the test line nor Record. In a narrow
 *  picture column of the Game layout the test line and Record are their marks alone, their words in
 *  their titles; side by side at the kit's spacing, nothing on top of the other, nothing cut. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [mode, label] of [
    ["dark", "dusk"],
    ["light", "dawn"],
  ] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${label}.png`, animations: "disabled" });
  }
}

test("beside the code the transport keeps the keys and the whole clock; a narrow picture column folds the test and Record to marks", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  const transport = game.locator("..");
  const said = transport.getByRole("group", { name: "The game's test" });
  await expect(said).toHaveText("The run is the test, and it passes");
  // The Game layout's transport (852): everything whole, the clock with its "of".
  await expect(transport.getByText(/^of 0:10\.0/)).toBeVisible();
  await sideBySide(page);
  await shots(page, "transport-game");
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await expect(transport).toBeVisible();
  const record = transport.getByRole("button", { name: "Record this run" });
  // Beside the code, at 340: the frame's four keys and "0:00.0 of 0:10.0 · step 0", nothing else.
  expect(Math.round((await transport.boundingBox())!.width)).toBe(340);
  await expect(transport.getByText(/^of 0:10\.0/)).toBeVisible();
  for (const gone of [
    said,
    record,
    game.getByRole("button", { name: "Loop", exact: true }),
    game.getByRole("button", { name: /^Speed/ }),
  ]) {
    await expect(gone).toBeHidden();
  }
  const clock = (await transport.getByLabel("Step counter").boundingBox())!;
  const within = (await transport.boundingBox())!;
  expect(clock.x + clock.width).toBeLessThanOrEqual(within.x + within.width - 8);
  await shots(page, "transport-code");
  // The Game layout again: the whole words are the text and the title; narrowed, what is drawn is the mark.
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  await expect(said).toHaveText("The run is the test, and it passes");
  await expect(said.locator("[title]")).toHaveAttribute("title", /^The run is the test, and it passes/);
  await expect(record).toHaveAttribute("title", "Record this run; it becomes a test that replays it");
  await transport.evaluate((el: HTMLElement) => (el.style.width = "340px"));
  await sideBySide(page);
  expect((await said.boundingBox())!.width).toBeLessThan(24);
  expect((await record.boundingBox())!.width).toBeLessThan(40);
  expect(await record.evaluate((el) => getComputedStyle(el).paddingLeft)).toBe("10px");
  expect(await record.evaluate((el) => getComputedStyle(el.previousElementSibling!).display)).not.toBe("none");
  await expect(transport.getByText(/^of 0:10\.0/)).toBeHidden();
  // The frame's two steps, on the picture column: under 700 the marks, under 800 the clock's time alone.
  const at = async (width: number, words: boolean, of: boolean) => {
    await transport.evaluate((el: HTMLElement, width) => (el.style.width = `${width}px`), width);
    await expect.poll(async () => (await said.boundingBox())!.width > 150).toBe(words);
    await expect(transport.getByText(/^of 0:10\.0/)).toBeVisible({ visible: of });
    await sideBySide(page);
    for (const part of [said, record]) {
      expect(await part.evaluate((el) => el.scrollWidth <= el.clientWidth + 0.5)).toBe(true);
    }
  };
  await at(699, false, false);
  await at(700, true, false);
  await at(750, true, false);
  await at(799, true, false);
  await at(800, true, true);
  await at(852, true, true);
  // As a person sees it: the Game layout in a window whose picture column is 750.
  await transport.evaluate((el: HTMLElement) => (el.style.width = ""));
  await page.setViewportSize({ width: 1340, height: 862 });
  await expect.poll(async () => Math.round((await transport.boundingBox())!.width)).toBe(750);
  await expect(transport.getByText(/^of 0:10\.0/)).toBeHidden();
  await expect.poll(async () => (await said.boundingBox())!.width).toBeGreaterThan(150);
  await sideBySide(page);
  await shots(page, "transport-750");
});

/** The transport's parts side by side inside it: the keys, the clock, the test line, Record. */
async function sideBySide(page: Page) {
  const game = page.getByRole("toolbar", { name: "Game" });
  const transport = game.locator("..");
  const box = (await transport.boundingBox())!;
  const order = [
    game.getByRole("button", { name: "Loop", exact: true }),
    game.getByRole("button", { name: /^Speed/ }),
    transport.getByLabel("Step counter"),
    transport.getByRole("group", { name: "The game's test" }),
    transport.getByRole("button", { name: "Record this run" }),
  ];
  let end = box.x;
  for (const part of order) {
    const at = (await part.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(end - 0.5);
    end = at.x + at.width;
  }
  expect(end).toBeLessThanOrEqual(box.x + box.width + 0.5);
}
