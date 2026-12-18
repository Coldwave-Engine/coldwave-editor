/**
 * A large game's things come in pages, and the Things tree is usable after the first: the
 * stubbed engine answers its list a page at a time, seconds apart, as the pinned engine does a
 * world of 100,000 things (crates/ide-engine/src/named.rs). Held here: the head says how many
 * have come of the engine's count while they come; a row of the first page is picked before
 * the list is whole, and stays picked when it is; the pages after it draw no row outside the
 * tree's window, and few parts each. And a pick in such a list draws the rows it changes, not
 * every row in view.
 */
import { fileURLToPath } from "node:url";
import { expect, ipcCalls, stubDesktop, test as plain } from "./fixtures";
import { stubStudioEngine } from "./studioFixture";

const COUNT = fileURLToPath(new URL("../src-tauri/src/measure_probe.js", import.meta.url));
const test = plain.extend({
  page: async ({ page }, provide) => {
    await page.addInitScript({ path: COUNT });
    await provide(page);
  },
});
test.setTimeout(90_000);
test.use({ viewport: { width: 1442, height: 862 } });

type Counted = { rendered: number; topParts: Record<string, number> };
type Count = { read(light: boolean): Counted; reset(): void; watch(on: boolean): void };
const MADE = 3_000;
const PAGES = 6;

test("the first page of a large game's things can be picked while the rest come, and the pick holds", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    ({ made, pages }) => {
      const h = window.__ipc.handlers;
      const listed = h.engine_entities!;
      const read = h.engine_read!;
      const own = listed({}) as { id: string }[];
      const things = Array.from({ length: made }, (_, i) => ({
        id: `e${1000 + i}.0`,
        name: `car_${String(i).padStart(4, "0")}`,
        parent: null,
        file: null,
        line: null,
        placed: null,
        parts: ["Transform", "Rect"],
      }));
      const all = [...own.map((t) => ({ ...t, parts: ["Transform", "Rect"] })), ...things];
      h.engine_entities = () => all;
      h.engine_read = (args) =>
        args.method === "world.revision"
          ? JSON.stringify({ step: window.__studio.step, revision: "00000000000000b2", count: all.length })
          : read(args);
      // A page, then the others a second apart; the answer once the last is sent.
      const sent = window as unknown as { __pagesSent: number; __listed: number };
      [sent.__pagesSent, sent.__listed] = [0, all.length];
      h.engine_entities_paged = ({ onPage }) =>
        new Promise((done) => {
          const size = Math.ceil(all.length / pages);
          const next = () => {
            window.__ipc.send(onPage, all.slice(sent.__pagesSent * size, (sent.__pagesSent + 1) * size));
            sent.__pagesSent++;
            if (sent.__pagesSent < pages) setTimeout(next, 2500);
            else done(all.length);
          };
          next();
        });
    },
    { made: MADE, pages: PAGES },
  );
  // The game is opened and not waited for: its list is still coming when the tree is used.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    void executeAction("studio.game.detect");
    await executeAction("studio.showScene");
    await executeAction("studio.showInspector");
  });
  const sent = () => page.evaluate(() => (window as unknown as { __pagesSent: number }).__pagesSent);
  const tree = page.getByRole("listbox", { name: "Things" });
  // The first page's rows, while the engine still reads the rest: the things are many, so they
  // are grouped by kind, and the one wanted is found by its name.
  await expect(tree.locator("[data-kind]").first()).toBeVisible();
  expect(await sent()).toBeLessThan(PAGES);
  await tree.getByRole("searchbox", { name: "Find a thing" }).fill("player");
  await expect(tree.getByRole("option", { name: /player/i })).toBeVisible();
  expect(await sent()).toBeLessThan(PAGES);
  await expect(page.getByTestId("studio-things")).toHaveText(/ of /);
  await tree.getByRole("option", { name: /player/i }).click();
  const x = page.locator('section[aria-label="Inspector"]').getByRole("textbox", { name: "Transform x" });
  await expect(x).toHaveValue("120.0");
  expect(await sent()).toBeLessThan(PAGES);
  // What the pages after it draw, counted from here.
  await page.evaluate(() => {
    const c = (window as unknown as { __coldwaveCount: Count }).__coldwaveCount;
    c.watch(true);
    c.reset();
  });
  await expect.poll(sent, { timeout: 20_000 }).toBe(PAGES);
  await expect.poll(async () => (await ipcCalls(page, "engine_entities_paged")).length).toBeGreaterThan(0);
  const listed = await page.evaluate(() => (window as unknown as { __listed: number }).__listed);
  await expect(page.getByTestId("studio-things")).toHaveText(String(listed), { timeout: 10_000 });
  await page.waitForTimeout(1000);
  const drew = await page.evaluate(() => (window as unknown as { __coldwaveCount: Count }).__coldwaveCount.read(false));
  // The pick holds once the list is whole.
  await expect(tree.getByRole("option", { name: /player/i })).toHaveAttribute("aria-selected", "true");
  await expect(x).toHaveValue("120.0");
  // Only the rows in view are in the page, and the pages drew a few parts each, not a row each.
  expect(await tree.locator("[data-thing]").count()).toBeLessThan(200);
  expect(drew.rendered, JSON.stringify(drew.topParts)).toBeLessThanOrEqual(PAGES * 60);
});

test("a pick in a large game's list draws the rows it changes, not every row in view", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((made) => {
    const h = window.__ipc.handlers;
    const own = (h.engine_entities!({}) as { id: string }[]).map((t) => ({ ...t, parts: ["Transform", "Rect"] }));
    const things = Array.from({ length: made }, (_, i) => ({
      id: `e${1000 + i}.0`,
      name: `th_${String.fromCharCode(97 + (i % 26))}${i}x`,
      parent: null,
      file: null,
      line: null,
      placed: null,
      parts: ["Transform", "Rect"],
    }));
    const all = [...own, ...things];
    h.engine_entities = () => all;
    h.engine_entities_paged = ({ onPage }) => (window.__ipc.send(onPage, all), all.length);
  }, MADE);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.game.detect");
    await executeAction("studio.showScene");
  });
  const tree = page.getByRole("listbox", { name: "Things" });
  // The kind of the many opened, as a person opens it: its rows in view.
  await tree.locator('[data-kind][aria-expanded="false"]').first().click();
  const rows = tree.locator("[data-thing]");
  await expect(rows.nth(20)).toBeVisible();
  await rows.nth(3).click();
  await expect(rows.nth(3)).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const c = (window as unknown as { __coldwaveCount: Count }).__coldwaveCount;
    c.watch(true);
    c.reset();
  });
  await rows.nth(6).click();
  await expect(rows.nth(6)).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(1000);
  const drew = await page.evaluate(() => (window as unknown as { __coldwaveCount: Count }).__coldwaveCount.read(false));
  // The column drew the list and the two rows whose pick changed (17 parts in round ten); before,
  // the end of every row in view changed with the pick and each was drawn again (107).
  expect(drew.topParts["SceneView"] ?? 0, JSON.stringify(drew.topParts)).toBeLessThanOrEqual(30);
});
