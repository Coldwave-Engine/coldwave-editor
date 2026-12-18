/**
 * The moment on screen was played before your edits (time frame 4): gone back to a moment the
 * engine says does not hold two of the person's edits by hand, one line over the picture says
 * so with Bring them forward; brought forward, it says the run from here holds them, with Undo.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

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

/** Both themes resolve the lane's marks and labels through the same kit tokens. */
async function laneTokens(page: Page, held: boolean) {
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const matches = await page
      .locator('[data-row="edits"] [data-edit]')
      .first()
      .evaluate((mark, held) => {
        const probe = mark.appendChild(document.createElement("span"));
        const token = (name: string) => {
          probe.style.color = `var(${name})`;
          return getComputedStyle(probe).color;
        };
        const diamond = mark.querySelector("i")!;
        const inside = getComputedStyle(diamond, "::after");
        const matches = [
          getComputedStyle(mark.querySelector("span")!).color === token(held ? "--ink2" : "--ink3"),
          getComputedStyle(diamond).backgroundColor === token("--ink"),
          held ? inside.content === "none" : inside.backgroundColor === token("--s1"),
        ];
        probe.remove();
        return matches;
      }, held);
    expect(matches).toEqual([true, true, true]);
  }
}

const seek = (page: Page, step: number) =>
  page.evaluate(async (step) => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.seek", step);
  }, step);

test("a moment played before two of your edits says so, brings them forward, and Undo takes that back", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  // As the host answers after the engine's game.restore named two edits after the keyframe put
  // back (edits_after): before them going back, as played; brought forward, none left out.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const seek = h.engine_seek!;
    // The two edits, as the host marks them for the moment: Speed set at 0:03.1, crate_a moved
    // at 0:05.2 (time frame 4's two of yours); held once the moment is after them, or brought.
    const edits = (step: number, brought: boolean) =>
      [
        { step: 186, thing: "hero", part: "Hero", field: "speed", value: "48" },
        { step: 312, thing: "crate_a", part: "Transform", field: "y", value: "52.0" },
      ].map((e) => ({ ...e, madeBy: "world.set", held: brought || e.step <= step }));
    const said = (frame: { step: number; wound?: Record<string, unknown> | null }, brought = false) => {
      const marks = edits(frame.step, brought);
      const editsAfter = marks.filter((e) => !e.held).length;
      // Put back from the keyframe at the game's start, as the door does in its first ten seconds.
      return { ...frame, wound: { ...frame.wound, from: 0, start: "keyframe", editsAfter, edits: marks } };
    };
    h.engine_seek = (args) => said(seek(args) as never);
    h.engine_bring_forward = () => said(seek({ step: window.__studio.step }) as never, true);
    h.engine_seek_again = () => said(seek({ step: window.__studio.step }) as never);
  });
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(600));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  const line = page.getByTestId("studio-edits-line");
  await expect(line).toHaveCount(0);

  await seek(page, 90);
  await expect(line).toHaveText("This moment was played before 2 of your edits.Bring them forward");
  await expect(line.locator("b")).toHaveText("2 of your edits");
  // Time frame 4's line: 32 high, 26 in from the picture's left, its button 24 high.
  const at = (await line.boundingBox())!;
  expect(Math.round(at.height)).toBe(32);
  const bring = line.getByRole("button", { name: "Bring them forward" });
  expect(Math.round((await bring.boundingBox())!.height)).toBe(24);
  // The Edits lane under the ruler, over Input (time frame 4): each edit an open diamond at its
  // step, named beside it in 10.5 px, the third ink; the dock says which the moment lacks.
  const lane = page.getByRole("group", { name: "Edits", exact: true });
  const marks = lane.locator("[data-edit]");
  await expect(marks).toHaveText(["You · hero speed 48", "You · crate_a y 52"]);
  await expect(lane.locator("[data-held]")).toHaveCount(0);
  const rows = await page
    .locator("[data-row]:not([role=treeitem])")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-row")));
  expect(rows.slice(0, 3)).toEqual(["time", "edits", "input"]);
  const laneAt = (await lane.boundingBox())!;
  expect(Math.round(laneAt.height)).toBe(26);
  const first = marks.first();
  const [diamond, words] = [(await first.locator("i").boundingBox())!, (await first.locator("span").boundingBox())!];
  expect([Math.round(diamond.width), Math.round(diamond.height), Math.round(diamond.y - laneAt.y)]).toEqual([
    10, 10, 8,
  ]);
  expect(Math.round(words.x - (diamond.x + diamond.width / 2))).toBe(9);
  expect(Math.round(words.y - laneAt.y)).toBe(7);
  // The third ink, as the page resolves it.
  const ink3 = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = "var(--ink3)";
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(
    await first.locator("span").evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).color]),
  ).toEqual(["10.5px", ink3]);
  // At its step on the rail: with the run shown from 0, as far from the lane's left as 186 is to
  // the playhead's 90 (to 1.5: the ratio doubles the playhead's own half pixel).
  const track = (await lane.locator("> div").boundingBox())!;
  const now = (await page.locator("[data-now] > i").boundingBox())!;
  const nowX = now.x + now.width / 2;
  expect(Math.abs(diamond.x + diamond.width / 2 - (track.x + ((nowX - track.x) * 186) / 90))).toBeLessThanOrEqual(1.5);
  const seekLine = page.getByTestId("studio-seek-line");
  await expect(seekLine).toHaveText("Step 90 restored from the keyframe at 0 · not in it: hero speed 48, crate_a y 52");
  await laneTokens(page, false);
  await shots(page, "edits-before");

  await bring.click();
  await expect(line).toHaveText("The run from here holds your edits.Undo");
  expect((await ipcCalls(page, "engine_bring_forward")).length).toBe(1);
  // Brought forward, the moment holds both: the marks are filled, and the dock says what it cost.
  await expect(lane.locator("[data-held]")).toHaveCount(2);
  await expect(seekLine).not.toContainText("not in it");
  await laneTokens(page, true);
  await shots(page, "edits-brought");
  await line.getByRole("button", { name: "Undo" }).click();
  await expect(line).toHaveText("This moment was played before 2 of your edits.Bring them forward");
  expect((await ipcCalls(page, "engine_seek_again")).length).toBe(1);

  // Between the two, the first is held and the second is not.
  await seek(page, 250);
  await expect(lane.locator("[data-edit]:not([data-held])")).toHaveText(["You · crate_a y 52"]);
  await expect(seekLine).toContainText("not in it: crate_a y 52");
  // A moment after both says nothing; the game moving on leaves the line behind.
  await seek(page, 400);
  await expect(line).toHaveCount(0);
  await expect(lane.locator("[data-held]")).toHaveCount(2);
});

test("a seek with no edits has no Edits lane", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(600));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await seek(page, 90);
  await expect(page.getByTestId("studio-seek-line")).toContainText("Step 90");
  await expect(page.getByRole("group", { name: "Edits", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-row="edits"]')).toHaveCount(0);
});
