/**
 * The onion skin of the Animation layout (make frame 4): with the hero picked and its clip
 * running, the frame before is drawn faintly behind it, where the hero stood when that frame was
 * up, named "the frame before", and under the hero its name, clip and frame. The Inspector's
 * Onion row turns it off and sets how faint. The engine's side answers as the pinned engine does
 * (`world.series` of the thing's `Clip.frame` and `Transform`), over clipsFixture.ts's game.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { openAnimation, playedTo, stubClips } from "./clipsFixture";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

/** The hero runs right 2 a step; its run clip shows a frame for 6 steps from step 29. */
async function openRunning(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await stubClips(page);
  await page.evaluate(() => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    const frameAt = (step: number) => Math.floor((step - 29) / 6) % 6;
    const xAt = (step: number) => 120 + (step - 80) * 2;
    game.addParts(
      "e3.0",
      {
        Transform: { x: 120, y: 118 },
        Sprite: { image: "art/hero.png", w: 36, h: 51 },
        Clip: { name: "run", frame: 2 },
        Player: { grounded: true, vy: 0, lives: 3, trail: 0 },
      },
      [
        {
          name: "Clip",
          fields: [
            ["name", "str", ""],
            ["frame", "i32", 0],
            ["time", "f32", 0],
          ],
        },
      ],
    );
    const h = window.__ipc.handlers;
    const read = h.engine_read!;
    h.engine_read = (args) => {
      const asked = JSON.parse((args.params as string) || "{}") as Record<string, unknown>;
      const field = `${String(asked.component)}.${String(asked.field)}`;
      if (args.method === "world.series" && ["Clip.frame", "Transform.x", "Transform.y"].includes(field)) {
        const [from, to] = [Number(asked.from), Number(asked.to)];
        const values = Array.from({ length: to - from + 1 }, (_, i) => {
          const step = from + i;
          const value = field === "Clip.frame" ? frameAt(step) : field === "Transform.x" ? xAt(step) : 118;
          return { step, value };
        });
        return JSON.stringify({ from, to, step: window.__studio.step, values });
      }
      return read(args);
    };
  });
  await detectStudioProject(page);
  await openAnimation(page, "run");
  await playedTo(page, 80);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.selectEntity", "e3.0");
  });
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const box = async (of: ReturnType<Page["locator"]>) => (await of.boundingBox())!;

test("the frame before is drawn faintly behind the hero's frame, where it stood when that frame was up", async ({
  workbench: page,
}) => {
  await openRunning(page);
  const preview = page.getByTestId("studio-clip-preview");
  const ghost = preview.getByTestId("studio-onion");
  // Frame 2 of run shows (the preview's "frame 3 of 6"); the frame before is 1, last up at step 76,
  // when the hero stood 8 to the left: drawn to the left of the frame shown.
  await expect(preview).toContainText("run · frame 3 of 6 · step 80");
  await expect(ghost).toHaveAttribute("data-frame", "1");
  await expect(ghost).toHaveAttribute("data-at", "76");
  await expect(ghost).toContainText("the frame before");
  expect(Number(await ghost.getAttribute("data-dx"))).toBeLessThan(0);
  // Its cell is the clip's frame 1 on the sheet (a frame of 12 × 17 from 0, 17), drawn at 40 in a hundred.
  const cell = ghost.locator("canvas");
  await expect(cell).toHaveAttribute("data-cut", "12,17,12,17");
  await expect(cell).toHaveAttribute("data-drawn", "true");
  expect(await cell.evaluate((el) => getComputedStyle(el).opacity)).toBe("0.4");
  // As large as the frame shown, behind it.
  const shown = preview.getByRole("img", { name: "Frame 3 of run" });
  const [g, f] = [await box(cell), await box(shown)];
  expect([Math.round(g.width), Math.round(g.height)]).toEqual([Math.round(f.width), Math.round(f.height)]);
  expect(g.x).toBeLessThan(f.x);
  await shoot(page, "m4-onion");
  // The Inspector's Onion row: fainter, then off.
  const row = page.locator('section[aria-label="Inspector"] [data-row="Onion"]');
  await expect(row).toContainText("the frame before");
  const share = row.getByLabel("How strongly the frame before is drawn");
  await share.fill("70");
  await share.press("Enter");
  await expect.poll(() => cell.evaluate((el) => getComputedStyle(el).opacity)).toBe("0.7");
  await row.getByLabel("The frame before, drawn behind").click();
  await expect(ghost).toHaveCount(0);
});

test("the onion skin goes with the Animation layout and comes back with it", async ({ workbench: page }) => {
  await openRunning(page);
  const onion = page.getByTestId("studio-onion");
  await expect(onion).toHaveCount(1);
  const arrange = (to: string) =>
    page.evaluate(async (to) => {
      const path = "/src/features/studio/arrangement.ts";
      (await import(/* @vite-ignore */ path)).setArrangement(to);
    }, to);
  await arrange("game");
  await expect(onion).toHaveCount(0);
  await arrange("animation");
  await expect(onion).toHaveAttribute("data-frame", "1");
});
