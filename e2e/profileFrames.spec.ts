/**
 * The Profiler's Frames, read from the engine's profiler as a newer engine answers it
 * (`fixtures/studio/profile-embers-r341.json`, recorded over stdio from the profiler branch's
 * build on a copy of Embers): the frames kept as a strip with the display's budget across it and
 * the spikes over it, a spike pressed puts the game at the step its frame drew, the engine's
 * summary, what bounds the frame, the processor against the graphics card, each pass on the card
 * and the last picture's work. With the pinned engine, which has no profiler, it says so.
 */
import { mkdirSync, readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import { studioPicturesReady } from "./steadyFixture";

test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;
const RECORDED = JSON.parse(
  readFileSync(new URL("./fixtures/studio/profile-embers-r341.json", import.meta.url), "utf8"),
) as {
  r341: Record<string, unknown> & { buckets: { from: number }[] };
};

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
}

/** A game played to step 900 and paused, the Profiler open on its frames. */
async function openFrames(page: Page, profiler: boolean) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  if (profiler) {
    await page.evaluate((said) => {
      const plain = window.__ipc.handlers.engine_read!;
      window.__ipc.handlers.engine_read = (args) => {
        const asked = JSON.parse((args.params as string) || "{}") as { from?: number };
        const method = args.method as string;
        if (method === "profile.frames" && asked.from !== undefined) {
          const near = said.buckets.reduce((a, b) =>
            Math.abs(b.from - asked.from!) < Math.abs(a.from - asked.from!) ? b : a,
          );
          return JSON.stringify(near);
        }
        if (method in said && method !== "buckets") return JSON.stringify(said[method]);
        return plain(args);
      };
    }, RECORDED.r341);
  }
  await detectStudioProject(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(900));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "900");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.profiler.frames");
  });
  return page.getByTestId("studio-frames");
}

test("the Profiler's Frames reads the engine's profiler, and a spike pressed goes to its step", async ({
  workbench: page,
}) => {
  const frames = await openFrames(page, true);
  await expect(frames.getByTestId("studio-frames-range")).toHaveText("Frames 5–604");
  await expect(frames).toContainText("median 11.5 ms · p99 28.7 ms");
  await expect(frames.getByTestId("studio-frames-bound")).toHaveText("held by the processor");
  await expect(frames).toContainText("3 spikes kept");
  // Its views in the head, Frames pressed.
  const modes = frames.getByRole("group", { name: "What the Profiler shows" });
  await expect(modes.getByRole("button", { name: "Frames" })).toHaveAttribute("aria-pressed", "true");

  // The strip: a column a stretch of the frames kept, and the spikes caught over it.
  await expect(frames.getByTestId("studio-frames-strip").locator(":scope > span")).toHaveCount(41);
  const marks = frames.getByRole("group", { name: "The spikes caught" }).getByRole("button");
  await expect(marks).toHaveCount(3);
  // The worst spike is said first, in the engine's words, with its cause.
  const spike = frames.getByTestId("studio-frames-spike");
  await expect(spike).toContainText("Frame 76: 64.7 ms · the game did more");
  // Its own words are the summary's, said once there.
  await expect(spike).not.toContainText("The game did more:");

  await expect(frames.getByTestId("studio-frames-summary")).toHaveText(/^Frames 5–604 \(600\): median 11\.5 ms/);
  await expect(frames.getByTestId("studio-frames-counts")).toHaveText(
    "The last picture: 81 draws · 23,676 triangles · 18 lights · 21.8 MB asked of the card",
  );
  // The processor against the graphics card, each on the budget's scale.
  const split = frames.getByTestId("studio-frames-split");
  await expect(split).toContainText("processor");
  await expect(split).toContainText("graphics card");
  const passes = frames.getByRole("table", { name: "Each pass on the graphics card" }).getByRole("row");
  await expect(passes).toHaveCount(10);
  // In the order they run, each with its median on the card and its draws: the sky first, one draw.
  await expect(passes.nth(0)).toHaveText("passmsdraws");
  await expect(passes.nth(1)).toHaveText(/^sky\d\.\d\d1$/);
  // The flame graph is a view of its own beside these.
  await expect(modes.getByRole("button", { name: "Flame" })).toHaveAttribute("aria-pressed", "false");

  // Nothing in it cut off at the side: the close button stays in the panel.
  const panel = (await frames.boundingBox())!;
  const close = (await frames.getByRole("button", { name: "Close the Profiler" }).boundingBox())!;
  expect(close.x + close.width).toBeLessThanOrEqual(panel.x + panel.width);
  await shots(page, "profiler-frames");

  // A spike pressed: the game goes to the step its frame drew, which plays again exactly.
  await marks.first().click();
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "636");
  await expect(marks.first()).toHaveAttribute("data-on", "true");
  // Another spike pressed says its own cause in the engine's words, and goes to its own step.
  await marks.nth(2).click();
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "737");
  await expect(spike).toContainText("Frame 278: 27.1 ms · the game did more");
  await expect(spike).toContainText("The game did more:");

  // And back to the step.
  await modes.getByRole("button", { name: "Step" }).click();
  await expect(page.getByTestId("studio-profiler")).toBeVisible();
});

test("the Profiler's Frames says plainly that an engine with no profiler does not time its frames", async ({
  workbench: page,
}) => {
  const frames = await openFrames(page, false);
  await expect(frames.getByTestId("studio-frames-older")).toHaveText(
    "This engine does not time its frames: the frame times, each pass on the graphics card, the spikes and their causes come with a newer engine. The Step view has what this one measures.",
  );
  await expect(frames.getByTestId("studio-frames-strip")).toHaveCount(0);
  await shots(page, "profiler-frames-older");
});
