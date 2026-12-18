/**
 * Painting a room, built to the published frame (the window's "Paint tiles" state and Make's
 * "Painting a room") and seen at its size, 1442 by 862: the painter's four tools in the strip
 * over the picture, the layers and the sheet's tiles in the left column, the map and its
 * stroke in the inspector, and every stroke live in the game and one step in the scene file.
 * With STUDIO_SHOTS set, pictures of it, dark and light.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function theme(page: Page, theme: "dark" | "light") {
  await page.evaluate(async (theme) => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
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

/** Opens the stubbed game on its scene with a floor of tiles; `cell(col, row)` is the middle of a cell of it. */
async function openFloor(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  await page.getByTestId("studio-scene").click();
  await page.getByRole("menu").getByRole("menuitemcheckbox", { name: "bridge" }).click();
  await expect(page.getByTestId("studio-things")).toHaveText("2");
  const box = (await picture.boundingBox())!;
  const scale = box.width / 960;
  // Sixty across, four high, 16 units each, from the frame's corner; rows counted from the top.
  const cell = (col: number, row: number) => ({
    x: box.x + (col * 16 + 8) * scale,
    y: box.y + (540 - ((3 - row) * 16 + 8)) * scale,
  });
  const rows = () =>
    page.evaluate(() =>
      (window as unknown as { __studioKept: string[] }).__studioKept
        .filter((k) => k.startsWith("floor Tilemap.rows="))
        .map((k) => k.split("=").slice(1).join("=").split("\n")),
    );
  return { cell, rows };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, button?: "right") {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button });
  await page.mouse.move(to.x, to.y, { steps: 3 });
  await page.mouse.up({ button });
}

test("the painter's four tools start painting the picked map; the column, the picture and the inspector are the painter's", async ({
  workbench: page,
}) => {
  const { cell, rows } = await openFloor(page);
  const tools = page.getByRole("toolbar", { name: "Tools" });
  const tool = (name: string) => tools.getByRole("button", { name, exact: true });
  // A scene with a map has the four, whatever is picked: here the bridge, which has none.
  await expect(tool("Paint tiles")).toHaveAttribute("title", "Paint tiles  B");
  await expect(tool("Rectangle")).toHaveAttribute("title", "Rectangle  U");
  const box = (await page.getByRole("img", { name: "The game", exact: true }).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e1.0");
  for (const name of ["Paint tiles", "Erase", "Fill", "Rectangle"]) await expect(tool(name)).toBeEnabled();
  await page.mouse.move(box.x + 20, box.y + 20);
  await shots(page, "tools-rest");

  // The rectangle, pressed, paints the scene's map (the bridge has none) with itself.
  await tool("Rectangle").click();
  await expect(tool("Rectangle")).toHaveAttribute("aria-pressed", "true");
  await expect(tool("Move")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("studio-paint")).toHaveAttribute("data-tool", "rect");

  // The left column: Layers, the floor marked as the one painted; under it the sheet's tiles.
  const things = page.getByRole("region", { name: "Things" });
  await expect(things.getByRole("tab", { name: "Layers" })).toHaveAttribute("aria-selected", "true");
  await expect(things.locator('[data-thing="e2.0"]')).toContainText("painting");
  // Find stays under the head, above the layers.
  await expect(
    things.getByRole("listbox", { name: "Layers" }).getByRole("searchbox", { name: "Find a thing" }),
  ).toBeVisible();
  const tiles = page.getByRole("region", { name: "Tiles" });
  await expect(tiles).toContainText("art/tiles.png");
  await expect(tiles.getByTestId("studio-tiles-picked")).toContainText("Tile 1");
  await expect(page.getByTestId("studio-tiles-says")).toHaveText("# · solid · 60 in bridge");
  const sizes = tiles.getByRole("group", { name: "Brush size in tiles" });
  await expect(sizes.getByRole("button")).toHaveText(["1", "2", "3", "5"]);
  await expect(sizes.getByRole("button", { name: "1" })).toHaveAttribute("aria-pressed", "true");
  const palette = tiles.getByRole("listbox", { name: "The tiles of art/tiles.png" });
  await expect(palette.getByRole("option", { name: "Tile #" })).toHaveAttribute("aria-selected", "true");
  // The palette is the sheet's tiles, 24 of them; the game's own marks are picked with Alt.
  await expect(palette.getByRole("option")).toHaveCount(24);
  await expect(tiles).toContainText("picks a tile from the picture");
  // Where Make's frame 2 has it (M2): its note last, nothing under it. The frame's line is at 588 over
  // its window's own 1 px foot line at 861; every row of the pane sits as far from the window's foot.
  const pane = (await tiles.boundingBox())!;
  expect([Math.round(pane.y), Math.round(pane.y + pane.height)]).toEqual([589, 862]);
  // The strip under the game is gone: the painter is in the column, the picture and the inspector.
  await expect(page.getByRole("button", { name: "Done" })).toHaveCount(0);

  // The inspector is the map's: its sheet, legend and size, its collider, the stroke to come.
  const card = page.getByTestId("studio-paint-card");
  await expect(card).toContainText("floor");
  await expect(card).toContainText("bridge.toml:7");
  // Its head has the "⋯" of every thing's head (make frame 2): the map's menu, as a thing's.
  const more = card.locator("header").getByRole("button", { name: "More" });
  expect(Math.round((await more.boundingBox())!.x + (await more.boundingBox())!.width)).toBe(1434);
  await more.click();
  await expect(page.getByRole("menuitem", { name: "Show in Code" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card.getByRole("region", { name: "Tilemap" })).toContainText("Legend#=");
  await expect(card.getByRole("region", { name: "Tilemap" })).toContainText("W60H4tiles");
  await expect(card.getByRole("region", { name: "Collider" })).toContainText("Solid#");
  await expect(card.getByRole("region", { name: "Collider" })).toContainText("One-way=");
  const stroke = card.getByRole("region", { name: "This stroke" });
  await expect(stroke).toContainText("press and drag in the picture");
  await expect(stroke).toContainText("ToolRectangle");
  await expect(card.getByRole("region", { name: "Last stroke" })).toContainText("none yet");

  // At the picture's foot: the map painted and its keys; the cell under the pointer.
  await expect(page.getByTestId("studio-paint-tag")).toHaveText("Painting floorAltpicks a tileEscleaves");
  await page.mouse.move(cell(20, 0).x, cell(20, 0).y);
  await expect(page.getByTestId("studio-paint-at")).toHaveText(/^col 20 row 0 · x 32\d y 5\d$/);

  // A rectangle is dragged: its size rides beside it and the inspector says what it will write.
  await page.mouse.down();
  await page.mouse.move(cell(22, 1).x, cell(22, 1).y, { steps: 3 });
  await expect(page.getByTestId("studio-paint-size")).toHaveText("3 × 2 tiles · 48 × 32");
  await expect(stroke).toContainText("written when you let go");
  await expect(stroke).toContainText("from20, 0to22, 1");
  await expect(stroke).toContainText("lines 15 to 16 of bridge.toml");
  expect(await rows()).toHaveLength(0);
  await shots(page, "paint-rect");
  await page.mouse.up();
  await expect
    .poll(async () =>
      (await rows())
        .at(-1)
        ?.slice(0, 2)
        .map((r) => r.slice(20, 23)),
    )
    .toEqual(["###", "###"]);
  expect(await rows()).toHaveLength(1);
  await expect(page.getByTestId("studio-paint-last")).toHaveText("your last stroke · 6 tiles");
  // The dock line says what the stroke wrote: the file and line of its top row, that row, one step.
  const wrote = page.getByTestId("studio-paint-wrote");
  await expect(wrote.getByRole("button", { name: "bridge.toml:15" })).toBeVisible();
  await expect(wrote).toContainText(`bridge.toml:15........###${".".repeat(13)}2 lines`);
  await expect(wrote.locator("b")).toHaveText(["#", "#", "#"]);
  await expect(wrote).toContainText("2 lines written · one undo step");
  await expect(card.getByRole("region", { name: "Last stroke" })).toContainText("rectangle · 6 tiles · bridge.toml:15");
  // Loop is on, as the frame draws it (make frame 2).
  await expect(page.getByTestId("studio-loop")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-loop")).toBeEnabled();
  await shots(page, "paint-rest");
});

test("a brush of 2 paints squares along a stroke, one step a stroke; Alt picks, the right button erases, Esc leaves", async ({
  workbench: page,
}) => {
  const { cell, rows } = await openFloor(page);
  await page.mouse.click(cell(18, 3).x, cell(18, 3).y);
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e2.0");
  // B over the picture paints the picked map.
  await page.keyboard.press("KeyB");
  const tools = page.getByRole("toolbar", { name: "Tools" });
  await expect(tools.getByRole("button", { name: "Paint tiles", exact: true })).toHaveAttribute("aria-pressed", "true");
  const tiles = page.getByRole("region", { name: "Tiles" });
  const sizes = tiles.getByRole("group", { name: "Brush size in tiles" });
  await sizes.getByRole("button", { name: "2" }).click();
  await expect(sizes.getByRole("button", { name: "2" })).toHaveAttribute("aria-pressed", "true");
  // ] and [ step the size.
  await page.mouse.move(cell(5, 0).x, cell(5, 0).y);
  await page.keyboard.press("BracketRight");
  await expect(sizes.getByRole("button", { name: "3" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("BracketLeft");
  await expect(sizes.getByRole("button", { name: "2" })).toHaveAttribute("aria-pressed", "true");
  // The brush under the pointer is two cells across.
  const brush = (await page.getByTestId("studio-paint-brush").boundingBox())!;
  const one = cell(1, 0).x - cell(0, 0).x;
  expect(Math.abs(brush.width - 2 * one)).toBeLessThan(2);

  await drag(page, cell(5, 0), cell(8, 0));
  await expect
    .poll(async () => (await rows()).at(-1)?.slice(0, 2))
    .toEqual([`.....#####${".".repeat(50)}`, `....C#####${".".repeat(50)}`]);
  expect(await rows()).toHaveLength(1);
  // The game has the same rows: written there as the stroke went.
  const sets = (await ipcCalls(page, "engine_set")) as { field: string; value: { value: string } }[];
  expect(
    sets
      .filter((c) => c.field === "rows")
      .at(-1)!
      .value.value.split("\n")[0],
  ).toBe(`.....#####${".".repeat(50)}`);
  await expect(page.getByTestId("studio-paint-last")).toHaveText("your last stroke · 10 tiles");

  // Alt picks what is under the pointer: the game's own mark.
  await page.keyboard.down("Alt");
  await page.mouse.click(cell(4, 1).x, cell(4, 1).y);
  await page.keyboard.up("Alt");
  const palette = tiles.getByRole("listbox", { name: "The tiles of art/tiles.png" });
  await expect(tiles.getByTestId("studio-tiles-picked")).toContainText("Mark C");
  await expect(page.getByTestId("studio-tiles-says")).toHaveText("C · not a tile · 1 in bridge");
  await expect(palette.locator('[aria-selected="true"]')).toHaveCount(0);

  // A drag with the right button erases with the brush in hand, whatever the tile, and opens no menu.
  await drag(page, cell(0, 3), cell(2, 3), "right");
  await expect.poll(async () => (await rows()).at(-1)?.[3]).toBe(`....${"#".repeat(56)}`);
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(await rows()).toHaveLength(2);

  // Another map is painted from Layers; here there is one. Escape leaves: the things again, the inspector the thing's.
  await page.keyboard.press("Escape");
  await expect(tiles).toHaveCount(0);
  await expect(page.getByTestId("studio-paint-card")).toHaveCount(0);
  const things = page.getByRole("region", { name: "Things" });
  await expect(things.getByRole("tab", { name: "Things" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e2.0");
});
