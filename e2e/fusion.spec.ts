/**
 * Fusion, the engine's C# compiler, in the editor: a game of two C# scripts, each with a class
 * marked `[FusionCompile]`, one with a line Fusion refuses. In the code, each marked class's mark
 * and lens row and the refusal under its line in the engine's words; in the Inspector, the line
 * under the hero's script; at the export for the web, the refused line one click away, then the
 * module once it is fixed. The engine's sentences are r488's (`frost check --json`, `frost fusion
 * inspect --json` of this game).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { theme } from "./homeFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

const HERO_CS = [
  "using Coldwave;",
  "",
  "[FusionCompile]",
  "public static class Drift",
  "{",
  "    public static void Step(float dt, TransformColumns t)",
  "    {",
  "        for (int i = 0; i < t.Rows; i++) t.Y[i] -= 40 * dt;",
  '        for (int i = 0; i < t.Rows; i++) { Thing it = t.Thing(i); World.Send("moved", it); }',
  "    }",
  "}",
  "",
].join("\n");

const COUNT_CS = [
  "using System.Runtime.Intrinsics;",
  "using Coldwave;",
  "",
  "[State] public struct Count { public float Spread; }",
  "",
  "[FusionCompile]",
  "public static class Counting",
  "{",
  "    public static void Step(float dt, ref Count count)",
  "    {",
  "        count.Spread = Vector128.Dot(Vector128.Create(dt), Vector128.Create(dt));",
  "    }",
  "}",
  "",
].join("\n");

/** r488's refusal of line 11 of count.cs, as `game.check` gives it. */
const REFUSED = {
  file: "count.cs",
  line: 10,
  code: "E0309",
  error: true,
  message:
    "E0309 count.cs line 11: the script did not compile: CW100: calling `System.Runtime.Intrinsics.Vector128.Dot` (a `[FusionCompile]` class calls only methods of `[FusionCompile]` classes) is not in Fusion, the part of C# that runs with no .NET under it: `Vector128.Dot(Vector128.Create(dt), Vector128.Create(dt))`. Fix that line and save it again.",
};

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id as string, arg);
    },
    [id, arg] as const,
  );

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
  await theme(page, "dark");
}

/** The game, its two scripts on disk, the hero named in hero.cs, and the check finding the refused line. */
async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    ({ hero, count, refused }) => {
      const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
      const root = game.root;
      game.files[`${root}/game.toml`] = 'name = "Motes"\nscene = "demo.toml"\nscripts = ["hero.cs", "count.cs"]\n';
      game.files[`${root}/hero.cs`] = hero;
      game.files[`${root}/count.cs`] = count;
      window.__studio.problems = [refused];
      const h = window.__ipc.handlers;
      // `frost fusion inspect --json` of the game once nothing is refused: r488's answer, its loops at hero.cs.
      h.engine_fusion = () => ({
        // r488's check says no routes; the engine after it does (`routes`), which the next spec gives.
        routes: [],
        module: window.__studio.problems.some((p) => p.message.includes("CW100"))
          ? null
          : {
              scripts: [`${root}/hero.cs`, `${root}/count.cs`],
              moduleBytes: 5046,
              loops: [
                { file: `${root}/hero.cs`, line: 7, method: "drift_step", wide: true, byHand: false, why: null },
                {
                  file: `${root}/hero.cs`,
                  line: 8,
                  method: "drift_step",
                  wide: false,
                  byHand: false,
                  why: "`it` is a struct, an object or an array, which has no lanes",
                },
              ],
            },
      });
      const read = h.engine_read!;
      h.engine_read = (args) => {
        const asked = JSON.parse((args.params as string) || "{}") as { kind?: string; name?: string };
        if (args.method === "graph.uses" && asked.kind === "thing")
          return JSON.stringify({
            columns: "utf16",
            read: "text",
            uses: [{ file: "hero.cs", line: 4, column: 1, how: "find" }],
          });
        return read(args);
      };
    },
    { hero: HERO_CS, count: COUNT_CS, refused: REFUSED },
  );
  await detectStudioProject(page);
}

/** The check answers again, as after a save: with `problems`. */
async function checkSays(page: Page, problems: (typeof REFUSED)[]) {
  await page.evaluate((problems) => {
    window.__studio.problems = problems;
    const root = (window as unknown as { __studioGame: StudioGame }).__studioGame.root;
    window.__ipc.emit({ type: "fsChanged", created: [], modified: [`${root}/count.cs`], removed: [] });
  }, problems);
}

async function openFile(page: Page, name: string) {
  await page.evaluate(async (name) => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    const root = game.root;
    // The editor's documents are kept in memory here: they hold the same text as the files.
    const backend = "/src/editor/core/backend.ts";
    const docs = (await import(/* @vite-ignore */ backend)).docBackend() as { files: Map<string, string> };
    if (!docs.files.has(`${root}/${name}`)) docs.files.set(`${root}/${name}`, game.files[`${root}/${name}`]!);
    const contributions = await import(/* @vite-ignore */ "/src/workbench/contributions.ts".toString());
    await contributions.editorService().openFile(`${root}/${name}`, { focus: true });
  }, name);
  await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
}

const area = (page: Page) => page.locator("[data-editor-area] .cm-editor");

/**
 * How far line `n` (the line that has `has`) stands off its number, less how far line 1 stands
 * off its own, both read in one moment: 0 when the line is as level with its number as the first
 * line is. One read, because the editor's look can change between two (its lines' height, its
 * place), and the numbers follow it a measure later.
 */
const offLevel = (page: Page, n: number, has: string) =>
  page.evaluate(
    ([n, has]) => {
      const editor = document.querySelector("[data-editor-area] .cm-editor")!;
      const gap = (n: number, has: string) => {
        const numbers = [...editor.querySelectorAll(".cm-lineNumbers .cm-gutterElement")];
        const number = numbers.find((e) => e.textContent === String(n));
        const line = [...editor.querySelectorAll(".cm-line")].find((e) => e.textContent?.includes(has));
        return number && line ? number.getBoundingClientRect().y - line.getBoundingClientRect().y : NaN;
      };
      return gap(n, has) - gap(1, "using Coldwave;");
    },
    [n, has] as const,
  );

test("a class Fusion refuses is marked, its lens says so, and the refusal is under its line in the engine's words", async ({
  workbench: page,
}) => {
  await openGame(page);
  await openFile(page, "count.cs");
  const editor = area(page);
  // The mark on the class's line, in the failure's colour, saying what it is.
  const mark = editor.locator('[data-fusion="refused"]');
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute("title", "Fusion refuses line 11 of this class");
  // The lens above it: the engine's word, the way to the line, and the way back to .NET.
  const lens = editor.locator(".cm-openidea-lens").filter({ hasText: "Fusion refuses a line of it" });
  await expect(lens).toBeVisible();
  await expect(lens.getByRole("button", { name: "Go to line 11" })).toBeVisible();
  await expect(lens.getByRole("button", { name: "Take the mark off" })).toBeVisible();
  // Under line 11: what Fusion does not take, why, and the analyzer's code.
  const refusal = editor.locator('[data-problem="E0309"]');
  await expect(refusal).toContainText("Calling Vector128.Dot is not in Fusion.");
  await expect(refusal).toContainText("A [FusionCompile] class calls only methods of [FusionCompile] classes.");
  await expect(refusal).toContainText("CW100");
  // The squiggle is on the code the engine quotes, not the whole line.
  await expect(editor.locator(".cm-lintRange-error").first()).toHaveText(
    "Vector128.Dot(Vector128.Create(dt), Vector128.Create(dt))",
  );
  await shoot(page, "fusion-code-refused");

  // Taking the mark off hands the class to .NET: the line goes, the file is saved.
  await lens.getByRole("button", { name: "Take the mark off" }).click();
  await expect(editor.locator(".cm-line", { hasText: "[FusionCompile]" })).toHaveCount(0);
});

test("a class Fusion compiles says its loops, and why one goes a row at a time", async ({ workbench: page }) => {
  await openGame(page);
  await checkSays(page, []);
  await openFile(page, "hero.cs");
  const editor = area(page);
  await expect(editor.locator('[data-fusion="compiled"]')).toBeVisible();
  const lens = editor.locator(".cm-openidea-lens").filter({ hasText: "Fusion compiles it" });
  await expect(lens).toContainText("1 of 2 loops four rows at a time");
  await lens.getByRole("button", { name: "Why one row" }).click();
  const loops = editor.locator('[role="note"]').filter({ hasText: "one row at a time" });
  await expect(loops).toContainText(":9");
  await expect(loops).toContainText("it is a struct, an object or an array, which has no lanes");
  await expect(loops).toContainText(":8");
  // The lines after the note keep level with their numbers.
  await expect.poll(() => offLevel(page, 4, "public static class Drift")).toBeCloseTo(0, 0);
  await shoot(page, "fusion-code-compiled");
});

test("the lines under a lens row and a loops note stay level with their numbers when either grows after it was measured", async ({
  workbench: page,
}) => {
  await openGame(page);
  await checkSays(page, []);
  await openFile(page, "hero.cs");
  const editor = area(page);
  const lens = editor.locator(".cm-openidea-lens").filter({ hasText: "Fusion compiles it" });
  await expect(lens).toContainText("1 of 2 loops four rows at a time");
  await lens.getByRole("button", { name: "Why one row" }).click();
  const loops = editor.locator('[role="note"]').filter({ hasText: "one row at a time" });
  await expect(loops).toBeVisible();
  await expect.poll(() => offLevel(page, 4, "public static class Drift")).toBeCloseTo(0, 0);
  // Each row grows by 6 pixels after the editor measured it, the editor's state untouched: as a font
  // that arrives late or its text laid out again grows it. The file is shorter than the editor, so the
  // content's own box does not change height with it.
  for (const row of [lens, loops]) {
    const before = (await row.boundingBox())!.height;
    await row.evaluate((el) => {
      (el as HTMLElement).style.height = `${(el as HTMLElement).offsetHeight + 6}px`;
    });
    await expect.poll(async () => (await row.boundingBox())!.height).toBeGreaterThan(before + 4);
    await expect.poll(() => offLevel(page, 3, "[FusionCompile]")).toBeCloseTo(0, 0);
    await expect.poll(() => offLevel(page, 4, "public static class Drift")).toBeCloseTo(0, 0);
  }
  // Settled, the editor is asked to measure nothing more: not once in two seconds.
  const asked = async () => Number((await editor.getAttribute("data-row-measures")) ?? 0);
  const settled = await asked();
  expect(settled).toBeGreaterThan(0);
  await page.waitForTimeout(2000);
  expect(await asked()).toBe(settled);
});

test("the Inspector says under the hero's C# script which way runs it, and the line that holds it from the web", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.showInspector");
  await run(page, "studio.selectEntity", "e1.0");
  const script = page.locator('section[aria-label="Inspector"]').getByRole("region", { name: "Script" });
  await expect(script.getByRole("button", { name: "hero.cs" })).toBeVisible();
  const route = script.locator("[data-fusion-route]");
  await expect(route).toHaveAttribute("data-fusion-route", "refused");
  await expect(route).toContainText("Not ready for the web: Fusion refuses count.cs:11");
  await shoot(page, "fusion-inspector-refused");
  await checkSays(page, []);
  await expect(route).toHaveAttribute("data-fusion-route", "fusion");
  await expect(route).toHaveText(".NET here · Fusion on the web · Native AOT on export");
  await shoot(page, "fusion-inspector");
});

test("the Inspector with nothing picked lists the game's C# scripts, each with which way runs it", async ({
  workbench: page,
}) => {
  await openGame(page);
  await checkSays(page, []);
  await run(page, "studio.showInspector");
  const card = page.locator('section[aria-label="Inspector"]');
  const csharp = card.getByRole("region", { name: "C#" });
  await expect(csharp.locator("[data-fusion-script]")).toHaveCount(2);
  await expect(csharp.locator('[data-fusion-script="hero.cs"] [data-fusion-route]')).toHaveText(
    ".NET here · Fusion on the web · Native AOT on export",
  );
  await shoot(page, "fusion-game-card");
});

test("before the game leaves for the web, Fusion's check lists the refused line one click away, then the module", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.evaluate(async () => {
    const ship = await import(/* @vite-ignore */ "/src/features/studio/ship.ts".toString());
    ship.useShip.setState({ target: "web" });
  });
  await run(page, "studio.export.view");
  const checks = page.getByRole("region", { name: "Before it leaves" });
  const fusion = checks.getByRole("listitem").filter({ hasText: "Fusion refuses a line" });
  await expect(fusion).toHaveAttribute("data-state", "fail");
  const place = fusion.locator('[data-fusion-place="count.cs:11"]');
  await expect(place).toContainText("Calling Vector128.Dot is not in Fusion");
  await shoot(page, "fusion-export-refused");
  await place.click();
  await expect(page.getByRole("tab", { name: "count.cs", exact: true })).toHaveAttribute("aria-selected", "true");

  await checkSays(page, []);
  // Back to the game's window, and its export.
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  if (!(await checks.isVisible())) await run(page, "studio.export.view");
  const compiled = checks.getByRole("listitem").filter({ hasText: "Fusion compiles it" });
  await expect(compiled).toHaveAttribute("data-state", "pass");
  await expect(compiled).toContainText("hero.cs, count.cs go to the page as one module of 5,046 bytes, with no .NET.");
  await expect(compiled).toContainText("1 of 2 loops run four rows at a time.");
  await shoot(page, "fusion-export");
});

test("the Profiler draws Fusion's own code as its own stage, and says what it took of the step", async ({
  workbench: page,
}) => {
  await openGame(page);
  // The step's spans as an exported game with Fusion's machine code answers them (`profile.steps`).
  await page.evaluate(() => {
    const costs: Record<number, number> = {};
    for (let step = 1; step <= 60; step += 1) costs[step] = 0.061;
    window.__studio.costs = costs;
    const plain = window.__ipc.handlers.engine_read!;
    window.__ipc.handlers.engine_read = (args) => {
      const said = plain(args);
      if (args.method !== "profile.steps") return said;
      const answer = JSON.parse(said as string) as { steps?: { step: number; ms: number; spans?: unknown }[] };
      for (const s of answer.steps ?? []) {
        if (!s.spans) continue;
        s.spans = [
          { name: "step", ms: 0.061, count: 1, parent: null, at: null },
          { name: "physics", ms: 0.01, count: 1, parent: 0, at: null },
          { name: "scripts", ms: 0.043, count: 1, parent: 0, at: null },
          { name: "script hero.cs", ms: 0.025, count: 1, parent: 2, at: null },
          { name: "fusion", ms: 0.022, count: 1, parent: 3, at: null },
          { name: "fusion.native", ms: 0.016, count: 1, parent: 4, at: null },
          { name: "fusion.saves", ms: 0.004, count: 1, parent: 4, at: null },
          { name: "script count.cs", ms: 0.017, count: 1, parent: 2, at: null },
          { name: "fusion", ms: 0.012, count: 1, parent: 7, at: null },
          { name: "fusion.native", ms: 0.01, count: 1, parent: 8, at: null },
          { name: "layout", ms: 0.008, count: 1, parent: 0, at: null },
        ];
      }
      return JSON.stringify(answer);
    };
  });
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(60));
  await game
    .getByRole("button", { name: "Pause", exact: true })
    .click()
    .catch(() => undefined);
  await run(page, "studio.profiler.show");
  const profiler = page.getByTestId("studio-profiler");
  const picture = profiler.getByRole("img", { name: "Where the step's time went" });
  await expect(picture).toBeVisible();
  // Fusion's bars are their own stage, under each script, and the legend names it.
  await expect(picture.locator('[data-step-part="fusion"]')).toHaveCount(5);
  await expect(profiler.getByRole("list", { name: "The stages, in their colours" })).toContainText(
    "Fusion: the scripts' own code, compiled",
  );
  await expect(profiler.locator("[data-step-fusion]")).toHaveText("Fusion 0.034 ms");
  await shoot(page, "fusion-profiler");
});
