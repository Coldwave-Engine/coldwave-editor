/**
 * What a walk of the real app found in Code's files, on Ballast (engine r185), each held here
 * with the engine's own answers as it gave them for that game: a script added while Code is up
 * is in the tree at once; a recorded run is listed with the tests, not as a scene; and a file
 * that only a name made as the script runs may load can be removed, while one that something
 * names for certain says where and cannot.
 */
import type { Page } from "@playwright/test";
import { fileRow, fromMenu, look, openCode, shots, tone } from "./codeFixture";
import { expect, test } from "./fixtures";
import { stubGameFileDoor } from "./gameFilesFixture";

test.setTimeout(60_000);

/** The calls of main.luau that load a room by a name made as it runs, as r185's project.refs lists them for any .toml. */
const MADE = [
  [446, 24, "scene.load(ROOMS[state.room])"],
  [450, 24, "scene.load(ROOMS[1])"],
  [475, 32, "scene.load(ROOMS[state.room + 1])"],
  [486, 24, "scene.load(ROOMS[state.room])"],
  [496, 24, "scene.load(ROOMS[1])"],
].map(([line, column, text]) => ({ column, followed: false, line, path: "main.luau", text }));

/** Ballast's recorded run and one of its saved tests in the game's folder, and what r185 says of each. */
async function ballastFiles(page: Page) {
  await stubGameFileDoor(page);
  await page.evaluate(async (made) => {
    const { __codeTexts: texts, __codeFolders: folders } = window as unknown as {
      __codeTexts: Record<string, string>;
      __codeFolders: Record<string, string[]>;
    };
    const root = "/dev/acme-api";
    folders[""]!.push("run.toml", "walk_saved.toml");
    texts["run.toml"] =
      "# A whole game from the title to the last door, played by tools/bot.py over the protocol.\nrecording = [\n    { steps = 30 },\n    { steps = 1, jump = 1 },\n]\n";
    texts["walk_saved.toml"] =
      '# The test walk_saved.\nreplay = { steps = 163, checksum = "a3b3cfdd69c4c8e0", engine = "0.0.1 r124" }\ncheckpoints = []\n';
    texts["game.toml"] += '\n[input]\nrecording = "run.toml"\n';
    const recording = { column: 14, followed: true, line: 90, path: "game.toml", text: 'recording = "run.toml"' };
    const named: Record<string, object[]> = { "walk_saved.toml": made, "run.toml": [recording, ...made] };
    const h = window.__ipc.handlers;
    const refs = h.engine_project_refs!;
    h.engine_project_refs = (args) => {
      const file = args.file as string;
      return named[file] && folders[""]!.includes(file)
        ? { columns: "utf16", file, read: "text", refs: named[file] }
        : refs(args);
    };
    const remove = h.engine_project_remove!;
    h.engine_project_remove = (args) => {
      const file = args.file as string;
      if (!named[file]) return remove(args);
      const by = (named[file] as { path: string; line: number; followed: boolean }[])
        .map((r) => `${r.path}:${r.line}${r.followed ? "" : " (a name made as the script runs)"}`)
        .join(", ");
      throw {
        kind: "invalid",
        message: `E0446: nothing was removed: \`${file}\` is named by ${by}: removing it would leave that pointing at nothing. project.refs lists each place.`,
      };
    };
    h.fs_delete = (args) => {
      const file = (args.path as string).slice(root.length + 1);
      folders[""] = folders[""]!.filter((name) => name !== file);
      delete texts[file];
      return null;
    };
    const library = "/src/features/studio/library.ts";
    await (await import(/* @vite-ignore */ library)).loadLibrary();
  }, MADE);
}

const calls = (page: Page, command: string) =>
  page.evaluate((command) => window.__ipc.calls.filter((c) => c.cmd === command).map((c) => c.args), command);

test("a script added while Code is up is in the files at once, with its menu", async ({ workbench: page }) => {
  await openCode(page);
  await stubGameFileDoor(page);
  const files = page.getByRole("listbox", { name: "The game's files" });
  await expect(files.locator('[data-kind="scripts"]')).toContainText("Scripts1");
  // The engine adds a script as r185 does: its file in the folder, its name in the project file's scripts.
  await page.evaluate(() => {
    const {
      __codeTexts: texts,
      __codeFolders: folders,
      __codeDocs: docs,
    } = window as unknown as {
      __codeTexts: Record<string, string>;
      __codeFolders: Record<string, string[]>;
      __codeDocs: Map<string, string>;
    };
    const h = window.__ipc.handlers;
    const info = h.engine_info!;
    let scripts = ["demo.luau"];
    h.engine_info = (args) => ({ ...(info(args) as object), scripts });
    h.engine_add = ({ name }) => {
      const file = `${name as string}.luau`;
      folders[""]!.push(file);
      texts[file] = `-- ${name as string}: the engine runs \`step\` sixty times a second.\n\nfunction step(dt)\nend\n`;
      texts["game.toml"] = texts["game.toml"]!.replace('scripts = ["demo.luau"]', `scripts = ["demo.luau", "${file}"]`);
      docs.set(`/dev/acme-api/${file}`, texts[file]);
      scripts = [...scripts, file];
      return { file, path: `/dev/acme-api/${file}` };
    };
  });
  await page.evaluate(async () => {
    const actions = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ actions)).executeAction("studio.script.new", "wind");
  });
  await expect(page.getByRole("tab", { name: "wind.luau", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(files.locator('[data-kind="scripts"]')).toContainText("Scripts2");
  const wind = files.locator('[data-file="wind.luau"]');
  await expect(wind).toBeVisible();
  await wind.click({ button: "right" });
  await expect(page.getByRole("menuitem")).toHaveText(["Rename…", "Where it is named", "Remove from the game"]);
  await shots(page, "walk-new-script");
});

test("a recorded run is listed with the tests, not as a scene", async ({ workbench: page }) => {
  await openCode(page);
  await ballastFiles(page);
  const files = page.getByRole("listbox", { name: "The game's files" });
  await expect(files.locator('[data-kind="scenes"]')).toContainText("Scenes2");
  const run = await fileRow(page, "run.toml", "tests");
  await expect(run).toHaveText("run.tomlrecorded run");
  await expect(files.locator('[data-file="walk_saved.toml"]')).toBeVisible();
  await shots(page, "walk-tests");
});

test("a file that only a made name may load is removed; one that something names for certain says where and is not", async ({
  workbench: page,
}) => {
  await openCode(page);
  await ballastFiles(page);
  const card = page.getByTestId("studio-file-card");
  const says = page.getByTestId("studio-file-says");
  const certain = card.getByRole("list", { name: "Places that name it" }).getByRole("listitem");
  const maybe = card.getByRole("list", { name: "Lines that may load it" }).getByRole("listitem");
  const remove = card.getByRole("button", { name: "Remove", exact: true });

  // The recorded run: the project file names it for certain, so it stays; the made names stand apart.
  await fromMenu(page, await fileRow(page, "run.toml", "tests"), "Remove from the game");
  await expect(certain).toHaveText(['game.toml:90recording = "run.toml"']);
  await expect(page.getByTestId("studio-file-maybe")).toHaveText("May be loaded by a name made as the script runs");
  await expect(maybe).toHaveCount(5);
  await expect(maybe.first()).toHaveText("main.luau:446scene.load(ROOMS[state.room])");
  await expect(says).toHaveText(
    "It is still named in 1 place besides the project file's lists. The engine removes a file only when nothing else names it: change that place first.",
  );
  await expect(remove).toBeDisabled();
  await shots(page, "walk-remove-held");
  await card.getByRole("button", { name: "Cancel" }).click();
  expect(await calls(page, "engine_project_remove")).toEqual([]);

  // A saved test: nothing names it; five lines may. The card says so, and Remove removes it.
  const saved = await fileRow(page, "walk_saved.toml", "tests");
  await fromMenu(page, saved, "Remove from the game");
  await expect(certain).toHaveCount(0);
  await expect(maybe).toHaveCount(5);
  await expect(says).toHaveText(
    "Nothing names it for certain. A script loads a file by a name made as it runs: if that name is ever this one, the game says so at that line. The file is deleted; the running game is not changed.",
  );
  expect(await look(says, "color")).toBe(await tone(says, "--amb"));
  await expect(remove).toBeEnabled();
  await shots(page, "walk-remove-maybe");
  await remove.click();
  // The engine refuses it (E0446), as r185 does; nothing names it, so the file is deleted in the step noted.
  await expect(card).toHaveCount(0);
  expect(await calls(page, "engine_files_step")).toEqual([{ paths: ["walk_saved.toml", "game.toml"] }]);
  expect(await calls(page, "engine_project_remove")).toEqual([{ file: "walk_saved.toml" }]);
  expect(await calls(page, "fs_delete")).toEqual([{ path: "/dev/acme-api/walk_saved.toml" }]);
  await expect(saved).toHaveCount(0);
  // Said in the dock's line and let pass (passingNote.tsx), not a balloon that stays.
  await expect(
    page.getByTestId("studio-code-dock").locator("span[title]").filter({ hasText: "Removed walk_saved.toml" }),
  ).toBeVisible();
  expect(await calls(page, "engine_trial_undo")).toEqual([]);
});

test("a file removed is undone and redone as a Remove, never as an Add", async ({ workbench: page }) => {
  await openCode(page);
  await ballastFiles(page);
  const saved = await fileRow(page, "walk_saved.toml", "tests");
  await fromMenu(page, saved, "Remove from the game");
  await page.getByTestId("studio-file-card").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(saved).toHaveCount(0);
  // The step is named for what it is for, as it is noted.
  expect(await calls(page, "engine_step_what")).toEqual([{ step: 40, what: "removed" }]);
  const step = (id: string) =>
    page.evaluate(async (id) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id);
    }, id);
  await step("studio.layout.studio");
  const rail = page.getByRole("group", { name: "Time and changes" });
  await step("studio.step.undo");
  await expect(rail).toContainText("Undone: Remove walk_saved.toml");
  await expect(rail).not.toContainText("to the game");
  await step("studio.step.redo");
  await expect(rail).toContainText("Redone: Remove walk_saved.toml");
  await shots(page, "walk-remove-redone");
});
