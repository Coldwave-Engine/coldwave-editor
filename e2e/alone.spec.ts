import { compareOff, studioPicturesReady } from "./steadyFixture";
/** Only the conversation: one measure, the composer larger, the game a small live card. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { changeOnTrial, detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import { stubConversation } from "./handsFixture";
import { stubTrialTexts } from "./trialFixture";

const SHOTS = process.env.STUDIO_SHOTS;
const FRAME = { width: 1442, height: 862 };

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
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');
const box = async (of: ReturnType<Page["locator"]>) => (await of.boundingBox())!;

test("the conversation alone keeps one measure, a larger composer, and the game as a small live card", async ({
  workbench: page,
}) => {
  await page.setViewportSize(FRAME);
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const game = page.getByRole("img", { name: "The game", exact: true });
  await expect(game).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, {
    id: "t1",
    asked:
      "The walker leaves the room after a while. Keep it inside, and make the platform something the player can push.",
    status: "ready",
    steps: [
      { title: "Played the run to where the walker leaves", status: "completed" },
      { title: "Changed demo.luau: it turns at the edge", status: "completed", at: "demo.luau" },
      { title: "Played the whole run: it differs from step 362", status: "completed" },
    ],
  });
  await stubTrialTexts(page, {
    "demo.luau": {
      kind: "changed",
      text: true,
      before: "local speed = 4\n",
      after: "local speed = 5\n",
      added: 1,
      removed: 1,
    },
    "demo.toml": {
      kind: "changed",
      text: true,
      before: "[platform]\n",
      after: "[platform]\nBody = 1\n",
      added: 1,
      removed: 0,
    },
  });
  await page.getByRole("textbox", { name: "Message", exact: true }).click();
  await changeOnTrial(page, ["demo.luau", "demo.toml"]);
  const bar = conversation(page).getByRole("group", { name: "A change on trial" });
  await expect(bar).toContainText("2 changes on trial");
  await compareOff(page);
  const composer = conversation(page).locator("[data-agent-composer][data-plain]");
  // Beside the game, in an open conversation: the bar keeps the composer's inset and joins it.
  const [barAt, compAt] = [await box(bar), await box(composer)];
  expect(Math.abs(barAt.x - compAt.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(barAt.width - compAt.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(barAt.y + barAt.height - compAt.y)).toBeLessThanOrEqual(1);
  expect(await composer.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("0px");

  const alone = page.getByRole("banner").getByRole("button", { name: "Only the conversation" });
  const glyph = () => alone.locator("path").getAttribute("d");
  const outward = await glyph();
  await alone.click();
  // On, the switch is pressed and keeps its glyph, as the frame's (vi-focus on the raised square).
  await expect(alone).toHaveAttribute("aria-pressed", "true");
  expect(await glyph()).toBe(outward);
  await expect(page.getByTestId("studio-surface")).toBeHidden();
  // One measure, 720, in the middle of the window: the head, the bar and the composer.
  const head = conversation(page).locator("header");
  for (const part of [head, bar, composer]) {
    const at = await box(part);
    expect(Math.round(at.width)).toBe(720);
    expect(Math.round(at.x)).toBe(361);
  }
  expect(Math.round((await box(head)).height)).toBe(44);
  // The bar is the frame's larger one, joined to the composer; the composer ends 22 above the foot.
  const [line, field] = [await box(bar), await box(composer)];
  expect(Math.round(line.height)).toBe(34);
  expect(Math.abs(line.y + line.height - field.y)).toBeLessThanOrEqual(1);
  expect(Math.round(FRAME.height - (field.y + field.height))).toBe(22);
  expect(Math.round((await box(bar.getByRole("button", { name: "Keep" }))).height)).toBe(24);
  // In the one measure the files, each at its first changed line, and their counts are said in
  // the bar's own type, 10 after the count (agents frame 5: "ball.luau:14 +2 −1 · room1.toml:55
  // +2", UI 12, the third ink), and the buttons follow them, 4 after.
  const names = bar.locator("[data-trial-names]");
  await expect(names).toHaveText("demo.luau:1 +1 −1 · demo.toml:2 +1");
  expect(
    await names.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.fontSize, s.fontFamily.startsWith('"Inter'), s.lineHeight];
    }),
  ).toEqual(["12px", true, "16px"]);
  const [count, compareAt] = [
    await box(bar.getByText("2 changes on trial")),
    await box(bar.getByRole("button", { name: "Compare" })),
  ];
  const namesEnd = await names.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    return [r.getBoundingClientRect().left, r.getBoundingClientRect().right];
  });
  expect(Math.round(namesEnd[0]! - (count.x + count.width))).toBe(10);
  expect(Math.round(compareAt.x - namesEnd[1]!)).toBe(4);
  // The field says both ways in, in the larger type; its row is 40 high with a 28 send.
  const message = conversation(page).getByRole("textbox", { name: "Message" });
  await expect(composer).toContainText("Say what should change, or point at something in the game.");
  expect(await message.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight])).toEqual([
    "14px",
    "20px",
  ]);
  expect(Math.round((await box(composer.locator("> div:last-child"))).height)).toBe(40);
  expect(Math.round((await box(composer.getByRole("button", { name: "Send" }))).width)).toBe(28);
  // The person's words: up to 540 wide, in 13.5/20.
  const said = conversation(page).locator("[data-message] > div > div:last-child");
  expect((await box(said)).width).toBeLessThanOrEqual(540);
  expect(await said.evaluate((el) => getComputedStyle(el).fontSize)).toBe("13.5px");

  // The game is a small live card at the window's top right: its picture, its moment, the way back.
  const card = page.getByTestId("studio-focus-card");
  const cardAt = await box(card);
  expect([Math.round(cardAt.width), Math.round(cardAt.y), Math.round(FRAME.width - cardAt.x - cardAt.width)]).toEqual([
    322, 54, 19,
  ]);
  await expect(card).toContainText("0:00.0 · step 0");
  await expect(card).toContainText(
    "live. It plays here while you talk; press the picture, the switch in the bar or the key and you are in Game mode at this step.",
  );
  const mirror = card.locator("canvas");
  expect(Math.round((await box(mirror)).width)).toBe(320);
  // It is the game's own picture: something is drawn on it.
  expect(
    await mirror.evaluate((el: HTMLCanvasElement) => {
      const data = el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data;
      return data.some((v, i) => i % 4 !== 3 && v > 40);
    }),
  ).toBe(true);
  await shots(page, "a5-alone");
  // It plays here while you talk.
  await card.getByRole("button", { name: "Play", exact: true }).click();
  await expect(card.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.evaluate(() => window.__studio.frame(120));
  await expect(card).toContainText("0:02.0 · step 120");
  await expect(mirror).toHaveAttribute("data-step", "120");
  await card.getByRole("button", { name: "Pause", exact: true }).click();
  // Back to the game, by the keyboard: Game mode at this step.
  await card.getByRole("button", { name: /^Back to the game/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("studio-surface")).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(game).toHaveAttribute("data-step", "120");
  // And the picture itself is a way back too.
  await alone.click();
  await card.getByRole("button", { name: "Open in Game mode" }).click();
  await expect(page.getByTestId("studio-surface")).toBeVisible();
  // The key on the card is the key that works: pressed, the conversation is alone; again, it is not.
  await alone.click();
  const cap = await card
    .getByRole("button", { name: /^Back to the game/ })
    .locator("span")
    .last()
    .textContent();
  expect(cap).toBe("⌥⌘C");
  await page.locator("body").click({ position: { x: 5, y: 400 } });
  await page.keyboard.press("Meta+Alt+KeyC");
  await expect(page.getByTestId("studio-surface")).toBeVisible();
  await page.keyboard.press("Meta+Alt+KeyC");
  await expect(page.getByTestId("studio-surface")).toBeHidden();
});
