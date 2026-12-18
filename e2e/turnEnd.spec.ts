import { studioPicturesReady } from "./steadyFixture";
/**
 * What came of an agent's finished turn (agents frames 2 and 5): beside the game one line
 * ("demo, playable from 0:06.4 · 4 steps · 1:04 · 1 could not"), with the conversation alone a
 * card with the moment's picture, one step of Undo for the whole turn and Play from.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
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

/** A turn of four steps, one of which could not be done, that left two files on trial; the run differs from step 384. */
async function turnWithChange(page: Page) {
  await page.setViewportSize(FRAME);
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, {
    id: "t1",
    asked: "The walker leaves the room after a while. Keep it inside.",
    status: "ready",
    steps: [
      { title: "Played the run to where the walker leaves", status: "completed" },
      { title: "Could not give platform a body", status: "failed" },
      { title: "Changed demo.luau: it turns at the edge", status: "completed", at: "demo.luau" },
      { title: "Played the whole run: it differs from step 384", status: "completed" },
    ],
  });
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: "a\n", after: "b\n", added: 1, removed: 1 },
    "demo.toml": { kind: "changed", text: true, before: "[p]\n", after: "[p]\nBody = 1\n", added: 1, removed: 0 },
  });
  // The run as the engine's test says it with the change: it differs from step 384 (0:06.4).
  await page.evaluate(() => {
    window.__studio.test = {
      ...window.__studio.test,
      passed: false,
      failed: 1,
      step: 384,
      line: "player.x is 131.5 and was 131.0",
      said: "at step 384: player.x is 131.5 and was 131.0; last written by demo.luau:2",
    };
  });
  // The agent works, its files come on trial, its turn ends: the change is the turn's.
  await page.evaluate(async () => {
    const path = "/src/workbench/agentTurns.ts";
    (await import(/* @vite-ignore */ path)).noteAgentTask("t1", true);
  });
  await changeOnTrial(page, ["demo.luau", "demo.toml"]);
  await expect(conversation(page).getByRole("group", { name: "A change on trial" })).toContainText(
    "2 changes on trial",
  );
  await page.evaluate(async () => {
    const path = "/src/workbench/agentTurns.ts";
    (await import(/* @vite-ignore */ path)).noteAgentTask("t1", false);
  });
  // The agent wrote both files: the host says so, and the game's test runs again on them (the
  // only run until then may have been the one when the game came up, before the change).
  await page.evaluate(async () => {
    const path = "/src/platform/project.ts";
    const root: string = (await import(/* @vite-ignore */ path)).useProject.getState().project.root;
    const modified = [`${root}/demo.luau`, `${root}/demo.toml`];
    window.__ipc.emit({ type: "fsChanged", created: [], modified, removed: [] });
  });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/features/studio/gameTest.ts";
        return (await import(/* @vite-ignore */ path)).useGameTest.getState().result?.step ?? null;
      }),
    )
    .toBe(384);
}

test("beside the game a finished turn ends in one line, and the drawer's foot is one step of Undo for the turn", async ({
  workbench: page,
}) => {
  await turnWithChange(page);
  const line = conversation(page).locator('[data-turn-card="line"]');
  await expect(line.locator("b")).toHaveText("demo, playable from 0:06.4");
  await expect(line.locator("span")).toHaveText("4 steps · 1:04 · 1 could not");
  // The words are whole; the counts give way at the column's edge, as the frame's do.
  expect(await line.locator("b").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Frame 2's .vxa-end: 20 high, the words in the conversation's ink, the counts mono 10.5 at the right.
  expect(Math.round((await box(line)).height)).toBe(20);
  expect(await line.locator("span").evaluate((el) => getComputedStyle(el).fontSize)).toBe("10.5px");
  const [lineAt, countsAt] = [await box(line), await box(line.locator("span"))];
  expect(Math.round(lineAt.x + lineAt.width - (countsAt.x + countsAt.width))).toBe(0);
  // The turn's end shows its change by itself; before any file is decided the drawer's foot
  // names the turn's one step, and the bar's Undo is that step.
  await expect(page.locator("[data-trial-drawer]")).toBeVisible();
  const bar = page.getByRole("banner").getByRole("button", { name: "Undo", exact: true });
  await expect(bar).toBeEnabled();
  await expect(bar).toHaveAttribute("title", /^Undo: change 2 files/);
  const foot = page.locator('[data-undo-foot="turn"]');
  await expect(foot).toContainText("Undo: change 2 files");
  await expect(foot).toContainText("one step for the turn");
  await shots(page, "turn-line");
  // One file decided: the foot is that decision's again.
  await page.locator('[data-change="demo.toml"]').getByRole("button", { name: "Keep" }).click();
  await expect(page.locator('[data-undo-foot="turn"]')).toHaveCount(0);
  await expect(page.locator('[data-undo-foot=""]')).toContainText("Undo: kept demo.toml");
});

test("with the conversation alone the turn is a card: Undo takes back the whole turn in one step, Play from plays from its moment", async ({
  workbench: page,
}) => {
  await turnWithChange(page);
  await page.getByRole("banner").getByRole("button", { name: "Only the conversation" }).click();
  const card = conversation(page).getByRole("group", { name: "What came of the turn" });
  await expect(card.locator("b")).toHaveText("demo, playable from 0:06.4");
  await expect(card).toContainText("4 steps · 1:04 · 1 could not");
  await expect(card.getByRole("button", { name: /^Undo: change 2 files/ })).toBeVisible();
  // Agents frame 5's .vxa-made: 24 in from the steps, to the measure's right edge; 8 around a 96 × 54 picture.
  const at = await box(card);
  expect([Math.round(at.x), Math.round(at.width), Math.round(at.height)]).toEqual([385, 696, 72]);
  const moment = card.locator("canvas");
  const momentAt = await box(moment);
  expect([Math.round(momentAt.x - at.x), Math.round(momentAt.width), Math.round(momentAt.height)]).toEqual([9, 96, 54]);
  expect(
    await card.locator("b").evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.fontSize, s.fontWeight, s.lineHeight];
    }),
  ).toEqual(["13px", "600", "18px"]);
  const play = card.getByRole("button", { name: "Play from 0:06.4" });
  const playAt = await box(play);
  expect(Math.round(at.x + at.width - (playAt.x + playAt.width))).toBe(11);
  expect(Math.round(playAt.height)).toBe(24);
  // The trial bar 13 under it, as agents frame 5 has it (692 to 705): the conversation ends at the card.
  const bar = conversation(page).getByRole("group", { name: "A change on trial" });
  expect(Math.round((await box(bar)).y - (at.y + at.height))).toBe(13);
  await shots(page, "turn-card");

  // ⌘Z takes back every file of the turn as one step, and says nothing more of the turn's undo.
  await page.locator("body").click({ position: { x: 5, y: 400 } });
  await card.getByRole("button", { name: /^Undo: change 2 files/ }).click();
  await expect(conversation(page).getByRole("group", { name: "A change on trial" })).toHaveCount(0);
  expect(await ipcCalls(page, "engine_trial_discard_files")).toEqual([{ paths: ["demo.luau", "demo.toml"] }]);
  await expect(card.getByRole("button", { name: /^Undo:/ })).toHaveCount(0);
  // Undo again is the one step back: the turn's files are on trial again, both.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.step.undo", { sure: true });
  });
  await expect(conversation(page).getByRole("group", { name: "A change on trial" })).toContainText(
    "2 changes on trial",
  );

  // Play from goes to the moment of the recorded run and plays on from it.
  await card.getByRole("button", { name: "Play from 0:06.4" }).click();
  await expect.poll(async () => (await ipcCalls(page, "engine_seek_recorded")).at(-1)?.step).toBe(384);
  await expect.poll(async () => (await ipcCalls(page, "engine_play")).length).toBeGreaterThan(0);
  await expect(moment).toHaveAttribute("data-step", "384");
});

for (const capturesStep of [true, false]) {
  test(`the turn's picture ${capturesStep ? "arrives at once" : "waits for the game"} when capture at a step is ${capturesStep ? "available" : "unavailable"}`, async ({
    workbench: page,
  }) => {
    await turnWithChange(page);
    await page.evaluate((available) => {
      const h = window.__ipc.handlers;
      // As engine_capture_at answers after reading frame.capture's params in the protocol.
      h.engine_capture_at = ({ step }) =>
        available ? { ...(h.engine_capture!({ eye: null }) as object), step } : null;
    }, capturesStep);
    await page.getByRole("banner").getByRole("button", { name: "Only the conversation" }).click();
    const card = conversation(page).getByRole("group", { name: "What came of the turn" });
    const moment = card.locator("canvas");
    // Asked for step 384 and no other; the effect may run more than once (StrictMode in the dev build).
    await expect
      .poll(async () => [...new Set((await ipcCalls(page, "engine_capture_at")).map((c) => JSON.stringify(c)))])
      .toEqual([JSON.stringify({ step: 384 })]);
    await expect(card.locator("b")).toHaveText("demo, playable from 0:06.4");
    await expect(card).toContainText("4 steps · 1:04 · 1 could not");
    if (capturesStep) {
      await expect(moment).toHaveAttribute("data-step", "384");
      expect(
        await moment.evaluate((el: HTMLCanvasElement) =>
          el
            .getContext("2d")!
            .getImageData(0, 0, el.width, el.height)
            .data.some((value, index) => index % 4 === 3 && value > 0),
        ),
      ).toBe(true);
    } else {
      await expect(moment).not.toHaveAttribute("data-step");
    }
    // Merely showing the card neither seeks nor plays the game.
    expect(await ipcCalls(page, "engine_seek_recorded")).toHaveLength(0);
    expect(await ipcCalls(page, "engine_seek")).toHaveLength(0);
    expect(await ipcCalls(page, "engine_play")).toHaveLength(0);
    expect(await page.evaluate(() => window.__studio.step)).toBe(0);
    await shots(page, capturesStep ? "turn-capture-at-step" : "turn-waits-for-step");
    if (!capturesStep) {
      await card.getByRole("button", { name: "Play from 0:06.4" }).click();
      await expect(moment).toHaveAttribute("data-step", "384");
    }
  });
}
