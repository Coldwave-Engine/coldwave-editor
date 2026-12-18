/**
 * The start screen as it opens (`startComposer` "focused", the default): no
 * panel at the right; a short field, centred with air over it, three lines tall and growing to five, one quiet line
 * under it with the way to set up an agent; under it one band the page's full width: the stage
 * with the game's words beside it, the finished games as a strip in a well of their own, and
 * your games as a shelf across the band. Once the agent starts on the game said there, the field
 * travels to the foot of the panel where the game's conversation stands. With START_SHOTS
 * naming a folder, it shoots the screen at each size, dark, and light at 1440.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, picturesReady, test } from "./fixtures";
import { stubHome, theme, type HomeOptions } from "./homeFixture";
import { FOUND, FOUND_NOW } from "./foundFixture";

const SHOTS = process.env.START_SHOTS;

async function focused(page: Page, size: { width: number; height: number }, options: HomeOptions) {
  await page.clock.setFixedTime(new Date(FOUND_NOW));
  await page.setViewportSize(size);
  await stubHome(page, { found: FOUND, place: "focused", ...options });
  const land = page.getByTestId("start-landing");
  await expect(land).toHaveAttribute("data-place", "focused");
  return land;
}

const box = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!;

for (const size of [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 900, height: 862 },
]) {
  test(`at ${size.width} by ${size.height}: a short field, centred over the game in front, and no panel`, async ({
    workbench: page,
  }) => {
    const land = await focused(page, size, { noGames: true, noAgent: true });
    await expect(page.getByRole("listbox", { name: "Your games" }).getByRole("option")).toHaveCount(6);
    const ask = land.getByTestId("start-ask");
    const field = await box(land.getByTestId("start-composer"));
    const stage = await box(page.getByTestId("start-play"));
    const list = await box(page.getByRole("listbox", { name: "Finished games to start from" }));
    // 680 at most, three lines tall, in the middle of the page, over the stage.
    expect(field.width).toBeLessThanOrEqual(680);
    expect(field.width).toBeGreaterThanOrEqual(Math.min(640, size.width - 60));
    expect(field.height).toBeGreaterThanOrEqual(74);
    expect(field.height).toBeLessThanOrEqual(78);
    const inside = await land.evaluate((el) => el.firstElementChild!.clientWidth);
    expect(Math.abs(field.x + field.width / 2 - inside / 2)).toBeLessThanOrEqual(1);
    expect(field.y + field.height).toBeLessThan(stage.y);
    expect(list.y).toBeGreaterThan(stage.y + stage.height);
    // Air over it: the screen's focal point, clear of the bar, under its own title.
    expect(field.y).toBeGreaterThanOrEqual(size.width > 1200 ? 150 : 110);
    await expect(ask.getByRole("heading", { name: "Say the game you want" })).toBeVisible();
    // Under it one band the page's width: the stage at its left edge, the strip and the shelf across it.
    const shelf = await box(page.getByRole("listbox", { name: "Your games" }));
    expect(Math.abs(stage.x - list.x)).toBeLessThanOrEqual(11);
    expect(Math.abs(list.x + list.width - (shelf.x + shelf.width))).toBeLessThanOrEqual(1);
    expect(shelf.y).toBeGreaterThan(list.y + list.height);
    // No panel at the right: the page has the whole width.
    await expect(land.locator("aside[data-testid=start-ask]")).toHaveCount(0);
    expect(list.x + list.width).toBeGreaterThan(size.width * 0.6);
    // One quiet line under it, with the way to set up an agent as a link in it.
    const none = ask.getByTestId("start-no-agent");
    await expect(none).toContainText("No coding agent is set up");
    const link = await box(none.getByRole("button", { name: "Set one up…" }));
    expect(link.y).toBeGreaterThan(field.y + field.height);
    expect(link.y + link.height).toBeLessThan(stage.y);
    await land.getByRole("textbox", { name: "Say the game you want" }).fill("a maze with a lantern");
    await expect(land.getByRole("button", { name: "Send" })).toBeDisabled();
    // It grows with the words, to five lines, and no further.
    await land.getByRole("textbox", { name: "Say the game you want" }).fill("a\nb\nc\nd");
    const four = await box(land.getByTestId("start-composer"));
    expect(four.height).toBeGreaterThan(field.height + 10);
    await land.getByRole("textbox", { name: "Say the game you want" }).fill("a\nb\nc\nd\ne\nf\ng\nh");
    expect((await box(land.getByTestId("start-composer"))).height).toBeLessThanOrEqual(112);
    await land.getByRole("textbox", { name: "Say the game you want" }).fill("");
    // The words of what plays stand under the picture, never on it.
    expect((await box(page.getByTestId("start-caption"))).y).toBeGreaterThanOrEqual(stage.y + stage.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    for (const mode of size.width === 1440 ? (["dark", "light"] as const) : (["dark"] as const)) {
      await theme(page, mode);
      await picturesReady(page.locator("body"), "the start screen's pictures");
      await page.screenshot({
        path: `${SHOTS}/start-B-focused-${size.width}x${size.height}-${mode}.png`,
        animations: "disabled",
      });
    }
  });
}

test("once the agent starts on the game said there, the field travels to the panel where its conversation stands", async ({
  workbench: page,
}) => {
  const land = await focused(page, { width: 1440, height: 900 }, { noGames: true });
  const say = land.getByRole("textbox", { name: "Say the game you want" });
  await say.fill("a maze with a lantern");
  await say.press("Enter");
  // Named first, as any described game is; then made with the agent.
  const make = page.getByRole("button", { name: /^Make it with Claude Code/ });
  await expect(make).toBeVisible();
  const from = await box(land.getByTestId("start-composer"));
  await make.click();
  const copy = page.getByTestId("start-handoff");
  await expect(copy).toHaveCount(1);
  // It leaves from the field, with the words in it, for the foot of the panel at the right:
  // 10 in from the panel's edges, as the game's composer stands (340 wide at 1440).
  const travel = await copy.evaluate((el) => {
    const frames = (el.getAnimations()[0]!.effect as KeyframeEffect).getKeyframes();
    return { first: frames[0], last: frames.at(-1), words: el.querySelector("textarea")!.value };
  });
  expect(travel.words).toBe("a maze with a lantern");
  expect([travel.first!.left, travel.first!.top]).toEqual([`${from.x}px`, `${from.y}px`]);
  expect([travel.last!.left, travel.last!.top, travel.last!.width, travel.last!.height]).toEqual([
    `${1440 - 340 + 10}px`,
    `${900 - 10 - 70}px`,
    `${340 - 20}px`,
    "70px",
  ]);
  // Then it fades, and is gone.
  await expect(copy).toHaveCount(0, { timeout: 5000 });
});
