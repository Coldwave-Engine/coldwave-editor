/**
 * Code among a game's files on the stubbed game, for the specs of its screens: the game's folder
 * as the file system gives it, what the engine says of its tuning numbers and of what its script
 * keeps, the editor's documents in memory, and what the specs measure with.
 */
import { mkdirSync, readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

// Set STUDIO_SHOTS to a folder to keep pictures of the window, in both themes.
const SHOTS = process.env.STUDIO_SHOTS;

/** The first 2D game's rules, as the engine's own fixture has them. */
export const SCRIPT = readFileSync(
  new URL("../crates/ide-engine/tests/fixtures/first-2d/demo.luau", import.meta.url),
  "utf8",
);

export async function openCode(page: Page, script = SCRIPT) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  // The game's folder as the file system gives it: the project file, two scenes, a script, a
  // library, pictures, a sound.
  await page.evaluate((script) => {
    const h = window.__ipc.handlers;
    const root = "/dev/acme-api";
    const folders: Record<string, string[]> = {
      "": ["game.toml", "demo.toml", "common.toml", "demo.luau", "lib", "art", "sounds"],
      lib: ["kit.luau"],
      art: ["hero.png", "tiles.png"],
      sounds: ["jump.wav"],
    };
    const texts: Record<string, string> = {
      "game.toml":
        'scene = "demo.toml"\nscripts = ["demo.luau"]\nlibraries = ["lib/kit.luau"]\n\n[tuning]\nspeed = 48\n',
      "demo.toml": "# the first level\n[ground]\nSolid = {}\n\n[player]\nPlayer = { grounded = true }\n",
      "common.toml": "[floor]\n",
      "demo.luau": script,
      "lib/kit.luau": "-- what the scripts share\nreturn {}\n",
    };
    const readDir = h.fs_read_dir!;
    const readText = h.fs_read_text!;
    h.fs_read_dir = (args) => {
      const path = args.path as string;
      const under = path === root ? "" : path.slice(root.length + 1);
      const names = folders[under];
      if (!names) return readDir(args);
      return names.map((name) => ({
        name,
        path: `${path}/${name}`,
        kind: folders[under ? `${under}/${name}` : name] ? "dir" : "file",
        size: 1,
        mtimeMs: null,
        ignored: false,
        excluded: false,
        hidden: false,
      }));
    };
    h.fs_read_text = (args) => texts[(args.path as string).slice(root.length + 1)] ?? readText(args);
    Object.assign(window, { __codeTexts: texts, __codeFolders: folders });
  }, script);
  // What the engine says of the game beside what the shared stub answers: its tuning numbers
  // (`game.info`) and what its script keeps (`script.state`), as engine r183 words them.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const code = {
      tuning: [{ default: 48, max: null, min: null, name: "speed", step: null, value: 52 }],
      state: { score: 0 } as Record<string, unknown>,
    };
    (window as unknown as { __code: typeof code }).__code = code;
    const read = h.engine_read!;
    h.engine_read = (args) => {
      const step = window.__studio.step;
      if (args.method === "game.info") {
        return JSON.stringify({ project: "game.toml", step, scripts: ["demo.luau"], tuning: code.tuning });
      }
      if (args.method === "script.state") {
        return JSON.stringify({ kinds: {}, states: { "demo.luau": { ...code.state, steps: step } }, step });
      }
      return read(args);
    };
  });
  // The editor's documents are kept in memory here: they hold the same text as the files.
  await page.evaluate(async () => {
    const backend = "/src/editor/core/backend.ts";
    type Info = { path: string; language: string; uiMode?: string };
    const docs = (await import(/* @vite-ignore */ backend)).docBackend() as {
      files: Map<string, string>;
      open(path: string): Promise<Info>;
    };
    const texts = (window as unknown as { __codeTexts: Record<string, string> }).__codeTexts;
    for (const [path, text] of Object.entries(texts)) docs.files.set(`/dev/acme-api/${path}`, text);
    Object.assign(window, { __codeDocs: docs.files });
    // A script is Luau, as languages/luau.toml tells the app's own backend.
    const open = docs.open.bind(docs);
    docs.open = async (path) => {
      const info = await open(path);
      return path.endsWith(".luau") ? { ...info, language: "luau", uiMode: "Luau" } : info;
    };
  });
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await expect(page.getByTestId("studio-code-dock")).toBeVisible();
  // Code opens on the game's script.
  await expect(page.getByRole("tab", { name: "demo.luau", exact: true })).toHaveAttribute("aria-selected", "true");
}

export async function openScript(page: Page) {
  const files = page.getByRole("listbox", { name: "The game's files" });
  await files.locator('[data-file="demo.luau"]').click();
  await expect(page.getByRole("tab", { name: "demo.luau", exact: true })).toHaveAttribute("aria-selected", "true");
}

export async function shots(page: Page, name: string) {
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

/** What a kit token is as a colour, where `at` stands. */
export const tone = (at: Locator, name: string) =>
  at.evaluate((el, name) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${name})`;
    el.append(probe);
    const is = getComputedStyle(probe).color;
    probe.remove();
    return is;
  }, name);
export const look = (at: Locator, what: "color" | "backgroundColor" | "fontWeight" | "fontSize" | "lineHeight") =>
  at.evaluate((el, what) => getComputedStyle(el)[what], what);
export const box = async (of: Locator) => (await of.boundingBox())!;

/** The row of a file in Code's list; its kind is opened first when it is shut. */
export async function fileRow(page: Page, path: string, kind?: string) {
  const files = page.getByRole("listbox", { name: "The game's files" });
  const row = files.locator(`[data-file="${path}"]`);
  if (kind && (await row.count()) === 0) await files.locator(`[data-kind="${kind}"]`).click();
  await expect(row).toBeVisible();
  return row;
}

/** Opens a file's menu and presses one of its rows. */
export async function fromMenu(page: Page, row: Locator, item: string) {
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
