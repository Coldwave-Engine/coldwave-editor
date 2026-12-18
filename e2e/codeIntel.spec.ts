/**
 * A game's script read with the engine's own knowledge of the game: the names the engine knows
 * offered inside a script's texts, what a name is under the pointer with a link to its page of
 * the reference, going to where the game declares a name and to every place that names it,
 * renaming it there, and what the engine's check finds
 * under its line with the fix it names. On the stubbed game, with engine r336's answers for the
 * first 2D game as recorded (`codeIntelFixture.ts`).
 */
import type { Locator, Page } from "@playwright/test";
import { box, shots } from "./codeFixture";
import { checkFinds, hoverWord, openIntel, RECORDED, SCRIPT } from "./codeIntelFixture";
import { expect, ipcCalls, test } from "./fixtures";

test.setTimeout(60_000);

const area = (page: Page) => page.locator("[data-editor-area] .cm-editor");
const line = (page: Page, has: string) => area(page).locator(".cm-line", { hasText: has }).first();
const READS_VY = 'local vy = get(player, "Player", "vy")';
/** The app's own modules, asked of in the page. */
const EDITOR_API = "/src/editor/api.ts";
const LUAU = "/src/features/studio/luau.ts";

/** The caret put in the text at `word` on the line that has `has`, `into` characters in, selecting `select`. */
async function caretAt(page: Page, has: string, word: string, into = 0, select = 0) {
  await expect(line(page, has)).toBeVisible();
  await page.evaluate(
    async ({ has, word, into, select, EDITOR_API }) => {
      const api = await import(/* @vite-ignore */ EDITOR_API);
      const view = api.activeEditor()!.view;
      const doc = view.state.doc.toString();
      const at = doc.indexOf(word, doc.indexOf(has)) + into;
      view.focus();
      view.dispatch({ selection: { anchor: at, head: at + select }, scrollIntoView: true });
    },
    { has, word, into, select, EDITOR_API },
  );
}

/** The reference has been read: the editor knows the game's parts. */
async function referenceRead(page: Page) {
  await page.evaluate(() =>
    window.__ipc.emit({ type: "fsChanged", created: [], modified: ["/dev/acme-api/game.toml"], removed: [] }),
  );
  await expect
    .poll(() =>
      page.evaluate(async (LUAU) => {
        const luau = await import(/* @vite-ignore */ LUAU);
        return luau.luauApi().components.has("Player");
      }, LUAU),
    )
    .toBe(true);
}

const tooltip = (page: Page): Locator => page.locator(".cm-tooltip-hover");

test("inside a part's quotes the list is the engine's parts of this game, each with its fields", async ({
  workbench: page,
}) => {
  await openIntel(page);
  await referenceRead(page);
  // "Player" written again from "Pl": the list narrows as the engine says.
  await caretAt(page, READS_VY, '"Player"', 1, "Player".length);
  await page.keyboard.type("Pl");
  const list = page.locator(".cm-tooltip-autocomplete");
  await expect(list).toBeVisible();
  const player = list.locator("li", { hasText: "Player" }).first();
  await expect(player).toBeVisible();
  // The engine's detail of a part: its fields, as the engine lists them.
  await expect(player).toContainText("grounded, vy");
  // The engine was asked, and its names lead the list.
  await expect
    .poll(async () => (await ipcCalls(page, "engine_read")).filter((c) => c.method === "script.complete").length)
    .toBeGreaterThan(0);
  await expect(list.locator("li").first()).toContainText("Player");
  await shots(page, "intel-complete");
  // Chosen with the pointer: a key pressed as the list changes is not taken for a choice.
  await player.click();
  await expect(line(page, READS_VY)).toBeVisible();
});

test("the pointer on an engine call says what it is, and its last line opens its page of the reference", async ({
  workbench: page,
}) => {
  await openIntel(page);
  await referenceRead(page);
  await hoverWord(page, READS_VY, "get");
  await expect(tooltip(page)).toContainText("get(entity: Entity");
  const link = tooltip(page).getByRole("link", { name: "get in the reference" });
  await expect(link).toBeVisible();
  await shots(page, "intel-hover");
  await link.click();
  // The page: the reference's row of the call, and the section it is in.
  const page_ = page.locator(".cm-lsp-markdown", { hasText: "Reads one field" }).last();
  await expect(page_).toBeVisible();
  await expect(page_.locator("h3").first()).toHaveText("get");
  await expect(page_).toContainText("On the reference's page Scripts.");
  await shots(page, "intel-reference");
});

test("what the check finds stands under its line with the fix its message names, and the fix is made", async ({
  workbench: page,
}) => {
  const typo = SCRIPT.replace(READS_VY, READS_VY.replace('"Player"', '"Playr"'));
  await openIntel(page, typo);
  await checkFinds(page, RECORDED.check.typo.problems);
  const problem = area(page).locator('[data-problem="E0302"]');
  await expect(problem).toBeVisible();
  // Under the line it is on, in the engine's words, its code and the fix at the right.
  const on = line(page, '"Playr"');
  expect((await box(problem)).y).toBeGreaterThanOrEqual((await box(on)).y + (await box(on)).height - 1);
  await expect(problem.locator("div").first()).toContainText('No component is named "Playr".');
  await expect(problem).toContainText("E0302");
  const fix = problem.getByRole("button", { name: "Write Player" });
  await expect(fix).toBeVisible();
  // The underline is the name the check names, not the whole line.
  await expect(area(page).locator(".cm-lintRange", { hasText: "Playr" })).toHaveCount(1);
  await shots(page, "intel-problem");
  // By hand or by the agent, equally: the same problem goes to the message being written, with its line.
  await problem.getByRole("button", { name: "Ask the agent" }).click();
  const message = page.getByRole("textbox", { name: "Message" });
  await expect(message).toContainText("Fix what the engine's check found at demo.luau:25");
  await expect(message).toContainText("demo.luau:25");
  await shots(page, "intel-problem-asked");
  await fix.click();
  await expect(line(page, READS_VY)).toBeVisible();
  // Saved, so the game takes it and the files are checked again.
  await page.evaluate(() => (window.__studio.problems = []));
  await expect.poll(() => ipcCalls(page, "engine_check").then((c) => c.length)).toBeGreaterThan(1);
  await expect(problem).toHaveCount(0);
});

test("a local a function writes is moved into state by the fix W0309 names, as code frame 1 draws it", async ({
  workbench: page,
}) => {
  const outside = SCRIPT.replace(
    "local function move(player, dt)",
    "local facing = 1\nlocal function turn(dx)\n    facing = dx\nend\n\nlocal function move(player, dt)",
  );
  await openIntel(page, outside);
  await checkFinds(page, RECORDED.check.outside.problems);
  const problem = area(page).locator('[data-problem="W0309"]');
  await expect(problem).toBeVisible();
  await expect(problem).toHaveAttribute("data-severity", "warning");
  await expect(problem).toContainText(
    "A function writes facing, a local declared outside the script's functions (line 23).",
  );
  await expect(problem.locator('svg[data-icon="warn"]')).toBeVisible();
  await shots(page, "intel-w0309");
  await problem.getByRole("button", { name: "Move it into state" }).click();
  await expect(line(page, "if state.facing == nil then state.facing = 1 end")).toBeVisible();
  await expect(line(page, "state.facing = dx")).toBeVisible();
});

test("⌘B goes to where the game declares a name: a part to the project file, a local in the file, an engine part to its page", async ({
  workbench: page,
}) => {
  await openIntel(page);
  await referenceRead(page);
  await caretAt(page, READS_VY, '"Player"', 2);
  await page.keyboard.press("Meta+KeyB");
  // The project file's [components] line the engine names (`graph.uses`, how "project").
  await expect(page.getByRole("tab", { name: "game.toml", exact: true })).toHaveAttribute("aria-selected", "true");
  const declared = RECORDED.uses["part:Player"]!.uses.find((u) => u.how === "project")!;
  await expect(page.locator("[data-editor-area] .cm-activeLine")).toContainText("Player = { vy = 0.0");
  expect(declared.file).toBe("game.toml");
  await shots(page, "intel-definition");
  await page.getByRole("tab", { name: "demo.luau", exact: true }).click();
  // A local the script declares: in the file.
  await caretAt(page, "local x, y, w, h = shape(player)", "shape", 1);
  await page.keyboard.press("Meta+KeyB");
  await expect(page.locator("[data-editor-area] .cm-activeLine")).toContainText("local function shape(entity)");
  // The engine's own part: what declares it is its page of the reference.
  await caretAt(page, 'get(entity, "Transform", "x")', '"Transform"', 2);
  await page.keyboard.press("Meta+KeyB");
  await expect(page.locator(".cm-lsp-markdown", { hasText: "Transform" }).last()).toBeVisible();
});

test("⌥F7 lists every place the game names a part, and ⇧F6 renames it there once its new name is given", async ({
  workbench: page,
}) => {
  await openIntel(page);
  await referenceRead(page);
  await caretAt(page, READS_VY, '"Player"', 2);
  await page.keyboard.press("Alt+F7");
  const uses = RECORDED.uses["part:Player"]!.uses;
  const asked = (await ipcCalls(page, "engine_read")).filter((c) => c.method === "graph.uses");
  expect(JSON.parse(asked.at(-1)!.params as string)).toEqual({ kind: "part", name: "Player" });
  // The card that says where a file is named, about the part: a row a place, each going to its line.
  const card = page.getByRole("dialog", { name: "Where Player is named" });
  await expect(card).toBeVisible();
  const rows = card.getByRole("list", { name: "Places that name it" }).getByRole("button");
  await expect(rows).toHaveCount(uses.length);
  await expect(rows.first()).toContainText("demo.luau:25");
  await expect(rows.first()).toContainText(READS_VY);
  await expect(card).toContainText(`Named in ${uses.length} places. The files were read as text, not run.`);
  await shots(page, "intel-uses");
  // A row goes to its line: the scene's.
  await rows.filter({ hasText: "demo.toml:21" }).click();
  await expect(page.getByRole("tab", { name: "demo.toml", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "demo.luau", exact: true }).click();

  await caretAt(page, READS_VY, '"Player"', 2);
  await page.keyboard.press("Shift+F6");
  const dialog = page.getByRole("dialog", { name: "Rename Player" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`${uses.length} places in 3 files of the game name it.`);
  await shots(page, "intel-rename");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Hero");
  await page.keyboard.press("Enter");
  await expect.poll(() => ipcCalls(page, "apply_workspace_edit")).toHaveLength(1);
  const [apply] = await ipcCalls(page, "apply_workspace_edit");
  const files = (apply!.edit as { files: { path: string; edits: { new_text: string }[] }[] }).files;
  expect(files.map((f) => f.path.split("/").at(-1)).sort()).toEqual(["demo.luau", "demo.toml", "game.toml"]);
  expect(files.flatMap((f) => f.edits.map((e) => e.new_text))).toEqual(Array(uses.length).fill("Hero"));
});
