/**
 * Code beside the running game: each line's script work in the gutter, as the engine's
 * profiler samples it (`profile.flame`), a number of the script scrubbed into the running game
 * on the step it stands at (`script.reload`), a call's page of the reference as the engine
 * prints it (`reference.read`), and a C# script's problem under its line with the engine's own
 * call as its fix. On the stubbed game, with the answers recorded in
 * `fixtures/studio/code-intel-r336.json` (the profiler's from its build, r342).
 */
import type { Page } from "@playwright/test";
import { box, shots } from "./codeFixture";
import { checkFinds, hoverWord, openIntel, RECORDED, SCRIPT } from "./codeIntelFixture";

/** The script with the part misspelt on line 25, as the recorded check found it. */
const RECORDED_TYPO = SCRIPT.replace('get(player, "Player", "vy")', 'get(player, "Playr", "vy")');
import { expect, ipcCalls, test } from "./fixtures";

test.setTimeout(60_000);

const area = (page: Page) => page.locator("[data-editor-area] .cm-editor");
const line = (page: Page, has: string) => area(page).locator(".cm-line", { hasText: has }).first();
const number = (page: Page, n: number) =>
  area(page)
    .locator(".cm-lineNumbers .cm-gutterElement")
    .filter({ hasText: new RegExp(`^${n}$`) });

interface Flame {
  flame: { said: Record<string, unknown> };
  reference: Record<string, { text?: string; code?: number; message?: string }>;
}

/** The engine answers `profile.flame` and `reference.read` as recorded. */
async function liveEngine(page: Page) {
  await page.evaluate(
    ({ flame, reference }) => {
      const h = window.__ipc.handlers;
      const read = h.engine_read!;
      h.engine_read = (args) => {
        const asked = JSON.parse(args.params as string);
        if (args.method === "profile.flame") return JSON.stringify({ ...flame.said, from: asked.from, to: asked.to });
        if (args.method === "reference.read") {
          const said = reference[asked.name];
          if (said?.text) return JSON.stringify(said);
          throw { kind: "invalidInput", message: said?.message ?? "E0413", detail: null, data: null };
        }
        return read(args);
      };
    },
    RECORDED as unknown as Flame,
  );
}

async function step(page: Page, times: number) {
  const button = page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true });
  for (let i = 0; i < times; i++) await button.click();
}

test("each line's script work stands in the gutter as the engine's profiler sampled it, the most in the caution's hue", async ({
  workbench: page,
}) => {
  await openIntel(page);
  await liveEngine(page);
  await step(page, 3);
  // Asked of the second up to the step the game stands at, once the game is there.
  const flames = async () =>
    (await ipcCalls(page, "engine_read"))
      .filter((c) => c.method === "profile.flame")
      .map((c) => JSON.parse(c.params as string) as { to: number; nodes: number });
  await expect.poll(async () => (await flames()).some((f) => f.to === 3 && f.nodes === 200)).toBe(true);
  // demo.luau:18 did 51 units a step, the most: its bar is the longest and amber; :20 and :49 did 17.
  const hot = number(page, 18);
  await expect(hot).toHaveClass(/cm-studio-work-hot/);
  await expect(hot).toHaveClass(/cm-studio-work-8/);
  await expect(number(page, 20)).toHaveClass(/cm-studio-work-3/);
  await expect(number(page, 49)).toHaveClass(/cm-studio-work-3/);
  await expect(number(page, 19)).not.toHaveClass(/cm-studio-work/);
  await expect(hot).toHaveAttribute(
    "title",
    /^Line 18: 51 units of script work a step over steps 1 to 3, 60% of demo\.luau's$/,
  );
  // The bar stands left of the number, in the hue of a measure.
  const bar = await hot.evaluate((el) => {
    const s = getComputedStyle(el, "::before");
    return { width: s.width, color: s.backgroundColor };
  });
  expect(bar.width).toBe("18px");
  await shots(page, "live-work");
});

test("⌥ and a drag on a number of the script: the text moves a notch every 4 px and the running game takes the script on the same step", async ({
  workbench: page,
}) => {
  await openIntel(page);
  await liveEngine(page);
  await step(page, 2);
  const jump = line(page, "jump_speed = 620");
  await jump.scrollIntoViewIfNeeded();
  const at = await page.evaluate(async () => {
    const api = await import(/* @vite-ignore */ "/src/editor/api.ts".toString());
    const view = api.activeEditor()!.view;
    const pos = view.state.doc.toString().indexOf("620") + 1;
    const c = view.coordsAtPos(pos)!;
    return { x: c.left, y: (c.top + c.bottom) / 2 };
  });
  await page.keyboard.down("Alt");
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(line(page, "jump_speed = 630")).toBeVisible();
  // The game was handed the script as it is now, and it stays at its step; the file is not written.
  await expect.poll(async () => (await ipcCalls(page, "engine_reload")).length).toBeGreaterThan(0);
  const reload = (await ipcCalls(page, "engine_reload")).at(-1)!;
  expect(reload.name).toBe("demo.luau");
  expect(reload.source).toContain("jump_speed = 630,");
  expect(await ipcCalls(page, "fs_write_text")).toEqual([]);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "2");
  await shots(page, "live-scrub");
});

test("a call's page of the reference is the engine's own, with its example", async ({ workbench: page }) => {
  await openIntel(page);
  await liveEngine(page);
  await page.evaluate(() =>
    window.__ipc.emit({ type: "fsChanged", created: [], modified: ["/dev/acme-api/game.toml"], removed: [] }),
  );
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const luau = await import(/* @vite-ignore */ "/src/features/studio/luau.ts".toString());
        return luau.luauApi().components.has("Player");
      }),
    )
    .toBe(true);
  await hoverWord(page, 'local vy = get(player, "Player", "vy")', "get");
  await page.locator(".cm-tooltip-hover").getByRole("link", { name: "get in the reference" }).click();
  const doc = page.locator(".cm-lsp-markdown", { hasText: "Page: scripts" }).last();
  await expect(doc).toBeVisible();
  await expect(doc).toContainText('local x = get(find("hero"), "Transform", "x")');
  await shots(page, "live-reference");
});

test("a C# script's problem stands under its line with the analyzer's code, and the fix writes the engine's own call", async ({
  workbench: page,
}) => {
  const hero = [
    "using Coldwave;",
    "",
    "public static class Main",
    "{",
    "    public static void Step(float dt, TransformColumns transform, ref Game game)",
    "    {",
    "        double s = System.Math.Sin(game.Steps * 0.1);",
    "    }",
    "}",
    "",
  ].join("\n");
  await openIntel(page);
  await page.evaluate(async (hero) => {
    const docs = (window as unknown as { __codeDocs: Map<string, string> }).__codeDocs;
    docs.set("/dev/acme-api/Hero.cs", hero);
    const contributions = await import(/* @vite-ignore */ "/src/workbench/contributions.ts".toString());
    await contributions.editorService().openFile("/dev/acme-api/Hero.cs", { focus: true });
  }, hero);
  await expect(page.getByRole("tab", { name: "Hero.cs", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.evaluate(() => {
    window.__studio.problems = [
      {
        file: "Hero.cs",
        line: 6,
        code: "E0309",
        error: true,
        message:
          "E0309 Hero.cs line 7: the script did not compile: CW104: `Math.Sin` gives different answers on different machines (measured: Linux against macOS, one in twenty); `Maths.Sin` is the engine's own and the same everywhere. Fix that line and save it again.",
      },
    ];
    window.__ipc.emit({ type: "fsChanged", created: [], modified: ["/dev/acme-api/Hero.cs"], removed: [] });
  });
  const problem = area(page).locator('[data-problem="E0309"]');
  await expect(problem).toBeVisible();
  await expect(problem).toContainText("CW104");
  await expect(problem.locator("div").first()).toContainText("Math.Sin gives different answers on different machines");
  const on = line(page, "System.Math.Sin");
  expect((await box(problem)).y).toBeGreaterThanOrEqual((await box(on)).y + (await box(on)).height - 1);
  await shots(page, "live-csharp");
  await problem.getByRole("button", { name: "Use Maths.Sin" }).click();
  await expect(line(page, "double s = Maths.Sin(game.Steps * 0.1);")).toBeVisible();
});

test("a problem's Ask the agent goes through the editor's one way to ask (studio.agent.ask) with the line and the engine's words", async ({
  workbench: page,
}) => {
  await openIntel(page, RECORDED_TYPO);
  // Where the shared ask is in the build, Code hands it the ask: here one that keeps what it is given.
  await page.evaluate(async () => {
    const actions = await import(/* @vite-ignore */ "/src/platform/actions.ts".toString());
    actions.registerAction({
      id: "studio.agent.ask",
      title: "Ask the agent about this",
      run: ({ arg }: { arg: unknown }) => {
        (window as unknown as { __asked: unknown[] }).__asked = [
          ...((window as unknown as { __asked?: unknown[] }).__asked ?? []),
          arg,
        ];
      },
    });
  });
  await checkFinds(page, RECORDED.check.typo.problems);
  const problem = area(page).locator('[data-problem="E0302"]');
  await problem.getByRole("button", { name: "Ask the agent" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __asked?: unknown[] }).__asked ?? []))
    .toEqual([
      {
        words: "Fix what the engine's check found at demo.luau:25",
        at: "demo.luau:25",
        said: { label: "E0302", text: RECORDED.check.typo.problems[0]!.message },
      },
    ]);
});
