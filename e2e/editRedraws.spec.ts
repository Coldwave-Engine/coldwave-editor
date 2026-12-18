/**
 * What the page draws again for an Inspector edit and while a game plays, counted by the app's
 * own count (the script the app puts in every page before React, put here the same way): an
 * edit of the picked thing's x draws the parts that show it (its field, its outline, the
 * timeline's mark), not the whole stage; a list asked for again that came back the same draws
 * nothing; no redraw while playing draws nothing; and a key typed into a number or the Find box
 * draws a handful of parts.
 */
import { fileURLToPath } from "node:url";
import { expect, ipcCalls, stubDesktop, test as plain } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const COUNT = fileURLToPath(new URL("../src-tauri/src/measure_probe.js", import.meta.url));
const test = plain.extend({
  page: async ({ page }, provide) => {
    await page.addInitScript({ path: COUNT });
    // The page's time is the test's (Playwright's clock, put in before the page loads, so every
    // timer and every read of the time is its): it runs as time does until a test stops it.
    await page.clock.install();
    await provide(page);
  },
});

type Counted = { commits: number; rendered: number; topParts: Record<string, number> };
type Count = { read(light: boolean): Counted; reset(): void; watch(on: boolean): void };
const count = (page: import("@playwright/test").Page) =>
  page.evaluate(() => (window as unknown as { __coldwaveCount: Count }).__coldwaveCount.read(false));
const reset = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const c = (window as unknown as { __coldwaveCount: Count }).__coldwaveCount;
    c.watch(true);
    c.reset();
  });
/** Waits, in the wall's time, until the page has made no commit for 300 ms: with its own time
 * standing still, what is left to draw is what was already brought, however busy the machine. */
const still = async (page: import("@playwright/test").Page) => {
  let last = -1;
  for (let quiet = 0; quiet < 3;) {
    await page.waitForTimeout(100);
    const now = (await count(page)).commits;
    quiet = now === last ? quiet + 1 : 0;
    last = now;
  }
};

test("an Inspector edit draws the parts that show the change, and a playing game no redraw that draws nothing", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.showScene");
    await executeAction("studio.showInspector");
  });
  await page
    .getByRole("listbox", { name: "Things" })
    .getByRole("option", { name: /player/i })
    .click();
  const x = page.locator('section[aria-label="Inspector"]').getByRole("textbox", { name: "Transform x" });
  await expect(x).toHaveValue("120.0");
  // The polls of a game just opened (copies, who is in it, its events) have answered.
  await page.waitForTimeout(1500);

  for (let i = 0; i < 2; i++) {
    await reset(page);
    await x.fill(String(200 + i));
    await x.press("Enter");
    await expect.poll(async () => (await ipcCalls(page, "engine_set")).length).toBe(i + 1);
    // The value is written into the scene's file, and the backend says so as it does of any file.
    await page.evaluate(async () => {
      const path = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ path);
      const root: string = useProject.getState().project.root;
      window.__ipc.emit({
        type: "fsChanged",
        created: [],
        modified: [`${root}/scenes/main.toml`],
        removed: [],
        ignored: [],
      });
      window.__ipc.emit({ type: "vcsChanged", root });
    });
    await page.waitForTimeout(1500);
    const edit = await count(page);
    // Counted in this stub game: 184 parts in 7 redraws before, the stage drawn whole (114 of
    // them) with its outline; 56 in 5 after. With the file's change said: 110, the dock's foot
    // and the trial's drawer drawn again by answers read again that were as before (the trial's
    // files, the tuning, the check, the profile); 72 and 78 once those keep what was held.
    expect(edit.rendered, JSON.stringify(edit.topParts)).toBeLessThanOrEqual(80);
    expect(edit.topParts["studio-surface Stage"] ?? 0, JSON.stringify(edit.topParts)).toBeLessThanOrEqual(10);
  }

  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.waitForTimeout(1000);
  // From here the page's time moves only with the pictures: 100 pictures are 100 sixtieths of a
  // second whatever the machine's load, so what the clock draws once a second (the rate, and the
  // step the transport, the rail and the dock read: 51 parts) and what a poll draws (the values
  // read again) are drawn as often in every run. In the wall's time a page six times slower took
  // 7 s for the 100 and drew the once-a-second redraw 7 times; a quiet one 5 s and 5 times.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await still(page);
  await reset(page);
  for (let step = 10; step < 110; step++) {
    await page.evaluate((s) => window.__studio.frame(s), step);
    await page.clock.runFor(1000 / 60);
  }
  await still(page);
  const played = await count(page);
  console.log(`100 pictures drew ${played.rendered} parts: ${JSON.stringify(played.topParts)}`);
  const nothing = Object.keys(played.topParts).filter((place) => place.startsWith("(nothing drawn)"));
  expect(nothing, JSON.stringify(played.topParts)).toEqual([]);
  // 100 pictures: 565 to 629 parts before, with the events lane and the edits line drawing nothing
  // again; counted over the wall's time after that, 268 to 452 as the machine was quiet or busy.
  // In the page's own time, 187 in every run, quiet and under load (15 Dec 2026): the rate's
  // redraw twice (the first picture and a second on), the values read three times, the picture's
  // fields once. The limit leaves room for a part or two more, never for another redraw of a whole
  // pane once a picture.
  expect(played.rendered, JSON.stringify(played.topParts)).toBeLessThanOrEqual(200);
  // The interface's tree, read again each second with the step it was read at and nothing else
  // new, draws the Things list no more (it drew it twice in these 100 pictures, 8 parts).
  expect(played.topParts["ThingsList"] ?? 0, JSON.stringify(played.topParts)).toBe(0);
});

test("a key typed in a number of the Inspector or in the Find box draws a handful of parts", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.showScene");
    await executeAction("studio.showInspector");
  });
  const things = page.getByRole("listbox", { name: "Things" });
  await things.getByRole("option", { name: /player/i }).click();
  const x = page.locator('section[aria-label="Inspector"]').getByRole("textbox", { name: "Transform x" });
  await expect(x).toHaveValue("120.0");
  await page.waitForTimeout(1500);
  /** Thirty keys typed into the field, each counted alone: the parts drawn and the time to the frame after it. */
  const typed = async (field: import("@playwright/test").Locator, text: string) => {
    await field.focus();
    const each: { parts: number; ms: number }[] = [];
    for (const key of text) {
      await reset(page);
      const ms = await page.evaluate(
        (key) =>
          new Promise<number>((done) => {
            const began = performance.now();
            document.execCommand("insertText", false, key);
            requestAnimationFrame(() => setTimeout(() => done(performance.now() - began)));
          }),
        key,
      );
      each.push({ parts: (await count(page)).rendered, ms });
    }
    const median = (of: number[]) => [...of].sort((a, b) => a - b)[Math.floor(of.length / 2)]!;
    return {
      parts: median(each.map((e) => e.parts)),
      most: Math.max(...each.map((e) => e.parts)),
      ms: median(each.map((e) => e.ms)),
    };
  };
  await x.selectText();
  const number = await typed(x, "123456789012345678901234567890");
  await x.press("Escape");
  const find = await typed(things.getByRole("searchbox"), "playerplayerplayerplayerplayer".slice(0, 30));
  console.log(`a key typed: in a number ${JSON.stringify(number)}; in the Find box ${JSON.stringify(find)}`);
  // Counted on 15 Dec 2026: a number's key draws its field (1 part); the Find box's draws the
  // list, the field and the rows that came or went (5). The frame after a key came 10 ms later.
  expect(number.most).toBeLessThanOrEqual(3);
  expect(find.most).toBeLessThanOrEqual(8);
});
