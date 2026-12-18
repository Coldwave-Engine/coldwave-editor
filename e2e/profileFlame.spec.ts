/**
 * The Profiler as a first-class place, on the engine's profiler's second slice
 * (`fixtures/studio/profile-embers-r342.json`, recorded over stdio from the profiler branch's
 * r342 on a copy of Embers, a busy machine): one press on the engine's numbers at the foot of
 * the window opens it on the frames, the summary first and the busy machine said beside the
 * numbers; a spike's longest spans; the Flame view's work and time trees, a node in a script
 * opening its line, and the comparison with the steps before. The recorded script is served as
 * the stub's own `demo.luau`, so a line opened is one the editor has. With the pinned engine,
 * which has no flame graph, it says so.
 */
import { mkdirSync, readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import { studioPicturesReady } from "./steadyFixture";

test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;
const RECORDED = JSON.parse(
  readFileSync(new URL("./fixtures/studio/profile-embers-r342.json", import.meta.url), "utf8").replaceAll(
    "main.luau",
    "demo.luau",
  ),
) as Record<string, unknown>;
const REAL = JSON.parse(readFileSync(new URL("./fixtures/studio/engine-answers-r358.json", import.meta.url), "utf8"));
const OPTIMIZE = JSON.parse(
  readFileSync(new URL("./fixtures/studio/optimize-embers-r342.json", import.meta.url), "utf8"),
) as Record<string, unknown>;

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

/** A game played to step 900 and paused, its engine answering as the profiler's r342 did, or as the pin does. */
async function played(page: Page, profiler: boolean) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  if (profiler) {
    await page.evaluate(
      (said: Record<string, unknown>) => {
        const plain = window.__ipc.handlers.engine_read!;
        window.__ipc.handlers.engine_read = (args) => {
          const method = args.method as string;
          const asked = JSON.parse((args.params as string) || "{}") as { against?: unknown };
          if (method === "profile.flame") return JSON.stringify(said[asked.against ? "profile.flame against" : method]);
          if (method in said) return JSON.stringify(said[method]);
          return plain(args);
        };
        // One copy of the game, live, to hold to it.
        window.__ipc.handlers.engine_copies = () => ({
          landing: 0,
          keeps: true,
          copies: [{ copy: "quieter", state: "idle", step: 900 }],
        });
      },
      { ...RECORDED, ...OPTIMIZE, "optimize.try": REAL.optimizeRejected },
    );
  }
  await detectStudioProject(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(900));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "900");
}

test("one press on the engine's numbers opens the Profiler, its summary first; the flame graph opens a node's line and compares", async ({
  workbench: page,
}) => {
  await played(page, true);
  // The numbers at the foot of the window are the way in.
  await page.getByTestId("studio-stats").click();
  const frames = page.getByTestId("studio-frames");
  await expect(frames).toBeVisible();
  const summary = frames.getByTestId("studio-frames-summary");
  await expect(summary).toHaveText(/^Frames 602–1201 \(600\): median 1\.33 ms, p99 314\.2 ms/);
  // The summary is read before the strip, at a glance; the busy machine is said beside the numbers, not in it.
  const [said, strip] = await Promise.all([
    summary.boundingBox(),
    frames.getByTestId("studio-frames-strip").boundingBox(),
  ]);
  expect(said!.y).toBeLessThan(strip!.y);
  await expect(summary).not.toContainText("The machine is busy");
  const busy = frames.getByTestId("studio-frames-busy");
  await expect(busy).toHaveText("busy machine: load 24.3 on 14");
  await expect(busy).toHaveAttribute("title", /^The machine is busy \(load 24\.3 on 14 processors\)/);
  // The head holds it all: the busy machine gives way before the close button does.
  const panel = (await frames.boundingBox())!;
  const close = (await frames.getByRole("button", { name: "Close the Profiler" }).boundingBox())!;
  expect(close.x + close.width).toBeLessThanOrEqual(panel.x + panel.width);
  // The worst spike's longest spans, each against its median.
  await expect(frames.getByTestId("studio-frames-spike-parts")).toContainText("sky.slice 439.2 ms against 150.4");
  // Every spike kept is asked for the strip, not the engine's three.
  const asked = await page.evaluate(() =>
    window.__ipc.calls
      .filter((c) => c.cmd === "engine_read" && c.args.method === "profile.spikes")
      .map((c) => c.args.params),
  );
  expect(asked).toContain(JSON.stringify({ worst: 32 }));
  await shots(page, "profiler-frames-r342");

  // What to try: the engine's levers, each solved by hand (a copy changed and held to the game) or by the agent.
  const optimize = frames.getByTestId("studio-optimize");
  const lever = optimize.getByTestId("studio-optimize-lever").first();
  await expect(lever).toContainText("cull back faces and use the files' samplers");
  await expect(lever).toContainText("16% of a frame");
  await lever.getByRole("button", { name: "Try it in a copy" }).click();
  await lever.getByRole("button", { name: "Hold quieter to the game" }).click();
  const verdict = optimize.getByTestId("studio-optimize-verdict");
  await expect(verdict).toHaveAttribute("data-verdict", "rejected");
  await expect(verdict).toContainText("quieter: rejected");
  await expect(verdict).toContainText("the same game, but not faster beyond the noise by time.");
  await expect(verdict).toContainText("within the noise");
  await expect(verdict).not.toContainText("% at the median");
  await shots(page, "profiler-verdict-noise");
  // The same issue asked of the agent: the conversation opens with the spike and the engine's answers.
  await frames.getByRole("button", { name: "Ask the agent about frame 1,019" }).click();
  const composer = page.locator('[data-toolwindow] [role="textbox"]').first();
  await expect(composer).toContainText("Why did frame 1019 take 556.3 ms");
  await expect(composer).toContainText("optimize.try {copy}");

  // The Flame view: the scripts' work as an icicle, the engine's sentences over it.
  const modes = frames.getByRole("group", { name: "What the Profiler shows" });
  await modes.getByRole("button", { name: "Flame" }).click();
  const flame = page.getByTestId("studio-flame");
  await expect(flame.getByTestId("studio-flame-said")).toHaveText(
    /^301 steps\. Most script work a step, at the line: demo\.luau:228/,
  );
  // The steps the engine says it read, as it says them.
  await expect(flame).toContainText("Steps 600–900");
  const graph = flame.getByTestId("studio-flame-graph");
  await expect(graph.getByRole("button")).toHaveCount(4);
  const root = graph.getByRole("button", { name: /^demo\.luau:216: 78 units a step$/ });
  await expect(root).toBeVisible();
  // Its lines, the most work first, on the right.
  const looked = flame.getByTestId("studio-flame-node");
  await expect(looked).toContainText("demo.luau:216");
  await expect(looked.getByRole("button").filter({ hasText: "demo.luau:228" })).toContainText("27 units");
  // The time tree: the step's spans, the engine's own parts with no line.
  await flame.getByRole("group", { name: "Which tree" }).getByRole("button", { name: "Time" }).click();
  await expect(graph.getByRole("button", { name: /^sky\.slice: 56\.3 ms a step$/ })).toBeVisible();
  await expect(graph.getByRole("button", { name: /^sky\.slice/ })).not.toHaveAttribute("data-place");
  await expect(graph.getByRole("button", { name: /^step\(\): / })).toHaveAttribute("data-place", "demo.luau:216");

  // Against the steps before: what grew is marked, and said beside what it took before.
  await flame.getByRole("group", { name: "Which tree" }).getByRole("button", { name: "Work" }).click();
  await flame.getByRole("button", { name: "Against the steps before" }).click();
  await expect(flame.getByRole("button", { name: "Against the steps before" })).toHaveAttribute("aria-pressed", "true");
  const compared = await page.evaluate(() =>
    window.__ipc.calls
      .filter((c) => c.cmd === "engine_read" && c.args.method === "profile.flame")
      .map((c) => JSON.parse(c.args.params as string)),
  );
  expect(compared.at(-1)).toEqual({ from: 601, to: 900, against: { from: 301, to: 600 } });
  await expect(graph.getByRole("button", { name: /^demo\.luau:43: 14 units a step, 7 units before$/ })).toHaveAttribute(
    "data-change",
    "more",
  );
  await expect(graph.getByRole("button", { name: /^demo\.luau:84: / })).toHaveAttribute("data-change", "new");
  await shots(page, "profiler-flame");

  // A node in a script opens its line, beside the game.
  await graph.getByRole("button", { name: /^demo\.luau:216: / }).click();
  await expect(page.getByRole("tab", { name: "demo.luau", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("the flame graph says plainly that an engine without one does not draw it", async ({ workbench: page }) => {
  await played(page, false);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.profiler.flame");
  });
  await expect(page.getByTestId("studio-flame-older")).toHaveText(
    "This engine draws no flame graph: where the scripts' work and the step's time go, node by node, comes with a newer engine. The Step view has what this one measures.",
  );
  await shots(page, "profiler-flame-older");
});

for (const [name, answer, timing] of [
  ["noise", REAL.optimizeRejected, "within the noise"],
  ["accepted", REAL.optimizeAccepted, "90.4 % faster at the median step"],
] as const) {
  test(`the Profiler keeps the recorded ${name} verdict even without levers`, async ({ workbench: page }) => {
    await played(page, true);
    await page.evaluate((summary) => {
      const plain = window.__ipc.handlers.engine_read!;
      window.__ipc.handlers.engine_read = (args) =>
        args.method === "profile.summary" ? JSON.stringify(summary) : plain(args);
    }, REAL.summary);
    await page.getByTestId("studio-stats").click();
    const frames = page.getByTestId("studio-frames");
    await expect(frames.getByTestId("studio-frames-summary")).toContainText("median 7.15 ms");
    await expect(frames.getByTestId("studio-optimize-lever").first()).toBeVisible();
    await page.evaluate(async (recorded) => {
      const path = "/src/platform/actions.ts";
      await (
        await import(/* @vite-ignore */ path)
      ).executeAction("studio.profiler.noteVerdict", {
        copy: "copy",
        answer: recorded,
      });
      const model = "/src/features/studio/optimize.ts";
      (await import(/* @vite-ignore */ model)).useOptimize.setState({ levers: [] });
    }, answer);
    const verdict = frames.getByTestId("studio-optimize-verdict");
    await expect(verdict).toBeVisible();
    await expect(verdict).toContainText(timing);
    if (name === "noise") await expect(verdict).not.toContainText("%");
    await shots(page, `profiler-recorded-${name}`);
  });
}
