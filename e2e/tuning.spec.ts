/**
 * The game's numbers changed while it runs (rest frame 4): a number is scrubbed by dragging its
 * name or its value, moved by the arrow keys or typed over, and the game takes it at once
 * through the engine's door; a number the project file does not have yet is marked with what
 * the file has, and "Write it" writes them as one step that Undo takes back. The stubbed door
 * answers as the host does over the pinned engine, its refusals in the engine's words.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures of the card there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

/** A game of three numbers: one with a range and a step, one whole, one with places. */
const GAME_TOML = [
  'name = "First 2D"',
  'scene = "demo.toml"',
  'scripts = ["demo.luau"]',
  "",
  "# The numbers the game is tuned by.",
  "[tuning]",
  "speed = 48 # across",
  "jump = { value = 280, min = 100, max = 500, step = 20 }",
  "bounce = 0.92",
  "",
].join("\n");

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((text) => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    game.files[`${game.root}/game.toml`] = text;
    // As `game.info` lists them: by name.
    game.tuning = [
      { name: "bounce", value: 0.92, default: 0.92, min: null, max: null, step: null },
      { name: "jump", value: 280, default: 280, min: 100, max: 500, step: 20 },
      { name: "speed", value: 48, default: 48, min: null, max: null, step: null },
    ];
    game.tuningUses = { speed: [{ column: 15, file: "demo.luau", how: "tuning", line: 12 }] };
  }, GAME_TOML);
  await detectStudioProject(page);
}

const card = (page: Page) => page.locator('section[aria-label="Inspector"]').getByTestId("studio-game-card");
const row = (page: Page, name: string) => card(page).locator(`[data-tuning="${name}"]`);
const value = (page: Page, name: string) => row(page, name).getByRole("spinbutton", { name: `tuning.${name}` });
const line = (page: Page) => card(page).getByTestId("studio-tuning-line");
const projectFile = (page: Page) =>
  page.evaluate(() => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    return game.files[`${game.root}/game.toml`]!;
  });
const sets = async (page: Page) => (await ipcCalls(page, "engine_tuning_set")).map((c) => [c.name, c.value] as const);

/** Drags from the middle of `on` by `dx` pixels, in steps, as a hand does. */
async function drag(page: Page, on: Locator, dx: number) {
  const at = (await on.boundingBox())!;
  const x = at.x + at.width / 2;
  const y = at.y + at.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 8 });
  await page.mouse.up();
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const look of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, look);
    await expect(page.locator("html")).toHaveAttribute("data-theme", look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
}

test("the numbers stand as the project file writes them, each with its range in reach", async ({ workbench: page }) => {
  await openGame(page);
  // The engine lists them by name; the card keeps the file's order.
  await expect(card(page).locator("[data-tuning]")).toHaveText(["speed48Why?", "jump280Why?", "bounce0.92Why?"]);
  await expect(value(page, "jump")).toHaveAttribute("aria-valuemin", "100");
  await expect(value(page, "jump")).toHaveAttribute("aria-valuemax", "500");
  await expect(value(page, "jump")).toHaveAttribute("title", "100 – 500 · in steps of 20");
  await expect(value(page, "speed")).not.toHaveAttribute("title");
  await expect(line(page)).toHaveText("game.toml has every number as it runs");
  // The name and the value say they scrub; the digits say they are typed over.
  await expect(row(page, "speed").locator("span").first()).toHaveCSS("cursor", "ew-resize");
  await expect(value(page, "speed")).toHaveCSS("cursor", "ew-resize");
  await expect(value(page, "speed").locator("span")).toHaveCSS("cursor", "text");
});

test("dragging a number's name scrubs it: the game takes it at once and no file is written", async ({
  workbench: page,
}) => {
  await openGame(page);
  await expect(row(page, "speed")).toContainText("48");
  // Four pixels a notch, a notch one for a whole number: 32 pixels is 8.
  await drag(page, row(page, "speed").locator("span").first(), 32);
  await expect(value(page, "speed")).toHaveText("56");
  expect((await sets(page)).at(-1)).toEqual(["speed", 56]);
  expect(await projectFile(page)).toBe(GAME_TOML);
  // Marked with what the file has, and named on the line with "Write it".
  await expect(value(page, "speed")).toHaveAttribute("data-changed", "true");
  await expect(value(page, "speed")).toHaveAttribute("title", "Set while the game runs: game.toml has 48");
  await expect(line(page)).toHaveText("speed is not yet in game.tomlWrite it");
  // The dock says it as rest frame 4: the value, the step it was set at, what the file has.
  await expect(page.getByText("tuning.speed is 56 · set at step 0 · game.toml has 48")).toBeVisible();
  await shoot(page, "R4-said");
  // "Why?" says whose hand and at which step, as the engine answered.
  await row(page, "speed").getByRole("button", { name: "Why is speed so?" }).click();
  const why = card(page).getByTestId("studio-tuning-why");
  await expect(why).toContainText("tuning.speed is 56");
  await expect(why).toContainText("since step 0");
  await expect(why.locator('[data-why="set"]')).toHaveText(
    "Set byyou at step 0, while the game ran. game.toml:7 has 48.",
  );
  await shoot(page, "R4-scrubbed");
  await page.keyboard.press("Escape");
  // The value drags too, by the file's step and never past its range.
  await drag(page, value(page, "jump"), 9);
  await expect(value(page, "jump")).toHaveText("320");
  await drag(page, value(page, "jump"), 400);
  await expect(value(page, "jump")).toHaveText("500");
  expect((await sets(page)).every(([name, to]) => name !== "jump" || (to as number) <= 500)).toBe(true);
  await expect(line(page)).toHaveText("2 numbers are not yet in game.tomlWrite them");
});

test("the keyboard moves a number a notch, and a value pressed is typed over", async ({ workbench: page }) => {
  await openGame(page);
  await value(page, "bounce").focus();
  await page.keyboard.press("ArrowUp");
  await expect(value(page, "bounce")).toHaveText("0.93");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(value(page, "bounce")).toHaveText("0.91");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(value(page, "bounce")).toHaveText("1.01");
  // Enter types over it; Escape leaves it as it was.
  await page.keyboard.press("Enter");
  const typed = row(page, "bounce").getByRole("textbox", { name: "tuning.bounce" });
  await expect(typed).toBeFocused();
  await typed.fill("0.5");
  await page.keyboard.press("Escape");
  await expect(value(page, "bounce")).toHaveText("1.01");
  await expect(value(page, "bounce")).toBeFocused();
  await page.keyboard.press("Enter");
  await typed.fill("0.5");
  await page.keyboard.press("Enter");
  await expect(value(page, "bounce")).toHaveText("0.5");
  expect((await sets(page)).at(-1)).toEqual(["bounce", 0.5]);
  // Pressed with the pointer and not dragged, the value is typed over as well.
  await value(page, "speed").click();
  const speed = row(page, "speed").getByRole("textbox", { name: "tuning.speed" });
  await speed.fill("60");
  await page.keyboard.press("Enter");
  await expect(value(page, "speed")).toHaveText("60");
  // What is not a number sets nothing.
  const before = (await sets(page)).length;
  await value(page, "speed").click();
  await speed.fill("fast");
  await page.keyboard.press("Enter");
  await expect(value(page, "speed")).toHaveText("60");
  expect((await sets(page)).length).toBe(before);
});

test("a value outside a number's range is refused in the engine's words and nothing changes", async ({
  workbench: page,
}) => {
  await openGame(page);
  await value(page, "jump").click();
  await row(page, "jump").getByRole("textbox", { name: "tuning.jump" }).fill("9999");
  await page.keyboard.press("Enter");
  const refused = card(page).getByTestId("studio-tuning-refused");
  await expect(refused).toHaveText(
    "E0435: the tuning value `jump` cannot be 9999: it is from 100 to 500. The project file says what it may be, under `[tuning]`: change `min` and `max` there, or set a value inside them. Nothing was changed.",
  );
  await expect(refused).toHaveAttribute("role", "alert");
  await expect(value(page, "jump")).toHaveText("280");
  await expect(value(page, "jump")).toHaveAttribute("aria-invalid", "true");
  await expect(line(page)).toHaveText("game.toml has every number as it runs");
  await shoot(page, "R4-refused");
  // The next value it takes shuts the words.
  await value(page, "jump").focus();
  await page.keyboard.press("ArrowUp");
  await expect(value(page, "jump")).toHaveText("300");
  await expect(refused).toHaveCount(0);
});

test("Write it writes the numbers that run into the project file as one step, and Undo takes it back", async ({
  workbench: page,
}) => {
  await openGame(page);
  await value(page, "speed").focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowUp");
  await value(page, "jump").focus();
  await page.keyboard.press("ArrowUp");
  await expect(line(page)).toHaveText("2 numbers are not yet in game.tomlWrite them");
  const write = line(page).getByRole("button", { name: "Write them" });
  await expect(write).toHaveAttribute("title", "Write [tuning] as it runs to game.toml, as one undo step");
  // The frame's quiet go: the code face, underlined, at the line's end.
  await expect(write).toHaveCSS("font-size", "10.5px");
  await expect(write).toHaveCSS("text-decoration-line", "underline");
  await shoot(page, "R4-to-write");
  await write.focus();
  await page.keyboard.press("Enter");
  await expect(line(page)).toHaveText("game.toml has every number as it runs");
  // Only the numbers' own characters changed: every comment and line stays.
  expect(await projectFile(page)).toBe(
    GAME_TOML.replace("speed = 48 # across", "speed = 56 # across").replace("value = 280,", "value = 300,"),
  );
  expect((await ipcCalls(page, "engine_tuning_write")).map((c) => c.names)).toEqual([null]);
  await expect(page.getByText("Wrote game.toml · [tuning] as it runs · one undo step")).toBeVisible();
  await expect(value(page, "speed")).not.toHaveAttribute("data-changed");
  await shoot(page, "R4-written");
  // One Undo puts the file back byte for byte; the numbers keep running as set, so they are to write again.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.step.undo");
  });
  await expect.poll(() => projectFile(page)).toBe(GAME_TOML);
  await expect(line(page)).toHaveText("2 numbers are not yet in game.tomlWrite them");
  await expect(value(page, "speed")).toHaveText("56");
  expect((await ipcCalls(page, "engine_trial_undo")).length).toBe(1);
});
