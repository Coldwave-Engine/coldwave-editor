/**
 * "Open a folder…" never ends at a grey line. A folder that is not a game itself is looked into
 * three levels down: one game inside opens, with its project file; several are offered, the one
 * its README or scripts name first and a bench or a lab last; none is said with what to do
 * (make a game there, or choose another folder). The folders are a stubbed tree: the engine
 * door answers a folder's project files as its rule does (a .toml whose `scene` is a string).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { HOME, stubHome, theme } from "./homeFixture";

const SHOTS = process.env.STUDIO_SHOTS;
const WORLD = `${HOME}/Documents/github/coldwave-world`;
const ONE = `${HOME}/Documents/one-inside`;
const EMPTY = `${HOME}/Documents/notes`;
const MANY = `${HOME}/Documents/many`;

const project = (scene: string, scripts: string, more = "") =>
  `space = "3d"\nscene = "${scene}"\nscripts = [${scripts}]\n${more}`;

/** The folders as they are on disk: each folder's folders and files (with their text). */
const TREE: Record<string, { dirs: string[]; files: Record<string, string> }> = {
  // A game's repository with its game one level down, among six project files.
  [WORLD]: {
    dirs: [".git", "bin", "build", "harbor", "docs", "downloads", "tools"],
    files: {
      "README.md": "# Harbor\nShips come in at dusk.\n",
      "harbor.sh": "exec $BIN dev harbor/harbor.toml\n",
      ENGINE: 'revision = "r289"\n',
    },
  },
  [`${WORLD}/harbor`]: {
    dirs: ["scenes", "tests"],
    files: {
      "harbor.toml": project("scenes/play.toml", '"Game.cs"', 'replay = { steps = 1704, checksum = "b99e" }\n'),
      "game.toml": project("slice.toml", '"world.luau"', 'replay = { steps = 1200, checksum = "110a" }\n'),
      "bench1080.toml": project("scenes/play.toml", '"Game.cs"'),
      "fxlab.toml": project("lab.toml", '"FxLab.cs"'),
      "sweep.toml": project("scenes/play.toml", '"Game.cs"'),
      "try.toml": project("scenes/play.toml", '"Game.cs"'),
      "slice.toml": '[[entities]]\nname = "floor"\n',
    },
  },
  [`${WORLD}/docs`]: { dirs: [], files: { "notes.toml": 'title = "not a game"\n' } },
  [`${WORLD}/tools`]: { dirs: [], files: {} },
  // A folder whose one game is two levels down.
  [ONE]: { dirs: ["games"], files: {} },
  [`${ONE}/games`]: { dirs: ["arena"], files: {} },
  [`${ONE}/games/arena`]: { dirs: [], files: { "game.toml": 'scene = "arena.toml"\nscripts = ["main.luau"]\n' } },
  // A folder of many games, each in a folder of its own, with a folder of tests beside them.
  [MANY]: { dirs: ["games", "tests"], files: {} },
  [`${MANY}/games`]: {
    dirs: ["arena", "boats", "caves", "dunes", "embers", "forge", "gates", "hills", "isles"],
    files: {},
  },
  ...Object.fromEntries(
    ["arena", "boats", "caves", "dunes", "embers", "forge", "gates", "hills", "isles"].map((name) => [
      `${MANY}/games/${name}`,
      { dirs: [], files: { "game.toml": 'scene = "a.toml"\nscripts = ["main.luau"]\n' } },
    ]),
  ),
  [`${MANY}/tests`]: { dirs: [], files: { "smoke.toml": 'scene = "a.toml"\nscripts = ["main.luau"]\n' } },
  // A folder with no game in it, at any depth.
  [EMPTY]: { dirs: ["drafts"], files: { "todo.md": "- buy milk\n" } },
  [`${EMPTY}/drafts`]: { dirs: [], files: {} },
};

async function landing(page: Page) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await stubHome(page, { askTrust: true });
  await expect(page.getByTestId("start-landing")).toBeVisible();
  await page.evaluate((tree) => {
    const h = window.__ipc.handlers;
    const join = (folder: string, name: string) => `${folder}/${name}`;
    const isProject = (text: string) => /^\s*scene\s*=\s*"/m.test(text);
    const [files, dirs, texts] = [h.engine_project_files!, h.fs_read_dir!, h.fs_read_text!];
    h.engine_project_files = (args) => {
      const at = tree[String(args.path)];
      if (!at) return files(args);
      const found = Object.entries(at.files)
        .filter(([name, text]) => name.endsWith(".toml") && isProject(text))
        .map(([file, text]) => ({ file, space: /space = "3d"/.test(text) ? "3d" : "2d", scenes: 1 }))
        .sort(
          (a, b) => Number(b.file === "game.toml") - Number(a.file === "game.toml") || a.file.localeCompare(b.file),
        );
      return { files: found, open: found[0]?.file ?? null, below: [] };
    };
    h.fs_read_dir = (args) => {
      const at = tree[String(args.path)];
      if (!at) return dirs(args);
      const entry = (name: string, kind: string) => ({
        name,
        kind,
        path: join(String(args.path), name),
        size: 0,
        mtimeMs: null,
        ignored: false,
        excluded: false,
      });
      return [...at.dirs.map((d) => entry(d, "dir")), ...Object.keys(at.files).map((f) => entry(f, "file"))];
    };
    h.fs_read_text = (args) => {
      const path = String(args.path);
      const folder = path.slice(0, path.lastIndexOf("/"));
      const text = tree[folder]?.files[path.slice(path.lastIndexOf("/") + 1)];
      return text ?? texts(args);
    };
    // A game inside was answered for before: it opens without the question.
    const status = h.project_trust_status!;
    h.project_trust_status = (args) =>
      String(args.path) in tree && String(args.path) !== Object.keys(tree)[0]
        ? { root: args.path, trusted: true, decided: true }
        : status(args);
    h.engine_choose_project_file = () => null;
    h.window_open_project = () => ({ kind: "current" });
  }, TREE);
}

async function openFolder(page: Page, path: string) {
  await page.evaluate(async (path) => {
    const actions = "/src/platform/actions.ts";
    void (await import(/* @vite-ignore */ actions)).executeAction("file.openProjectPath", path);
  }, path);
}

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
  await theme(page, "dark");
}

test("a repository with its game a folder down offers its games, the one its script plays first and the lab and bench last", async ({
  workbench: page,
}) => {
  await landing(page);
  await openFolder(page, WORLD);
  const dialog = page.getByRole("dialog", { name: "Which game in ~/Documents/github/coldwave-world?" });
  await expect(dialog).toBeVisible();
  const games = dialog.getByRole("option");
  // The games of harbor/ first; its bench, lab, sweep and try folded under one button.
  await expect(dialog.getByRole("group", { name: "harbor" })).toBeVisible();
  await expect(games).toHaveCount(2);
  const more = dialog.getByRole("button", { name: "4 more: tests, benches and labs" });
  await expect(more).toBeVisible();
  await shots(page, "within-harbor");
  await more.click();
  await expect(games).toHaveCount(6);
  // Named by harbor.sh, and recording a run; then the other that records one; the asides last.
  expect(await games.evaluateAll((all) => all.map((g) => g.getAttribute("data-game")))).toEqual([
    "harbor/harbor.toml",
    "harbor/game.toml",
    "harbor/bench1080.toml",
    "harbor/fxlab.toml",
    "harbor/sweep.toml",
    "harbor/try.toml",
  ]);
  await expect(games.first()).toContainText("3D · 1 scene · C# · records a run");
  // Nothing was opened, and no grey line said there is no project file.
  expect(await ipcCalls(page, "open_project")).toEqual([]);
  await expect(page.getByText(/There is no project file/)).toHaveCount(0);
  // The one chosen opens: its folder, with its project file.
  await games.first().click();
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: `${WORLD}/harbor` }]);
  await expect.poll(() => ipcCalls(page, "engine_choose_project_file")).toEqual([{ file: "harbor.toml" }]);
});

test("a folder whose one game is deeper down opens that game", async ({ workbench: page }) => {
  await landing(page);
  await openFolder(page, ONE);
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: `${ONE}/games/arena` }]);
  await expect(page.getByRole("dialog", { name: /Which game/ })).toHaveCount(0);
  // It opens with the file it opens with: no other is chosen.
  expect(await ipcCalls(page, "engine_choose_project_file")).toEqual([]);
});

test("a folder with no game in it says so with what to do: make one there, or choose another", async ({
  workbench: page,
}) => {
  await landing(page);
  await openFolder(page, EMPTY);
  const dialog = page.getByRole("dialog", { name: "There is no game in ~/Documents/notes" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Make a game here" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Choose another folder…" })).toBeVisible();
  await expect(page.getByText(/There is no project file/)).toHaveCount(0);
  await shots(page, "within-none");
  // Make a game here: the new game is named in that folder.
  await dialog.getByRole("button", { name: "Make a game here" }).click();
  await expect(dialog).toHaveCount(0);
  const name = page.getByRole("textbox", { name: /name/i }).first();
  await expect(name).toBeVisible();
  await expect(page.getByText(`~/Documents/notes/`, { exact: false }).first()).toBeVisible();
});

test("a game whose project file is not valid TOML says its line and opens the file, never offers a new game", async ({
  workbench: page,
}) => {
  await landing(page);
  const file = `${EMPTY}/game.toml`;
  await page.evaluate(
    ({ root, file }) => {
      const h = window.__ipc.handlers;
      const files = h.engine_project_files!;
      h.engine_project_files = (args) =>
        String(args.path) === root
          ? {
              files: [],
              open: null,
              below: [],
              broken: { file: "game.toml", path: file, line: 3, message: "expected `=`" },
            }
          : files(args);
      h.open_paths = () => null;
    },
    { root: EMPTY, file },
  );
  await openFolder(page, EMPTY);
  const dialog = page.getByRole("dialog", { name: "The game in ~/Documents/notes could not be read" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("start-broken")).toContainText(
    "game.toml is there, but line 3 is not written the way the engine reads it.",
  );
  await expect(dialog.getByRole("button", { name: "Make a game here" })).toHaveCount(0);
  // The reader's own words are behind Details.
  await expect(dialog.getByText("game.toml:3: expected `=`")).toBeHidden();
  await dialog.getByText("Details").click();
  await expect(dialog.getByText("game.toml:3: expected `=`")).toBeVisible();
  await shots(page, "within-broken");
  await dialog.getByRole("button", { name: "Open game.toml" }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.__ipc.calls.some((c) => JSON.stringify(c.args).includes("notes/game.toml"))))
    .toBe(true);
});

test("one of your games whose folder is gone leaves the list, said quietly beside the count", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await stubHome(page, { gone: "brickyard" });
  const shelf = page.getByRole("listbox", { name: "Your games" });
  await expect(page.getByTestId("start-gone")).toHaveText("brickyard is gone from its folder");
  await expect(shelf.getByRole("option", { name: "brickyard" })).toHaveCount(0);
  await expect(shelf.getByRole("option")).toHaveCount(4);
  await expect(page.getByText(/does not exist|There is no project file/)).toHaveCount(0);
  // And the editor's own list of recent projects forgets it.
  expect(await ipcCalls(page, "remove_recent_project")).toEqual([{ path: `${HOME}/Documents/Coldwave/brickyard` }]);
  await shots(page, "within-gone");
});

test("many games inside are grouped by folder, a test folder folded, and found by a filter", async ({
  workbench: page,
}) => {
  await landing(page);
  await openFolder(page, MANY);
  const dialog = page.getByRole("dialog", { name: "Which game in ~/Documents/many?" });
  await expect(dialog).toBeVisible();
  // Each game in a group of its own folder; the tests folder's game folded away.
  await expect(dialog.getByRole("option")).toHaveCount(9);
  await expect(
    dialog.getByRole("group", { name: "tests" }).getByRole("button", { name: "1 more: a test, bench or lab" }),
  ).toBeVisible();
  const filter = dialog.getByRole("textbox", { name: "Filter the games by path" });
  await filter.fill("emb");
  await expect(dialog.getByRole("option")).toHaveText([/games\/embers\/game\.toml/]);
  await shots(page, "within-many");
  await dialog.getByRole("option").first().click();
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: `${MANY}/games/embers` }]);
});
