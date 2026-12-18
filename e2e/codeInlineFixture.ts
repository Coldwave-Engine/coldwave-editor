/**
 * Code's inline layer on the stubbed game, for its specs (codeInline.spec.ts, codeKeys.spec.ts): the
 * script reading the game's `tuning.speed`, its lines that set the player's fields, the text and its
 * lines, the caret put on a line, a thing picked, and what the engine was asked.
 */
import type { Locator, Page } from "@playwright/test";
import { box, SCRIPT } from "./codeFixture";
import { ipcCalls } from "./fixtures";
import type { StudioGame } from "./studioFixtureFiles";

/** The script reading the game's `tuning.speed` where it moves the player sideways. */
const MOVES = '    x += input.get(0, "move_x") * TUNING.run_speed * dt';
export const TUNED = SCRIPT.replace(MOVES, '    x += input.get(0, "move_x") * tuning.speed * dt');
export const SET_X = '    set(player, "Transform", "x", x)';
export const SET_VY = '    set(player, "Player", "vy", vy)';
export const lineOf = (script: string, text: string) => 1 + script.split("\n").indexOf(text);

export const text = (page: Page) => page.locator("[data-editor-area] .cm-editor");
export const line = (page: Page, has: string) => text(page).locator(".cm-line", { hasText: has }).first();
export const sets = async (page: Page) => (await ipcCalls(page, "engine_tuning_set")).map((c) => [c.name, c.value]);
export const lastCall = (page: Page, command: string) =>
  page.evaluate((command) => window.__ipc.calls.findLast((c) => c.cmd === command)?.args ?? null, command);

/** The game's numbers as the engine lists them, the same ones `tuning.set` changes. */
export async function tunedGame(page: Page) {
  await page.evaluate(() => {
    const code = (window as unknown as { __code: { tuning: StudioGame["tuning"] } }).__code;
    (window as unknown as { __studioGame: StudioGame }).__studioGame.tuning = code.tuning;
    (window as unknown as { __studioGame: StudioGame }).__studioGame.tuningUses = {
      speed: [
        { column: 0, file: "game.toml", how: "project", line: 6 },
        { column: 33, file: "demo.luau", how: "tuning", line: 30 },
      ],
    };
  });
}

/** The caret at the start of `on`'s text, the text focused. */
export async function caretOn(page: Page, on: Locator) {
  await on.scrollIntoViewIfNeeded();
  const at = await box(on);
  await page.mouse.click(at.x + 40, at.y + at.height / 2);
  await page.keyboard.press("Home");
}

export async function pick(page: Page, entity: string | null) {
  await page.evaluate(async (entity) => {
    const actions = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ actions)).executeAction("studio.selectEntity", entity);
  }, entity);
}
