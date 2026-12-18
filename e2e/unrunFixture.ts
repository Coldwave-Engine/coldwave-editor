/** A game opened with "Only read its files", over the stubbed desktop: boss-rush, from elsewhere. */
import type { Page } from "@playwright/test";
import { stubDesktop } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

/** boss-rush, a game from elsewhere, as its files write it: three scenes, six scripts, a frame of 320 by 180. */
const FILES: Record<string, string> = {
  "game.toml":
    'scene = "arena.toml"\nscenes = ["boss.toml", "end.toml"]\nscripts = ["main.luau", "boss.luau"]\nlibraries = ["waves.luau", "hud.luau", "sound.luau", "arena.luau"]\n\n[window]\nsize = [320, 180]\n',
  "common.toml": '[camera]\nCamera = { zoom = 1 }\n\n[score]\nText = { text = "0" }\n',
  "arena.toml": [
    'include = ["common.toml"]',
    "",
    "[ground]",
    "Transform = { x = 0, y = 0 }",
    "",
    "[ground.Tilemap]",
    'image = "art/tiles.png"',
    'rows = """',
    "[##]",
    '"""',
    "",
    "[player]",
    "Transform = { x = 150, y = 52 }",
    'Sprite = { image = "art/player.png" }',
    "",
    "[boss]",
    'Sprite = { image = "art/boss.png" }',
    ...[1, 2, 3, 4, 5].flatMap((n) => ["", `[bat_${n}]`, 'Sprite = { image = "art/bat.png" }']),
    ...[1, 2, 3].flatMap((n) => ["", `[lamp_${n}]`, "Rect = { w = 4, h = 4 }"]),
    "",
  ].join("\n"),
};
const SCRIPTS = ["main.luau", "boss.luau", "waves.luau", "hud.luau", "sound.luau", "arena.luau"];

/**
 * The stubbed game opened with only its files read: the window's project is not trusted, and
 * the host refuses what would run it, in its own words.
 */
export async function openToRead(page: Page, game: { name?: string; files?: Record<string, string> } = {}) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    async ({ files, scripts, name }) => {
      const projectPath = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ projectPath);
      const project = { ...useProject.getState().project, name, trusted: false };
      const root: string = project.root;
      const h = window.__ipc.handlers;
      const trust = { trusted: false };
      const refused = () => {
        throw {
          kind: "unavailable",
          message: "Project is in Restricted Mode. Trust the project to enable execution.",
          detail: null,
        };
      };
      // What runs the game's scripts is refused until the folder may run.
      for (const name of ["engine_start", "engine_test", "engine_costs", "engine_reference", "engine_window_size"]) {
        const runs = h[name];
        if (runs) h[name] = (args) => (trust.trusted ? runs(args) : refused());
      }
      const readText = h.fs_read_text;
      h.fs_read_text = (args) => {
        const name = String(args.path).startsWith(`${root}/`) ? String(args.path).slice(root.length + 1) : "";
        return name in files ? files[name] : readText?.(args);
      };
      const readDir = h.fs_read_dir;
      h.fs_read_dir = (args) =>
        args.path === root
          ? [...scripts, ...Object.keys(files)].map((name) => ({
              name,
              kind: "file",
              path: `${root}/${name}`,
              size: 0,
              mtimeMs: null,
              ignored: false,
            }))
          : readDir?.(args);
      h.engine_project_files = () => ({ files: [{ file: "game.toml", space: "2d", scenes: 3 }], open: "game.toml" });
      h.project_trust_set = ({ trusted }) => {
        trust.trusted = Boolean(trusted);
        return null;
      };
      h.project_current = () => ({ ...project, trusted: trust.trusted });
      useProject.setState({ project });
    },
    { files: { ...FILES, ...game.files }, scripts: SCRIPTS, name: game.name ?? "boss-rush" },
  );
  await detectStudioProject(page);
}
