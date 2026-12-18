/**
 * The Profiler as a person reads it on a long run, at the window sizes people use: nothing in
 * it clipped, its numbers said with their units, the stages of a step in their colours, the
 * worst steps a table, and the clock never past the end of the run it reads.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import { studioPicturesReady } from "./steadyFixture";

/** Set to a folder to save the screenshots of both themes there. */
const SHOTS = process.env.STUDIO_SHOTS;

const RUN = 5936;

/** A run of 5,936 steps with the Profiler open on its last, the game playing past it. */
async function openLongRun(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((run) => {
    const costs: Record<number, number> = {};
    for (let step = 1; step <= run; step += 1) costs[step] = 0.08;
    Object.assign(costs, { 3598: 0.56, 3607: 0.52, 3325: 0.42, 2547: 0.4 });
    window.__studio.costs = costs;
    // The step as an engine says it of a real game: tiny stages before and after the
    // scripts, a script and its function, and the picture drawn after the step.
    const plain = window.__ipc.handlers.engine_read!;
    window.__ipc.handlers.engine_read = (args) => {
      const said = plain(args);
      if (args.method !== "profile.steps") return said;
      const answer = JSON.parse(said as string) as { steps?: { step: number; ms: number; spans?: unknown }[] };
      for (const s of answer.steps ?? []) {
        if (!s.spans) continue;
        const ms = s.ms;
        s.spans = [
          { name: "step", ms, count: 1, parent: null, at: null },
          { name: "input", ms: ms * 0.02, count: 1, parent: 0, at: null },
          { name: "scripts", ms: ms * 0.88, count: 1, parent: 0, at: null },
          { name: "script main.luau", ms: ms * 0.62, count: 1, parent: 2, at: null },
          { name: "step()", ms: ms * 0.62, count: 1, parent: 3, at: "main.luau:3" },
          { name: "animation", ms: ms * 0.04, count: 1, parent: 0, at: null },
          { name: "events", ms: ms * 0.015, count: 1, parent: 0, at: null },
          { name: "render.build", ms: 0.25, count: 1, parent: null, at: null },
        ];
      }
      return JSON.stringify(answer);
    };
  }, RUN);
  await detectStudioProject(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate((run) => window.__studio.frame(run), RUN);
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", String(RUN));
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.profiler.show");
  });
  const profiler = page.getByTestId("studio-profiler");
  await expect(profiler.getByRole("img", { name: "Where the step's time went" })).toBeVisible();
  // Played on past the step the Profiler reads: the store keeps it a second, the clock follows each picture.
  await page.evaluate((run) => window.__studio.frame(run + 5), RUN);
  return profiler;
}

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

/** Whether two boxes share any pixel. */
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
type Box = { x: number; y: number; width: number; height: number };

for (const size of [
  // A laptop's window, the frame's window, and a wide screen.
  { width: 1288, height: 832 },
  { width: 1442, height: 862 },
  { width: 1920, height: 1080 },
]) {
  test(`the Profiler of a long run reads whole at ${size.width} by ${size.height}`, async ({ workbench: page }) => {
    const profiler = await openLongRun(page, size);
    const panel = (await profiler.boundingBox())!;

    // The act strip's two lines and the ruler under it stand clear of the panel.
    const act = page.getByRole("group", { name: "The whole run" });
    const steps = (await act.getByText("5,936 steps", { exact: true }).boundingBox())!;
    expect(steps.y + steps.height).toBeLessThanOrEqual(panel.y);
    const ruler = (await page.locator('[data-row="time"]').boundingBox())!;
    expect(ruler.y + ruler.height).toBeLessThanOrEqual(panel.y);

    // Played on past the end of the run read last: the clock's end goes with it, never behind.
    const counter = page.getByLabel("Step counter");
    await expect(counter).toHaveAttribute("data-step", String(RUN + 5));
    const said = await counter.evaluate((el) => el.textContent ?? "");
    const [now, end] = said.match(/\d+:\d+\.\d/g)!;
    expect(end).toBe(now);
    // And the Profiler says the step it shows is the last one read, not the one on screen.
    await expect(profiler.getByTestId("studio-profiler-step")).toHaveText("Profiling step 5,936");
    await expect(profiler).toContainText("the last read; the game plays on");
    // However long its head, its close button stays in the panel.
    const close = (await profiler.getByRole("button", { name: "Close the Profiler" }).boundingBox())!;
    expect(close.x + close.width).toBeLessThanOrEqual(panel.x + panel.width);

    // Its numbers with their units; the picture drawn after the step a slim bar of its own under the bars, with its words.
    await expect(profiler).toContainText("0.08 ms of the 16.7 a frame has, as recorded");
    await expect(profiler.getByTestId("studio-profiler-after")).toHaveText(
      /^After it, and no part of its time: drawing its picture \d\.\d\d ms$/,
    );
    const icicle = (await profiler.getByRole("img", { name: "Where the step's time went" }).boundingBox())!;
    const draw = (await profiler
      .locator('[data-testid="studio-profiler-after"] [data-step-part="draw"] i')
      .boundingBox())!;
    expect(draw.y).toBeGreaterThanOrEqual(icicle.y + icicle.height);
    // The axis is the step's alone: the whole step spans the icicle, and its scripts' parts keep their words.
    const step = (await profiler.locator('svg [data-step-part="step"] rect').boundingBox())!;
    expect(step.width).toBeGreaterThanOrEqual(icicle.width - 3);
    await expect(profiler.locator('svg [data-name="main.luau"] text')).toHaveText(/^main\.luau/);

    // Its parts are not the picture's stage, which other parts find by [data-stage].
    await expect(page.getByTestId("studio-surface").locator("[data-stage]")).toHaveCount(1);

    // Filled bars, a colour a stage, each wide enough to point at, and a legend of them.
    const fills = await profiler.locator("svg [data-step-part] rect").evaluateAll((rects) =>
      rects.map((r) => ({
        stage: r.parentElement!.dataset.stepPart!,
        fill: getComputedStyle(r).fill,
        width: r.getBoundingClientRect().width,
      })),
    );
    const stageFill = (stage: string) => fills.find((f) => f.stage === stage)!.fill;
    for (const f of fills) {
      expect(f.fill).not.toBe("none");
      expect(f.width).toBeGreaterThanOrEqual(3);
    }
    expect(new Set(["input", "scripts", "animation", "events"].map(stageFill)).size).toBe(4);
    const legend = profiler.getByRole("list", { name: "The stages, in their colours" });
    for (const stage of ["input", "scripts", "animation", "events"])
      await expect(legend.getByText(stage, { exact: true })).toBeVisible();

    // Pointed at, a sliver says what it is, beside the pointer: clear of it, the axis and the panel's edge.
    const sliver = profiler.locator('[data-step-part="input"][data-depth="1"] rect');
    const box = (await sliver.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const tip = page.getByRole("tooltip");
    await expect(tip).toContainText("input");
    await expect(tip).toContainText("ms");
    const tipBox = (await tip.boundingBox())!;
    const axis = (await profiler.locator("svg g").first().boundingBox())!;
    expect(overlap(tipBox, axis)).toBe(false);
    // Over no bar at all: the one pointed at, nor those under it.
    const bars = await profiler.locator("svg [data-step-part] rect").evaluateAll((rects) =>
      rects.map((r) => {
        const b = r.getBoundingClientRect();
        return { x: b.x, y: b.y, width: b.width, height: b.height };
      }),
    );
    expect(bars.filter((b) => overlap(tipBox, b))).toEqual([]);
    expect(tipBox.x).toBeGreaterThanOrEqual(panel.x);
    expect(tipBox.x + tipBox.width).toBeLessThanOrEqual(panel.x + panel.width);
    expect(tipBox.y + tipBox.height).toBeLessThanOrEqual(panel.y + panel.height);
    // No tooltip of the system's own, which stands where it likes.
    expect(await profiler.locator("[title]:not(button), svg title").count()).toBe(0);
    await shots(page, `profiler-${size.width}-tip`);
    await page.mouse.move(0, 0);

    // The worst steps, a table with heads; numbers to the right; a row pressed goes to its step.
    const worst = profiler.getByRole("table", { name: "The worst steps" });
    await expect(worst.getByRole("columnheader")).toHaveText(["step", "time", "where"]);
    const row = worst.getByRole("row").nth(1);
    await expect(row).toHaveText(/^3,5980\.56 msdemo\.luau$/);
    const aligned = await row.locator("td").evaluateAll((cells) => cells.map((c) => getComputedStyle(c).textAlign));
    expect(aligned).toEqual(["right", "right", "start"]);

    // The draws and things once: on the dock line, or in the Profiler's head where the dock line has no room.
    const counts = [page.getByTestId("studio-stats"), profiler.getByTestId("studio-profiler-counts")];
    const seen = await Promise.all(counts.map((c) => c.isVisible()));
    expect(seen.filter(Boolean)).toHaveLength(1);
    await expect(counts[seen.indexOf(true)]!).toContainText("draws");

    // The numbers of the side ruler are whole on it.
    const cut = await page.getByTestId("studio-ruler-y").evaluate((el) => {
      const ruler = el.getBoundingClientRect();
      return [...el.querySelectorAll("text")].filter((t) => {
        const r = t.getBoundingClientRect();
        return r.top < ruler.top - 0.5 || r.bottom > ruler.bottom + 0.5;
      }).length;
    });
    expect(cut).toBe(0);

    await shots(page, `profiler-${size.width}`);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await row.click();
    await expect(profiler.getByTestId("studio-profiler-step")).toHaveText("Step 3,598");
  });
}
