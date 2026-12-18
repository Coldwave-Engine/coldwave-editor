/**
 * The Assets tab as the engine answers it, built to the main frame's atlas and model ("In
 * Assets an atlas is one tile showing its page; press it and its frames are tiles … A model
 * opens to its parts"), at 1442 by 862: the files the game loads (`assets.sources`), an
 * atlas's page and frames and a model's parts (`assets.cooked`), and the dock's browser with
 * its Atlases and Models. The stub's answers have the real engine's shape and rules
 * (`e2e/fixtures/studio/assets-cooked-r556.json`, recorded over stdio by `scripts/record_assets.py`, following `real_assets.rs`
 * from r289): an atlas cut from one sheet has the sheet for its page and a frame per cell.
 * With STUDIO_SHOTS set, pictures of it.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;
const here = dirname(fileURLToPath(import.meta.url));
const recorded = JSON.parse(readFileSync(join(here, "fixtures", "studio", "assets-cooked-r556.json"), "utf8"));

test.use({ viewport: { width: 1442, height: 862 } });

/** What the game loads, in the order the engine lists it (project, scenes, scripts, sounds, pictures). */
const LOADS = [
  "game.toml",
  "demo.toml",
  "bridge.toml",
  "demo.luau",
  "sounds/jump.wav",
  "art/hero.atlas.toml",
  "crate.glb",
  "walker.png",
  "art/hero.png",
  "art/slime.png",
  "art/tiles.png",
];
const NAMES = ["idle", "run_0", "run_1", "run_2", "run_3", "jump"];

/** The engine's answers for the game of `stubGameFolder(page, { cooked: true })`. */
async function stubCookedAnswers(page: Page, answer: boolean) {
  const file = recorded.car.sources.files[0];
  const box = recorded.car.cooked["box.glb"];
  const atlas = recorded.ballast.cooked["art/hero.atlas.toml"];
  await page.evaluate(
    ({ answer, file, box, atlas, loads, names }) => {
      const h = window.__ipc.handlers;
      const read = h.engine_read!;
      h.engine_read = (args) => {
        if (args.method !== "assets.sources" && args.method !== "assets.cooked") return read(args);
        // An engine that does not answer: the read door refuses, as it did before r185's reads were let through.
        if (!answer) throw { kind: "invalid", message: `${args.method} is not a command that only reads the game` };
        if (args.method === "assets.sources")
          return JSON.stringify({ files: loads.map((path) => ({ ...file, path })), unlicensed: [] });
        const { path } = JSON.parse(args.params as string) as { path: string };
        if (path === "crate.glb") return JSON.stringify({ ...box, path });
        if (path === "art/hero.atlas.toml")
          return JSON.stringify({
            ...atlas,
            path,
            picture: { ...atlas.picture, width: 72, height: 17 },
            frames: names.map((name, i) => ({ name, x: i * 12, y: 0, w: 12, h: 17 })),
          });
        throw { kind: "invalid", message: `E0413: assets.cooked: the game loads no file "${path}".` };
      };
    },
    { answer, file, box, atlas, loads: LOADS, names: NAMES },
  );
}

async function open(page: Page, answer = true) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page, { cooked: true });
  await stubCookedAnswers(page, answer);
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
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

/** Each one's box on the page as [x, y, w, h], as the frame's were measured (the window at 0, 0). */
const rects = (all: Locator) =>
  all.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map(Math.round);
    }),
  );

test("the Assets tab lists what the game loads, and opens an atlas to its frames and a model to its parts", async ({
  workbench: page,
}) => {
  const left = await open(page);
  const tiles = left.getByRole("listbox", { name: "Assets" }).getByRole("option");
  // The engine's list: its pictures, atlas, sound and model; not its scenes, scripts or the files it does not load.
  await expect(tiles).toHaveCount(7);
  await expect(left.locator("[data-kind=atlas]")).toHaveAttribute("data-asset", "art/hero.atlas.toml");
  await expect(left.locator("[data-kind=model]")).toHaveAttribute("data-asset", "crate.glb");
  await expect(left.locator("[data-asset='sounds/coin.wav']")).toHaveCount(0);
  await expect(left.locator("[class*=count]").first()).toHaveText("7");
  // The atlas's tile shows its page: the sheet, drawn.
  await expect
    .poll(() =>
      left.locator("[data-kind=atlas] canvas").evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        return d.some((v, i) => i % 4 === 3 && v > 0);
      }),
    )
    .toBe(true);
  // Four a row where the frame's are (measured in the main frame at 1442 × 862), the find field with its mark.
  expect((await rects(tiles)).slice(0, 5)).toEqual([
    [13, 101, 52, 68],
    [72, 101, 52, 68],
    [131, 101, 52, 68],
    [190, 101, 52, 68],
    [13, 177, 52, 68],
  ]);
  await expect(
    left
      .locator("label")
      .filter({ has: page.getByRole("searchbox", { name: "Find an asset" }) })
      .locator("svg"),
  ).toHaveCount(1);
  // A picture at its own pixels, never larger: slime.png (62 × 8) on a square of 34 at 52.
  const slime = left.locator("[data-asset='art/slime.png'] canvas");
  await expect(slime).toHaveAttribute("width", "34");
  await shots(page, "assets-tab");

  // Pressed, the atlas opens to its frames: three of 70 a row, each 52 with its name and x y w h.
  await left.locator("[data-kind=atlas]").click();
  const opened = left.locator("[data-opened='art/hero.atlas.toml']");
  await expect(opened).toBeVisible();
  await expect(opened).toContainText("hero.atlas.toml");
  await expect(opened).toContainText("72 × 17");
  await expect(opened.locator("[data-frame]")).toHaveCount(6);
  await expect(opened.locator("[data-frame=idle]")).toContainText("idle0 0 12 17");
  await expect(opened.locator("[data-frame=run_0]")).toContainText("run_012 0 12 17");
  expect(await opened.evaluate((el) => getComputedStyle(el).gridTemplateColumns)).toBe("70px 70px 70px");
  expect(await opened.evaluate((el) => getComputedStyle(el).columnGap)).toBe("9px");
  // The head and the frames where the frame's are.
  expect(await rects(opened.locator("> div").first())).toEqual([[7, 101, 234, 24]]);
  expect((await rects(opened.locator("[data-frame] canvas"))).slice(0, 4)).toEqual([
    [22, 135, 52, 52],
    [101, 135, 52, 52],
    [180, 135, 52, 52],
    [22, 226, 52, 52],
  ]);
  // The frame's own pixels, cut from the page.
  await expect
    .poll(() =>
      opened.locator("[data-frame=idle] canvas").evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        return d.some((v, i) => i % 4 === 3 && v > 0);
      }),
    )
    .toBe(true);
  // Find keeps the frames whose name has its words.
  await left.getByRole("searchbox", { name: "Find an asset" }).fill("run");
  await expect(opened.locator("[data-frame]")).toHaveCount(4);
  await left.getByRole("searchbox", { name: "Find an asset" }).fill("");
  await shots(page, "assets-atlas");
  await opened.getByRole("button", { name: "All assets" }).click();
  await expect(tiles).toHaveCount(7);

  // A model opens to its parts: the part and its material, vertices, triangles, left out (0 too).
  await left.locator("[data-kind=model]").click();
  const model = left.locator("[data-opened='crate.glb']");
  await expect(model).toContainText("1 mesh · 1 part");
  const table = model.getByRole("table", { name: "The parts of crate.glb" });
  await expect(table.getByRole("columnheader")).toHaveText(["Part", "Vertices", "Triangles", "Left out"]);
  await expect(table.getByRole("cell")).toHaveText([
    "mesh 0 · 0material 0",
    "24",
    "12",
    "0",
    "opaque · rough 0.8 · metal 0Base colour#ffffffOpacity1Metal0Rough0.8Glow0, 0, 0BlendopaqueDouble-sidedNoPicturesNone",
  ]);
  expect(await rects(model.locator("> div").first())).toEqual([[7, 101, 235, 24]]);
  // The recorded paint adds one folded line (a row of 26, 4 clear above and below, the table's gap of 6)
  // under the original 48px counts table: 88, exactly, so a block that opens by itself or collapses fails.
  expect(await rects(table)).toEqual([[13, 135, 229, 88]]);
  expect(await rects(table.getByRole("columnheader"))).toEqual([
    [13, 135, 61, 14],
    [80, 135, 50, 14],
    [136, 135, 52, 14],
    [194, 135, 48, 14],
  ]);
  // The counts are the frame's mono on its own line (frame.css .vx-apt i: font 400 11px var(--mn)), so
  // they stand on the part's name's line, not a row over it.
  expect((await rects(table.getByRole("cell"))).slice(0, 4)).toEqual([
    [13, 155, 61, 28],
    [80, 155, 50, 14],
    [136, 155, 52, 14],
    [194, 155, 48, 14],
  ]);
  expect(await rects(table.getByRole("cell").last())).toEqual([[13, 189, 229, 34]]);
  await shots(page, "assets-model");
  await model.getByRole("button", { name: "All assets" }).click();
  // An atlas or a model opens in the pane alone: the game stays in the middle with its dock (F-atlas, F-model).
  await expect(page.locator("[data-viewer]")).toHaveCount(0);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toBeVisible();

  // The dock's browser: Atlases and Models as kinds, each tile with what the cook made of it.
  const foot = page.locator("footer").filter({ has: page.getByRole("toolbar", { name: "Game" }) });
  await foot.getByRole("button", { name: "Assets", exact: true }).click();
  const dock = page.getByTestId("studio-assets");
  const places = dock.getByRole("tree", { name: "Folders and kinds" });
  await expect(places.getByRole("treeitem").filter({ hasText: /^Atlases1$/ })).toBeVisible();
  await expect(places.getByRole("treeitem").filter({ hasText: /^Models1$/ })).toBeVisible();
  await expect(dock.locator("[data-asset='art/hero.atlas.toml']")).toContainText("6 frames · 72 × 17");
  await expect(dock.locator("[data-asset='crate.glb']")).toContainText("1 mesh · 1 part");
  await shots(page, "assets-dock");
});

test("while the engine does not list them, the Assets tab shows the folder's files of those kinds, models too", async ({
  workbench: page,
}) => {
  const left = await open(page, false);
  // car-3d's "Assets 0": a model is an asset of the folder too.
  await expect(left.locator("[data-asset='crate.glb']")).toHaveAttribute("data-kind", "model");
  await expect(left.locator("[data-asset='sounds/coin.wav']")).toBeVisible();
  // An atlas the engine does not answer for opens to the engine's silence, said.
  await left.locator("[data-kind=atlas]").click();
  await expect(left.getByRole("alert")).toHaveText("The engine does not say what this file holds.");
});

test("a game without atlases or models lists neither kind in the dock's browser", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await detectStudioProject(page);
  const foot = page.locator("footer").filter({ has: page.getByRole("toolbar", { name: "Game" }) });
  await foot.getByRole("button", { name: "Assets", exact: true }).click();
  const places = page.getByTestId("studio-assets").getByRole("tree", { name: "Folders and kinds" });
  await expect(places.getByRole("treeitem").filter({ hasText: /^Sheets\d+$/ })).toBeVisible();
  await expect(places.getByRole("treeitem").filter({ hasText: /^(Atlases|Models)\d+$/ })).toHaveCount(0);
});

test("the dock's folder column folds the game's folders under its chevron, every row's mark where the frame's is", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await detectStudioProject(page);
  const foot = page.locator("footer").filter({ has: page.getByRole("toolbar", { name: "Game" }) });
  await foot.getByRole("button", { name: "Assets", exact: true }).click();
  const places = page.getByTestId("studio-assets").getByRole("tree", { name: "Folders and kinds" });
  const [edge] = await rects(places);
  const rows = places.getByRole("treeitem");
  // Make's frame 3: 8 in, a chevron of 12 and 6, then the mark; a folder 14 further in.
  const marks = async () =>
    (await rects(rows.locator("[data-icon]:not([data-icon=cd]):not([data-icon=cr])"))).map((r) => r[0]! - edge![0]!);
  expect((await marks()).slice(0, 4)).toEqual([26, 40, 40, 26]);
  const root = rows.first();
  await expect(root).toHaveAttribute("aria-expanded", "true");
  await expect(rows.filter({ hasText: /^art\d+$/ })).toHaveCount(1);
  await root.locator("[data-icon=cd]").click();
  await expect(root).toHaveAttribute("aria-expanded", "false");
  await expect(rows.filter({ hasText: /^art\d+$/ })).toHaveCount(0);
  // Folding is not choosing: the place is still every file.
  await expect(root).toHaveAttribute("aria-selected", "true");
  await shots(page, "assets-dock-folded");
  await root.locator("[data-icon=cr]").click();
  await expect(rows.filter({ hasText: /^art\d+$/ })).toHaveCount(1);
});
