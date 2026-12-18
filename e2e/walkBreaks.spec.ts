/**
 * What the real app did wrong on 1 Dec 2026, each held against the drawn screen it broke: a
 * script stopped in Code by an error (the stopped line in view and marked, and the sentence of
 * what went wrong), the values beside the lines and the earlier stops, Code opening on the
 * game's script, New script… keeping the run, the Step cost row's words going to the step they
 * name, Find anything finding a script's lines under a scene that names a thing many times, and
 * the way back from the Export view.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { openCode, openScript, SCRIPT } from "./codeFixture";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });
test.setTimeout(60_000);

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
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

async function run(page: Page, id: string, arg?: unknown) {
  await page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );
}

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

test("C2, M7: a script that fails far down its text is stopped in view, its line marked, and says what went wrong", async ({
  workbench: page,
}) => {
  // The first 2D game's rules, then sixty lines more, then a function that adds nil to a number.
  const filler = Array.from({ length: 60 }, (_, i) => `local unused_${i} = ${i}`).join("\n");
  const text = `${SCRIPT}\n${filler}\nlocal function boom(x)\n    return x + nil\nend\n`;
  const at = text.split("\n").findIndex((l) => l.includes("return x + nil")) + 1;
  await openCode(page, text);
  await openScript(page);
  const line = page.locator("[data-editor-area] .cm-line.cm-studio-stopped");
  await expect(page.locator("[data-editor-area] .cm-line").first()).toBeInViewport();
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  // The engine holds the script where it raised the error, in its own words.
  await page.evaluate(
    (at) =>
      window.__studio.holdAt(
        at,
        257,
        "player",
        "boom",
        12,
        `E0302 demo.luau line ${at}: attempt to perform arithmetic (add) on number and nil`,
      ),
    at,
  );
  await expect(page.getByRole("region", { name: "Stopped" })).toBeVisible();
  // The stopped line is brought into view and marked, as code frame 2 draws it.
  await expect(line).toHaveText(/return x \+ nil/);
  await expect(line).toBeInViewport();
  await expect(page.locator("[data-editor-area] .cm-lineNumbers .cm-studio-stopped-number")).toHaveText(String(at));
  // And the sentence of what went wrong leads the dock, as M7 writes it: the file, the line, the words.
  await expect(page.getByTestId("studio-stop-error")).toHaveText(
    `demo.luau, line ${at}: attempt to perform arithmetic (add) on number and nil`,
  );
  await shots(page, "walk37-c2-error-in-view");
});

test("C2: the parameters' card of the call being written goes when the script stops at its line", async ({
  workbench: page,
}) => {
  const text = `${SCRIPT}\nlocal function boom(x)\n    set(x, "Mover", "vx", x + nil)\nend\n`;
  const at = text.split("\n").findIndex((l) => l.includes("x + nil")) + 1;
  await openCode(page, text);
  // The engine's reference names set's parameters, as `frost reference --types` writes them.
  await page.evaluate(async () => {
    window.__ipc.handlers.engine_reference = () => ({
      types: "declare function set(entity: Entity, component: string, field: string, value: Sent)\n",
      text: "",
      game: true,
      names: { actions: [], sounds: [], libraries: [], scenes: [] },
    });
    const luau = "/src/features/studio/luau.ts";
    await (await import(/* @vite-ignore */ luau)).readReference();
  });
  const area = page.locator("[data-editor-area]");
  // The caret among the call's arguments, a character typed: the card of set's parameters shows.
  await area
    .locator(".cm-content")
    .first()
    .evaluate((content) => {
      type Held = { view?: import("@codemirror/view").EditorView };
      const node = content as unknown as { cmView?: Held; cmTile?: Held };
      const view = (node.cmView?.view ?? node.cmTile?.view)!;
      const doc = view.state.doc.toString();
      const at = doc.indexOf("x + nil)") + "x + nil".length;
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      view.focus();
    });
  await page.keyboard.type(" ");
  const card = page.locator(".cm-lsp-signature");
  await expect(card).toBeVisible();
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(
    (at) =>
      window.__studio.holdAt(
        at,
        257,
        "player",
        "boom",
        12,
        `E0302 demo.luau line ${at}: attempt to perform arithmetic (add) on number and nil`,
      ),
    at,
  );
  await expect(page.getByRole("region", { name: "Stopped" })).toBeVisible();
  // The stop comes in: the card goes, and the line above the stop is whole.
  await expect(card).toHaveCount(0);
});

test("C2: at a stop the values stand beside the lines that made them, earlier stops at the line are listed, and Ask stands in the dock", async ({
  workbench: page,
}) => {
  const patrol = [
    "local function patrol(slime, dt)",
    "    local s = state",
    "    local x = 29.8",
    "    local reach = 15",
    "    if x > reach then",
    "        x = 0",
    "    end",
    "end",
  ].join("\n");
  const text = `${SCRIPT}\n${patrol}\n`;
  const at = text.split("\n").findIndex((l) => l.includes("if x > reach then")) + 1;
  await openCode(page, text);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  // Stopped there once at step 86, gone on, and stopped there again at step 257.
  await page.evaluate((at) => window.__studio.holdAt(at, 86, "player", "patrol", 70), at);
  await expect(page.getByRole("region", { name: "Stopped" })).toBeVisible();
  await game.getByRole("button", { name: "Go on", exact: true }).click();
  await expect(page.getByRole("region", { name: "Stopped" })).toHaveCount(0);
  await page.evaluate((at) => window.__studio.holdAt(at, 257, "player", "patrol", 70), at);
  await expect(page.getByRole("region", { name: "Stopped" })).toBeVisible();
  // The values beside the lines that made them, after the line's own text (code frame 2).
  const area = page.locator("[data-editor-area]");
  const head = area.locator(".cm-line", { hasText: "local function patrol(slime, dt)" });
  await expect(head.locator(".cm-studio-stopvalue")).toHaveText("slime = player   dt = 0.0167");
  await expect(area.locator(".cm-line", { hasText: "local x = 29.8" }).locator(".cm-studio-stopvalue")).toHaveText(
    "x = 29.8",
  );
  // Under the call path: this line stopped before, at step 86 for player, 0:01.4 into the run.
  const before = page.getByTestId("studio-stops-before");
  await expect(before).toContainText("Stopped at this line before");
  await expect(before.getByRole("button")).toHaveText(["step 86, for player0:01.4"]);
  // And the dock line keeps its Ask while the script is held.
  await expect(page.getByRole("button", { name: "Ask about this stop" })).toBeVisible();
  await shots(page, "walk37-c2-values-before");
});

test("C1: Code opens on the game's script, not on an empty editor", async ({ workbench: page }) => {
  await openCode(page);
  await expect(page.getByRole("tab", { name: "demo.luau", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(
    page.locator("[data-editor-area] .cm-line", { hasText: "local function move(player, dt)" }),
  ).toBeVisible();
  await expect(page.getByText("Search Everywhere")).toHaveCount(0);
  await shots(page, "walk37-c1-opens-on-script");
});

test("R3: New script… keeps the run where it stood and the window where the person was", async ({
  workbench: page,
}) => {
  await openGame(page);
  // Played to step 240.
  await page.evaluate(() => (window.__studio.step = 239));
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true }).click();
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect(picture).toHaveAttribute("data-step", "240");
  await run(page, "studio.script.new", "wind");
  await expect
    .poll(() => ipcCalls(page, "engine_add").then((c) => c.at(-1)))
    .toEqual({ adding: "script", name: "wind", from: null, empty: null });
  // The game is loaded again on the same engine and played back to its step; nothing starts over.
  await expect.poll(() => ipcCalls(page, "engine_switch").then((c) => c.length)).toBe(1);
  expect(await ipcCalls(page, "engine_reset")).toHaveLength(0);
  await expect(picture).toHaveAttribute("data-step", "240");
  // The Game layout stays: the person did not ask for Code.
  await expect(page.getByRole("tab", { name: "Game", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "wind.luau" })).toHaveCount(0);
  await shots(page, "walk37-r3-script-kept");
});

test("R3 from Code: the new script opens in front with the keyboard in it, and ⌘Z at once takes it back", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.layout.code");
  await run(page, "studio.script.new", "wind");
  await expect(page.getByRole("tab", { name: "wind.luau" })).toHaveAttribute("aria-selected", "true");
  const editor = page.locator(".cm-content").filter({ visible: true }).first();
  await expect(editor).toBeFocused();
  await page.keyboard.press("Meta+z");
  await expect.poll(() => ipcCalls(page, "engine_trial_undo").then((c) => c.length)).toBe(1);
  await expect(page.getByRole("tab", { name: "wind.luau" })).toHaveCount(0);
});

test("F2: the Step cost row's words name the slowest step, and a press on them goes to that step", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    const costs: Record<number, number> = {};
    for (let step = 1; step <= 400; step++) costs[step] = step === 150 ? 6.2 : 0.4;
    window.__studio.costs = costs;
  });
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect(picture).toHaveAttribute("data-step", "0");
  await page.evaluate(() => (window.__studio.step = 399));
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true }).click();
  await expect(picture).toHaveAttribute("data-step", "400");
  const words = page
    .getByRole("group", { name: "Step cost" })
    .getByText("6.2 ms · step 150 · demo.luau", { exact: true });
  await expect(words).toBeVisible();
  // Pressed in their middle, well right of the spike they stand beside.
  const box = (await words.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(picture).toHaveAttribute("data-step", "150");
  await expect(page.getByTestId("studio-profiler").getByText("Step 150", { exact: true })).toBeVisible();
});

test("C4: Find anything finds a script's lines though a scene names the thing more times than it lists", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await stubGameFolder(page);
  // Two scenes that name hero six times each, and a script that uses it.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const readText = h.fs_read_text!;
    const many = Array.from({ length: 6 }, (_, i) => `[hero_${i}]\nSprite = { image = "art/hero.png" }`).join("\n");
    h.fs_read_text = (args) => {
      const path = args.path as string;
      if (path.endsWith("/bridge.toml") || path.endsWith("/demo.toml")) return many;
      if (path.endsWith("/demo.luau")) return 'local hero = find("hero")\nset(hero, "Mover", "vx", 1)\n';
      return readText(args);
    };
  });
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await run(page, "studio.find.open");
  const input = page.getByRole("combobox", { name: /Find anything/ });
  await input.fill("hero");
  const lines = page.getByRole("dialog", { name: "Find anything" }).getByRole("group", { name: "Scripts and lines" });
  const rows = lines.getByRole("option");
  await expect(rows).toHaveCount(5);
  // The script's lines first, then each scene's.
  await expect(rows.nth(0)).toContainText("demo.luau");
  await expect(rows.nth(0)).toContainText('local hero = find("hero")');
  await expect(rows.nth(1)).toContainText("demo.luau");
  await shots(page, "walk37-c4-find-script");
});

test("M5: Esc and the bar's Game both go back from the Export view to the game", async ({ workbench: page }) => {
  await openGame(page);
  const view = page.getByRole("region", { name: "Before it leaves" });
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await run(page, "studio.export.view");
  await expect(view).toBeVisible();
  await shots(page, "walk37-m5-export-view");
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  await expect(picture).toBeVisible();
  // Open again: Game, already lit in the bar, is the way back too.
  await run(page, "studio.export.view");
  await expect(view).toBeVisible();
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  await expect(view).toHaveCount(0);
  await expect(picture).toBeVisible();
});
