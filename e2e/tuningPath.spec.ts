/**
 * Tuning's path ahead (rest frame 4): while a [tuning] number is scrubbed, the picture shows where
 * the hero will be over the next two seconds at the new value and at the old one. The stubbed
 * engine answers `world.series` of the hero's Transform x and y as r289 does, played aside with
 * the number as it is set: a higher jump, a higher arc.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.GEN_SHOTS;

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

const GAME_TOML = [
  'name = "First 2D"',
  'scene = "demo.toml"',
  "",
  "[tuning]",
  "jump = { value = 280, min = 100, max = 500, step = 20 }",
  "",
].join("\n");

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((text) => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    game.files[`${game.root}/game.toml`] = text;
    game.tuning = [{ name: "jump", value: 280, default: 280, min: 100, max: 500, step: 20 }];
    const h = window.__ipc.handlers;
    // The hero's arc over the next steps, as high as the jump the game runs with now.
    let jump = 280;
    const set = h.engine_tuning_set!;
    h.engine_tuning_set = (args) => {
      const said = set(args);
      jump = args.value as number;
      return said;
    };
    const read = h.engine_read!;
    h.engine_read = (args) => {
      const asked = JSON.parse(String(args.params ?? "{}"));
      if (args.method === "world.series" && asked.component === "Transform") {
        (window as unknown as { __series: unknown[] }).__series ??= [];
        (window as unknown as { __series: unknown[] }).__series.push({ ...asked, jump });
        const values = Array.from({ length: asked.to - asked.from + 1 }, (_, i) => {
          const t = i / 120;
          const value = asked.field === "x" ? 200 + 300 * t : 80 + (jump / 2) * Math.sin(Math.PI * t);
          return { step: asked.from + i, value };
        });
        return JSON.stringify({
          step: 0,
          from: asked.from,
          to: asked.to,
          played_from: 0,
          against: null,
          run: null,
          values,
          buckets: null,
        });
      }
      return read(args);
    };
  }, GAME_TOML);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

const card = (page: Page) => page.locator('section[aria-label="Inspector"]').getByTestId("studio-game-card");
const value = (page: Page) =>
  card(page).locator('[data-tuning="jump"]').getByRole("spinbutton", { name: "tuning.jump" });

async function drag(page: Page, on: Locator, dx: number) {
  const at = (await on.boundingBox())!;
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 8 });
  await page.mouse.up();
}

test("scrubbing a number draws the hero's next two seconds at the new value and at the old, from the engine's own run", async ({
  workbench: page,
}) => {
  await openGame(page);
  await drag(page, value(page), 30);
  await expect(value(page)).toHaveText("440");
  const paths = page.getByTestId("studio-path-ahead");
  await expect(paths).toHaveAttribute("aria-label", "The path ahead at 440 and at 280");
  await expect(paths.locator('polyline[data-kind="old"]')).toHaveCount(1);
  await expect(paths.locator('polyline[data-kind="now"]')).toHaveCount(1);
  await expect(paths).toContainText("was 280");
  await expect(paths).toContainText("in 2 s");
  // The new value's arc stands higher on the picture than the old one's.
  const top = (kind: string) =>
    paths.locator(`polyline[data-kind="${kind}"]`).evaluate((el) =>
      Math.min(
        ...el
          .getAttribute("points")!
          .split(" ")
          .map((p) => Number(p.split(",")[1])),
      ),
    );
  expect(await top("now")).toBeLessThan(await top("old"));
  // The thing followed is the game's player; the old path was read once, before the first value.
  const series = await page.evaluate(
    () =>
      (window as unknown as { __series: { entity: string; from: number; to: number; jump: number; field: string }[] })
        .__series,
  );
  expect(series[0]).toMatchObject({ entity: "player", from: 0, to: 120, jump: 280 });
  expect(series.filter((s) => s.jump === 280)).toHaveLength(2);
  expect(series.at(-1)!.jump).toBe(440);
  // The picture says it: the card adds no line.
  await expect(card(page).getByTestId("studio-path-ahead-line")).toHaveCount(0);
  // Nothing moved the game: the paths are played aside.
  expect(await ipcCalls(page, "engine_seek")).toEqual([]);
  await shots(page, "r4-path");
});

test("while the game plays there is no moment to stand on: the card says to pause", async ({ workbench: page }) => {
  await openGame(page);
  await page.evaluate(async () => {
    const path = "/src/features/studio/store.ts";
    (await import(/* @vite-ignore */ path)).useStudio.setState({ playing: true });
  });
  await drag(page, value(page), 10);
  await expect(card(page).getByTestId("studio-path-ahead-line")).toHaveText(
    "Pause the game to see where the hero will be at each value.",
  );
  await expect(page.getByTestId("studio-path-ahead")).toHaveCount(0);
});
