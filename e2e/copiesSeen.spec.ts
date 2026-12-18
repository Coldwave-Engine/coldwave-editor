/**
 * Agents frame 6 over the stage, on the engine's own copies (r289, `copiesFixture.ts`: three
 * copies, one an agent's): in One game the pill says the picture is your game as landed and how
 * many agents play their own copy; Each one's copy splits the stage into a column a copy, each
 * its game as the engine draws it (`engine_copy_frame`), its agent and step on it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { picturesReady, expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubCopies } from "./copiesFixture";
import { stubHands } from "./handsFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.GEN_SHOTS;
const here = dirname(fileURLToPath(import.meta.url));
// A picture the pinned engine drew of a game: what the stub answers for a copy's.
const DRAWN = readFileSync(join(here, "fixtures/studio/make/seen/2-0.png.b64"), "utf8").trim();

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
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

test("One game says it is your game as landed; Each one's copy shows each copy's game, drawn by the engine", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await stubHands(page, [
    { hand: 1, who: "agent-a", kind: "agent", tag: "agent-a" },
    { hand: 2, who: "agent-b", kind: "agent", tag: "agent-b" },
    { hand: 3, who: "agent-c", kind: "agent", tag: "agent-c" },
  ]);
  await stubCopies(page);
  await page.evaluate((drawn) => {
    window.__ipc.handlers.engine_copy_frame = ({ copy }) => ({
      step: copy === "lip" ? 360 : 0,
      width: 960,
      height: 540,
      png: drawn,
      ms: 1,
      sentAt: 0,
      view: null,
      viewProjection: null,
    });
  }, DRAWN);
  const switcher = page.getByRole("radiogroup", { name: "What the picture shows" });
  await expect(switcher.getByRole("radio", { name: "One game" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("copies-pill")).toHaveText("Your game as landed · 3 agents each play their own copy");
  await shots(page, "a6-one-game");
  await switcher.getByRole("radio", { name: "Each one's copy" }).click();
  const columns = page.getByRole("list", { name: "Each one's copy" }).getByRole("listitem");
  await expect(columns).toHaveCount(3);
  await expect(columns.nth(0)).toContainText("its copy · step 360");
  await expect(columns.nth(0).getByRole("img")).toBeVisible();
  await expect(page.getByTestId("copies-pill")).toHaveCount(0);
  const asked = (await ipcCalls(page, "engine_copy_frame")).map((a) => a.copy);
  expect(new Set(asked)).toEqual(new Set(["lip", "paint", "wider"]));
  // Three side by side, under the switch's row to the stage's foot; each copy's game whole.
  const stage = (await page.locator("[data-stage]").first().boundingBox())!;
  const first = (await columns.nth(0).boundingBox())!;
  expect(Math.abs(first.y + first.height - (stage.y + stage.height))).toBeLessThan(2);
  await expect(page.getByRole("toolbar", { name: "Tools" })).toHaveCount(0);
  await wholeAndClear(page, 3);
  await shots(page, "a6-each-copy");
  await switcher.getByRole("radio", { name: "One game" }).click();
  await expect(columns).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Tools" })).toBeVisible();

  // Six copies: three across and two down, each game still whole, nothing over the switch.
  await page.evaluate(() => {
    const listed = window.__ipc.handlers.engine_copies!;
    window.__ipc.handlers.engine_copies = (args) => {
      const said = listed(args) as { copies: { copy: string }[] };
      const more = said.copies.map((c) => ({ ...c, copy: `${c.copy}-2`, who: null, hand: null }));
      return { ...said, copies: [...said.copies, ...more] };
    };
  });
  await switcher.getByRole("radio", { name: "Each one's copy" }).click();
  await expect(columns).toHaveCount(6);
  const boxes = await columns.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()));
  expect(new Set(boxes.map((b) => Math.round(b.x))).size).toBe(3);
  expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(2);
  await wholeAndClear(page, 6);
  await shots(page, "a6-each-copy-6");
});

/**
 * Each copy's picture is whole: drawn with the game's 960 by 540 inside its place; and no tag
 * of a copy lies under the switch.
 */
async function wholeAndClear(page: Page, count: number) {
  const list = page.getByRole("list", { name: "Each one's copy" });
  await expect(list.getByRole("img")).toHaveCount(count);
  await picturesReady(list, "each copy");
  const drawn = await list.getByRole("listitem").evaluateAll((all) =>
    all.map((place) => {
      const img = place.querySelector("img")!;
      const box = img.getBoundingClientRect();
      const fit = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
      const [w, h] = [img.naturalWidth * fit, img.naturalHeight * fit];
      const at = { left: box.left + (box.width - w) / 2, top: box.top + (box.height - h) / 2, w, h };
      const outer = place.getBoundingClientRect();
      return {
        aspect: w / h,
        inside:
          at.left >= outer.left - 0.5 &&
          at.top >= outer.top - 0.5 &&
          at.left + w <= outer.right + 0.5 &&
          at.top + h <= outer.bottom + 0.5,
        contain: getComputedStyle(img).objectFit,
      };
    }),
  );
  for (const one of drawn) {
    expect(one.contain).toBe("contain");
    expect(Math.abs(one.aspect - 960 / 540)).toBeLessThan(0.01);
    expect(one.inside).toBe(true);
  }
  const switchBox = (await page.getByRole("radiogroup", { name: "What the picture shows" }).boundingBox())!;
  const tags = await list
    .getByRole("listitem")
    .evaluateAll((all) => all.map((place) => place.querySelector("button")!.getBoundingClientRect().toJSON()));
  for (const tag of tags) {
    const apart =
      tag.right <= switchBox.x ||
      tag.x >= switchBox.x + switchBox.width ||
      tag.bottom <= switchBox.y ||
      tag.y >= switchBox.y + switchBox.height;
    expect(apart, `a tag at ${tag.x},${tag.y} under the switch`).toBe(true);
  }
}

test("past twelve copies, the last place says how many more there are, each in Party", async ({ workbench: page }) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await stubCopies(page);
  await page.evaluate((drawn) => {
    const h = window.__ipc.handlers;
    const listed = h.engine_copies!;
    // Thirteen copies, as copy.list answers them: the recorded three and ten more like them.
    h.engine_copies = (args) => {
      const said = listed(args) as { copies: { copy: string }[] };
      const one = said.copies[0]!;
      const more = Array.from({ length: 10 }, (_, i) => ({ ...one, copy: `more-${i + 1}`, who: null, hand: null }));
      return { ...said, copies: [...said.copies, ...more] };
    };
    h.engine_copy_frame = () => ({
      step: 0,
      width: 960,
      height: 540,
      png: drawn,
      ms: 1,
      sentAt: 0,
      view: null,
      viewProjection: null,
    });
  }, DRAWN);
  await expect(page.getByTestId("copies-pill")).toContainText("each play their own copy");
  await page
    .getByRole("radiogroup", { name: "What the picture shows" })
    .getByRole("radio", { name: "Each one's copy" })
    .click();
  const places = page.getByRole("list", { name: "Each one's copy" }).getByRole("listitem");
  // Eleven copies and the place that says the rest: four across, three down.
  await expect(places).toHaveCount(12);
  await expect(places.getByRole("img")).toHaveCount(11);
  await expect(page.getByTestId("copies-more")).toHaveText("and 2 more, each in Party");
  const boxes = await places.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()));
  expect(new Set(boxes.map((b) => Math.round(b.x))).size).toBe(4);
  expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(3);
  await shots(page, "a6-each-copy-13");
});
