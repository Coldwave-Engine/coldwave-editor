/**
 * An atlas opened in Assets puts its frames on the thing that draws it (the main frame's atlas:
 * "press a frame and the thing that draws the atlas shows it"), and that thing's Sprite says the
 * atlas's frames and picks its Frame from them. The stub answers `assets.cooked` as r185 does
 * for an atlas (`e2e/fixtures/studio/assets-cooked-r556.json`), and `world.query` as it lists the
 * things with a Sprite.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

const SHOTS = process.env.STUDIO_SHOTS;
const here = dirname(fileURLToPath(import.meta.url));
const recorded = JSON.parse(readFileSync(join(here, "fixtures", "studio", "assets-cooked-r556.json"), "utf8"));

test.use({ viewport: { width: 1442, height: 862 } });

const ATLAS = "art/hero.atlas.toml";
const NAMES = ["idle", "run_0", "run_1", "run_2", "run_3", "jump"];

async function open(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page, { cooked: true });
  const file = recorded.car.sources.files[0];
  const atlas = recorded.ballast.cooked[ATLAS];
  await page.evaluate(
    ({ file, atlas, path, names }) => {
      // The walker draws the atlas, at its first frame: its Sprite as the engine holds it.
      const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
      const sprite = { image: path, frame: "idle", w: 0, h: 0, src_x: 0, src_y: 0, src_w: 0, src_h: 0 };
      game.addParts("e8.0", { Transform: { x: 40, y: 60 }, Sprite: sprite }, []);
      const h = window.__ipc.handlers;
      const read = h.engine_read!;
      h.engine_read = (args) => {
        const asked = JSON.parse((args.params as string) || "{}") as Record<string, unknown>;
        if (args.method === "assets.sources")
          return JSON.stringify({ files: ["game.toml", path].map((p) => ({ ...file, path: p })), unlicensed: [] });
        if (args.method === "assets.cooked" && asked.path === path)
          return JSON.stringify({
            ...atlas,
            path,
            picture: { ...atlas.picture, width: 72, height: 17 },
            frames: names.map((name, i) => ({ name, x: i * 12, y: 0, w: 12, h: 17 })),
          });
        // The things with a Sprite, each with the picture it names.
        if (args.method === "world.query" && Array.isArray(asked.with) && asked.with.includes("Sprite")) {
          const held = (
            h.engine_entity!({ entity: "e8.0" }) as {
              component: string;
              fields: { name: string; value: { value: unknown } }[];
            }[]
          )
            .find((c) => c.component === "Sprite")!
            .fields.find((f) => f.name === "image")!.value.value;
          return JSON.stringify({
            step: 0,
            total: 1,
            entities: [{ id: "e8.0", name: "walker", components: { Sprite: { image: held } } }],
          });
        }
        return read(args);
      };
    },
    { file, atlas, path: ATLAS, names: NAMES },
  );
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  const left = page.getByRole("region", { name: "Things" });
  await left.getByRole("tab", { name: "Assets", exact: true }).click();
  return left;
}

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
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

test("a press on an atlas's frame puts it on the thing that draws the atlas, and its Sprite picks among the frames", async ({
  workbench: page,
}) => {
  const left = await open(page);
  await left.locator("[data-kind=atlas]").click();
  const opened = left.locator(`[data-opened='${ATLAS}']`);
  await expect(opened.locator("[data-frame]")).toHaveCount(6);
  // The game stays in the middle with its dock, as the main frame's F-atlas: no viewer over it.
  await expect(page.locator("[data-viewer]")).toHaveCount(0);
  // Nothing is picked: a press picks the thing that draws the atlas and sets its frame, one step.
  await opened.locator("[data-frame=run_1]").click();
  const inspector = page.locator('[data-toolwindow="studio.inspector"]');
  await expect(inspector.locator("header")).toContainText("walker");
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((calls) => calls.at(-1)))
    .toEqual({ entity: "e8.0", component: "Sprite", field: "frame", value: { kind: "text", value: "run_1" } });
  await expect(page.getByText("walker draws run_1 of hero.atlas.toml")).toBeVisible();
  // The frame it shows is the pressed tile.
  await expect(opened.locator("[data-frame=run_1]")).toHaveAttribute("aria-pressed", "true");
  await expect(opened.locator("[data-frame=idle]")).toHaveAttribute("aria-pressed", "false");
  // Its Sprite: the atlas with its frames and page, and the Frame picked among the atlas's frames.
  const sprite = inspector.getByRole("region", { name: "Sprite", exact: true });
  if ((await sprite.getByRole("button", { name: "Sprite", exact: true }).getAttribute("aria-expanded")) === "false")
    await sprite.getByRole("button", { name: "Sprite", exact: true }).click();
  await expect(sprite.getByTestId("studio-image-holds")).toHaveText("6 frames · 72 × 17");
  const frame = sprite.getByRole("button", { name: "Sprite frame", exact: true });
  await expect(frame).toHaveText("run_1");
  await shots(page, "F18-atlas-frame");
  await frame.click();
  await expect(page.getByRole("menuitemcheckbox")).toHaveText(NAMES);
  await page.getByRole("menuitemcheckbox", { name: "jump" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((calls) => calls.at(-1)))
    .toEqual({ entity: "e8.0", component: "Sprite", field: "frame", value: { kind: "text", value: "jump" } });
  await expect(opened.locator("[data-frame=jump]")).toHaveAttribute("aria-pressed", "true");

  // The viewer is one press away: the head's button, its key, and a double press on the tile.
  const viewer = page.locator("[data-viewer]");
  await opened.getByRole("button", { name: "Open in the viewer" }).click();
  await expect(viewer).toHaveAttribute("data-viewer", ATLAS);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await opened.getByRole("button", { name: "All assets" }).click();
  await left.locator("[data-kind=atlas]").dblclick();
  await expect(viewer).toHaveAttribute("data-viewer", ATLAS);
});
