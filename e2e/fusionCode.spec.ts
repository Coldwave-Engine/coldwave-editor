/**
 * Fusion's code in the dock: for a game of four C# scripts marked `[FusionCompile]` (four of the
 * engine's Fusion bench, as they are), each method Fusion compiled beside its C#, as WebAssembly
 * and as machine code, its size, its loops at their lines, a method the C compiler folded into its
 * callers with those callers a click away, the caret picking a method, the engine compiling again
 * after a save, and a refused line instead of code. The engine's answer is r538's for the bench
 * (`frost fusion inspect --functions --json`, fusionCodeAnswer.ts).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { BENCH_ANSWER } from "./fusionCodeAnswer";
import { theme } from "./homeFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

const INTEGRATE_CS =
  "// A column loop: every row moved by its own speed.\nusing Coldwave;\n[FusionCompile]\npublic static class Integrate\n{\n    public static void Step(float dt, BodyColumns body)\n    {\n        for (int i = 0; i < body.Rows; i++)\n        {\n            body.X[i] += body.Vx[i] * dt;\n            body.Y[i] += body.Vy[i] * dt;\n        }\n    }\n}\n";
const FILL_CS =
  "// An array filled through a member whose count is a field beside it: the loop a C\n// compiler leaves one element at a time unless its author promises the store cannot\n// reach the count. Sixteen fills of 32,768 a step.\nusing Coldwave;\n[State] public struct Filled { public int Turn; public int Last; }\n[FusionCompile]\npublic class Bag\n{\n    public int[] Items;\n    public int Count;\n    public Bag(int room) { Items = new int[room]; Count = room; }\n    public void Fill(int value)\n    {\n        for (int i = 0; i < Count; i++) Items[i] = value;\n    }\n}\n[FusionCompile]\npublic static class Fill\n{\n    static readonly Bag bag = new Bag(32768);\n    public static void Step(float dt, ref Filled filled, BodyColumns body)\n    {\n        filled.Turn++;\n        for (int round = 0; round < 16; round++) bag.Fill(filled.Turn + round);\n        filled.Last = bag.Items[filled.Turn & 32767];\n    }\n}\n";
const NESTED_CS =
  "// Nested loops with a branch: each of the first rows looks at those after it and counts\n// the ones nearby into its cell.\nusing Coldwave;\n[FusionCompile]\npublic static class Nested\n{\n    public static void Step(float dt, BodyColumns body)\n    {\n        int some = body.Rows < 768 ? body.Rows : 768;\n        for (int i = 0; i < some; i++)\n        {\n            float x = body.X[i], y = body.Y[i];\n            int near = 0;\n            for (int j = 0; j < some; j++)\n            {\n                float dx = body.X[j] - x, dy = body.Y[j] - y;\n                if (dx * dx + dy * dy < 400f) near++;\n            }\n            body.Cell[i] = near;\n        }\n    }\n}\n";
const MATHS_CS =
  "// Maths-heavy: a sine, a cosine and a square root a row.\nusing Coldwave;\n[State] public struct Swing { public double Sum; }\n[FusionCompile]\npublic static class Swung\n{\n    public static void Step(float dt, ref Swing swing, BodyColumns body)\n    {\n        int some = body.Rows < 20000 ? body.Rows : 20000;\n        double sum = 0.0;\n        for (int i = 0; i < some; i++)\n        {\n            double a = body.X[i] * 0.01;\n            double s = Maths.Sin(a), c = Maths.Cos(a);\n            sum += System.Math.Sqrt(s * s + c * c * (double)body.Heat[i]);\n        }\n        swing.Sum = sum;\n    }\n}\n";

/** r538's refusal of a line of fill.cs, as `game.check` gives it. */
const REFUSED = {
  file: "fill.cs",
  line: 13,
  code: "E0309",
  error: true,
  message:
    "E0309 fill.cs line 14: the script did not compile: CW100: calling `System.Console.WriteLine` (a `[FusionCompile]` class calls only methods of `[FusionCompile]` classes) is not in Fusion, the part of C# that runs with no .NET under it: `System.Console.WriteLine(value)`. Fix that line and save it again.",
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

/** The game on disk, nothing refused, and the engine's answers: held while `__fusionHold` is set. */
async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    ({ files, answer }) => {
      const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
      const root = game.root;
      game.files[`${root}/game.toml`] =
        'name = "Bench"\nscene = "demo.toml"\nscripts = ["integrate.cs", "fill.cs", "nested.cs", "maths.cs"]\n';
      for (const [name, text] of Object.entries(files)) game.files[`${root}/${name}`] = text;
      window.__studio.problems = [];
      const at = (name: string | null) => (name ? `${root}/${name}` : null);
      const w = window as unknown as { __fusionHold: boolean; __fusionAsked: number; __fusionRelease?: () => void };
      w.__fusionHold = false;
      w.__fusionAsked = 0;
      const h = window.__ipc.handlers;
      h.engine_fusion = () => ({
        routes: [],
        module: window.__studio.problems.some((p) => p.message.includes("CW100"))
          ? null
          : {
              scripts: Object.keys(files).map((n) => `${root}/${n}`),
              moduleBytes: answer.moduleBytes,
              loops: answer.loops.map((l) => ({ ...l, file: at(l.file)! })),
            },
      });
      h.engine_fusion_code = () => {
        w.__fusionAsked += 1;
        const said = {
          ...answer,
          functions: answer.functions.map((f) => ({ ...f, file: at(f.file) })),
          loops: answer.loops.map((l) => ({ ...l, file: at(l.file)! })),
        };
        if (!w.__fusionHold) return said;
        return new Promise((resolve) => {
          w.__fusionRelease = () => resolve(said);
        });
      };
    },
    {
      files: { "integrate.cs": INTEGRATE_CS, "fill.cs": FILL_CS, "nested.cs": NESTED_CS, "maths.cs": MATHS_CS },
      answer: BENCH_ANSWER,
    },
  );
  await detectStudioProject(page);
}

/** The check answers again, as after a save: with `problems`. */
async function checkSays(page: Page, problems: (typeof REFUSED)[]) {
  await page.evaluate((problems) => {
    window.__studio.problems = problems;
    const root = (window as unknown as { __studioGame: StudioGame }).__studioGame.root;
    window.__ipc.emit({ type: "fsChanged", created: [], modified: [`${root}/fill.cs`], removed: [] });
  }, problems);
}

async function openFile(page: Page, name: string, line = 0) {
  await page.evaluate(
    async ({ name, line }) => {
      const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
      const root = game.root;
      const backend = "/src/editor/core/backend.ts";
      const docs = (await import(/* @vite-ignore */ backend)).docBackend() as { files: Map<string, string> };
      if (!docs.files.has(`${root}/${name}`)) docs.files.set(`${root}/${name}`, game.files[`${root}/${name}`]!);
      const contributions = await import(/* @vite-ignore */ "/src/workbench/contributions.ts".toString());
      await contributions.editorService().openFile(`${root}/${name}`, { focus: true, selection: { line, col: 0 } });
    },
    { name, line },
  );
}

test("each method Fusion compiled shows beside its C#, as WebAssembly and as machine code, with its loops", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.layout.code");
  await openFile(page, "integrate.cs");
  await page.getByRole("button", { name: "Fusion", exact: true }).click();
  const panel = page.getByTestId("studio-fusion-code");
  await expect(panel).toBeVisible();
  // The methods of each script, in the game's order, each with its bytes in the module.
  const methods = panel.getByRole("navigation", { name: "Methods Fusion compiled" });
  await expect(methods.getByRole("group")).toHaveText([/integrate\.cs/, /fill\.cs/, /nested\.cs/, /maths\.cs/]);
  await expect(methods.locator('[data-fusion-function="1"]')).toHaveAttribute("aria-current", "true");
  // The head: the method, its lines (its own, from its declaration), its bytes, and the engine that said it.
  await expect(panel.locator("[data-fusion-method]")).toHaveText("integrate_step");
  await expect(panel.getByText("integrate.cs:8–11")).toBeVisible();
  await expect(panel.locator("[data-fusion-bytes]")).toHaveText("361 bytes");
  await expect(panel.locator("[data-fusion-engine]")).toHaveText("engine 0.5.0 r556 · 72e3d52d8764");
  // The WebAssembly as the module has it, and the loop's word at its line of the C#.
  const listing = panel.locator('[data-fusion-listing="wasm"] .cm-content');
  await expect(listing).toContainText("f32x4.splat");
  await expect(panel.locator('[data-fusion-loop="8"]')).toHaveText("four rows at a time");
  await expect(panel.locator('[data-fusion-foot="wasm"]')).toContainText("what a web page runs");
  await shoot(page, "fusion-code-wasm");

  await panel.getByRole("tab", { name: "Machine code" }).click();
  await expect(panel.locator('[data-fusion-listing="machine"] .cm-content')).toContainText("stp");
  await expect(panel.locator('[data-fusion-foot="machine"]')).toContainText("runs: aarch64, cc");
  await expect(panel.locator('[data-fusion-foot="machine"]')).toContainText(
    "not what a phone or another computer runs",
  );
  await shoot(page, "fusion-code-machine");

  // A loop that goes one row at a time says why, in the engine's words, under its line.
  await methods.getByRole("button", { name: /nested_step/ }).click();
  const narrow = panel.locator('[data-fusion-loop="10"]');
  await expect(narrow).toContainText("one row at a time");
  await expect(narrow).toContainText("a loop inside it");
  await expect(panel.locator('[data-fusion-loop="14"]')).toHaveText("four rows at a time");
  await shoot(page, "fusion-code-loop");
});

test("a method the C compiler folded says so and names its callers, each a click away; the caret picks a method", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.layout.code");
  await run(page, "studio.fusion.show");
  await run(page, "studio.fusion.machine");
  const panel = page.getByTestId("studio-fusion-code");
  await panel.getByRole("button", { name: /musl_sin_2/ }).click();
  const folded = panel.locator("[data-fusion-folded]");
  await expect(folded).toContainText("The C compiler took this method into the functions that call it");
  // A method of the engine's library written for maths.cs has no line of it, and says so.
  await expect(panel.getByText("No line of this script is this method's own")).toBeVisible();
  const caller = folded.locator('[data-fusion-caller="swung_step"]');
  await expect(caller).toContainText("bytes");
  await shoot(page, "fusion-code-folded");
  await caller.click();
  await expect(panel.locator("[data-fusion-method]")).toHaveText("swung_step");

  // The caret in Fill.Step of fill.cs, in the editor, picks that method.
  await openFile(page, "fill.cs", 22);
  await expect(panel.locator("[data-fusion-method]")).toHaveText("fill_step");
  await expect(panel.getByText("fill.cs:23–25")).toBeVisible();
});

test("after a save the panel says Fusion is compiling, and a refused line shows instead of code", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.layout.code");
  await run(page, "studio.fusion.show");
  const panel = page.getByTestId("studio-fusion-code");
  await expect(panel.locator("[data-fusion-method]")).toHaveText("integrate_step");
  await page.evaluate(() => ((window as unknown as { __fusionHold: boolean }).__fusionHold = true));
  await checkSays(page, []);
  const compiling = panel.locator("[data-fusion-compiling]");
  await expect(compiling).toHaveText("Compiling again");
  await shoot(page, "fusion-code-compiling");
  await page.evaluate(() => (window as unknown as { __fusionRelease: () => void }).__fusionRelease());
  await expect(compiling).toHaveCount(0);

  await checkSays(page, [REFUSED]);
  const refused = panel.locator('[data-fusion-code-state="refused"]');
  await expect(refused).toContainText("Fusion refuses a line, so it has no code to show.");
  await expect(refused.locator('[data-fusion-place="fill.cs:14"]')).toContainText(
    "Calling Console.WriteLine is not in Fusion",
  );
  await shoot(page, "fusion-code-refused");
});
