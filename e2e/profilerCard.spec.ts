/**
 * The Profiler's Step view as its frames say it (F2, and the depth frame's sixth): its head
 * reads "0.40 ms of the 16.7 a frame has, as recorded", and what ran after the step "After it,
 * and no part of its time: drawing its picture 0.30 ms". Under the step, its picture on the
 * graphics card, "its frame, on the graphics card", each pass under it in the order it ran,
 * on the step's axis; the head says "step and … frame".
 *
 * The engine's side is what r401 answered on a copy of the lamp-3d game
 * (`fixtures/studio/profile-r401.json`, scripts/record_profile_r401.py). r401's pass times may
 * hold the passes before them (Apple's GPUs), so from it no card is drawn. The profiler's
 * first pass (engine branch profiler1) says whether the passes overlapped, the window drawn
 * into, and "vsync" for a frame held by the display: those three fields are put on r401's
 * answer here, in the shape its catalogue gives them, until a recording of that engine.
 */
import { mkdirSync, readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { studioPicturesReady } from "./steadyFixture";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;
const R401 = JSON.parse(readFileSync(new URL("./fixtures/studio/profile-r401.json", import.meta.url), "utf8")) as {
  depth: Record<string, Record<string, unknown>>;
};

/** The profiler's first pass's fields, as its catalogue gives them, on r401's summary. */
const FIRST_PASS = {
  gpu_overlapped: true,
  bound: "vsync",
  window: { pixels: [1920, 1080], points: [960, 540], scale: 2, vsync: true },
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

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id as string, arg);
    },
    [id, arg] as const,
  );

/** The game at step 200, the Profiler on it; the engine's profiler answers as `said` says. */
async function openStep(page: Page, said: Record<string, unknown>) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((said) => {
    const costs: Record<number, number> = {};
    for (let step = 1; step <= 400; step++) costs[step] = 0.4;
    window.__studio.costs = costs;
    const plain = window.__ipc.handlers.engine_read!;
    window.__ipc.handlers.engine_read = (args) => {
      const method = args.method as string;
      const asked = JSON.parse((args.params as string) || "{}") as Record<string, unknown>;
      if (method === "profile.frame" && asked.step !== undefined) return plain(args);
      if (method in said) return JSON.stringify(said[method]);
      return plain(args);
    };
  }, said);
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  // Played to step 200 by one press of Step from 199, as the stub plays.
  await page.evaluate(() => (window.__studio.step = 199));
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true }).click();
  await expect.poll(() => picture.getAttribute("data-step")).toBe("200");
  await run(page, "studio.profiler.showStep", 200);
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "200");
  const profiler = page.getByTestId("studio-profiler");
  await expect(profiler.getByRole("img", { name: "Where the step's time went" })).toBeVisible();
  return profiler;
}

const answers = (summary: Record<string, unknown>) => ({
  "render.passes": R401.depth["render.passes"],
  "profile.summary": summary,
  "profile.frames": R401.depth["profile.frames"],
  "profile.spikes": R401.depth["profile.spikes"],
});

test("the Step view says the step in the frame's words, and draws no card from r401, whose pass times may overlap", async ({
  workbench: page,
}) => {
  const profiler = await openStep(page, answers(R401.depth["profile.summary"]!));
  await expect(profiler.getByTestId("studio-profiler-step")).toHaveText("Step 200");
  await expect(profiler).toContainText("0.40 ms of the 16.7 a frame has, as recorded");
  await expect(profiler.getByTestId("studio-profiler-after")).toHaveText(
    /^After it, and no part of its time: drawing its picture \d\.\d\d ms$/,
  );
  // No card: r401 says nothing of overlapping passes, so their times cannot be added up.
  await expect(profiler.getByTestId("studio-profiler-card")).toHaveCount(0);
  await expect(profiler.locator('[data-step-part="card"]')).toHaveCount(0);
  await expect(profiler.locator('[data-name="step 200"]')).toHaveCount(1);
  await shots(page, "profiler-step-r401");
});

test("from an engine whose passes add up, the step's picture on the graphics card stands under the step, pass by pass", async ({
  workbench: page,
}) => {
  const summary = { ...R401.depth["profile.summary"], ...FIRST_PASS };
  const profiler = await openStep(page, answers(summary));
  const passes = (R401.depth["render.passes"]!.passes as { name: string; gpu_ms: number }[]).filter(
    (p) => typeof p.gpu_ms === "number",
  );
  const total = passes.reduce((t, p) => t + p.gpu_ms, 0);
  // The head: the step's time and its frame's, of the frame's budget.
  await expect(profiler.getByTestId("studio-profiler-card")).toHaveText(`${total.toFixed(2)} ms`);
  await expect(profiler).toContainText(
    `0.40 ms step and ${total.toFixed(2)} ms frame of the 16.7 a frame has, as recorded`,
  );
  // The step is the processor's; the card's whole under it, then each pass in the order it ran.
  await expect(profiler.locator('[data-name="step 200, on the processor"]')).toHaveCount(1);
  const card = profiler.locator('[data-step-part="card"]');
  await expect(card.first()).toHaveAttribute("data-name", "its frame, on the graphics card");
  await expect(card).toHaveCount(1 + passes.filter((p) => p.gpu_ms > 0).length);
  const names = await card.evaluateAll((bars) => bars.map((b) => b.getAttribute("data-name")));
  expect(names.slice(1).sort()).toEqual(
    passes
      .filter((p) => p.gpu_ms > 0)
      .map((p) => p.name)
      .sort(),
  );
  // On one axis with the step: the card's whole is as wide as its time on it, next to the step's.
  const width = async (name: string) => (await profiler.locator(`[data-name="${name}"] rect`).boundingBox())!.width;
  const [step, frame] = [await width("step 200, on the processor"), await width("its frame, on the graphics card")];
  expect(frame / step).toBeCloseTo(total / 0.4, 0);
  // The card's bars stand under the step's, apart from them.
  const stepBox = (await profiler.locator('[data-name="step 200, on the processor"] rect').boundingBox())!;
  const frameBox = (await profiler.locator('[data-name="its frame, on the graphics card"] rect').boundingBox())!;
  expect(frameBox.y).toBeGreaterThan(stepBox.y + stepBox.height);
  await shots(page, "profiler-step-card");

  // Frames: held by the display, the window the frames were drawn into, and passes that overlap.
  await run(page, "studio.profiler.frames");
  const frames = page.getByTestId("studio-frames");
  await expect(frames.getByTestId("studio-frames-bound")).toHaveText("held by the display's refresh");
  await expect(frames.getByTestId("studio-frames-window")).toHaveText("1,920 × 1,080 pixels: 960 × 540 points at 2×");
  await expect(frames.getByTestId("studio-frames-overlapped")).toContainText(
    "each pass's time is what it added after them",
  );
  await shots(page, "profiler-frames-first-pass");
});

test("the Frames view says neither a window nor overlapping passes from r401, which says neither", async ({
  workbench: page,
}) => {
  await openStep(page, answers(R401.depth["profile.summary"]!));
  await run(page, "studio.profiler.frames");
  const frames = page.getByTestId("studio-frames");
  await expect(frames.getByTestId("studio-frames-bound")).toHaveText("held by the graphics card");
  await expect(frames.getByTestId("studio-frames-window")).toHaveCount(0);
  await expect(frames.getByTestId("studio-frames-overlapped")).toHaveCount(0);
});
