/**
 * A 3D game's picture fills its pane in every view, and its corner is the view menu, as the
 * depth frame draws them (depth frames 1 and 9). From an eye of the editor's own the engine
 * draws at the pane's size, edge to edge; through the game's camera the game's own picture
 * stands 24 px in from the pane's edges and the world round it is the same camera's, its
 * field of view widened, dimmed, with a line round the game's own. The corner names the view
 * with a ⌄, and pressed lists Perspective, Top, Front, Side and the game's camera with what
 * each is and its key, the one shown checked, and that F frames the selection. The engine's
 * side answers as r191 answered the editor's own door (`carFixture.ts`).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { CAR, openCarGame, PICTURE } from "./carFixture";

test.setTimeout(60_000);
// The frame's window, at which the pictures are shot.
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

const game = (page: Page) => page.getByRole("img", { name: "The game", exact: true });
const corner = (page: Page) => page.getByTestId("studio-picture-tag");
const menu = (page: Page) => page.getByRole("menu", { name: "The view" });
const stage = (page: Page) => page.locator("[data-stage]");

async function theme(page: Page, theme: "dark" | "light") {
  await page.evaluate(async (theme) => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const look of ["dark", "light"] as const) {
    await theme(page, look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
  await theme(page, "dark");
}

type Asked = {
  at: number[];
  turn: number[];
  fov: number | null;
  ortho?: number | null;
  width?: number | null;
  height?: number | null;
};
const lastEye = async (page: Page) =>
  (await ipcCalls(page, "engine_eye")).map((c) => c.eye as Asked | null).at(-1) ?? null;
const box = async (of: ReturnType<typeof game>) => (await of.boundingBox())!;

test("the corner is the frame's view menu: the view with a ⌄, and pressed the five views with what each is and its key", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  await expect(corner(page)).toHaveText("The game's camera · 60°");
  // A button that opens a menu, 16 high in the pane's corner, its ⌄ 10 wide 3 after the words.
  await expect(corner(page)).toHaveAttribute("aria-haspopup", "menu");
  const [chip, pane] = [(await corner(page).boundingBox())!, (await stage(page).boundingBox())!];
  expect([chip.x - pane.x, chip.y - pane.y, chip.height]).toEqual([0, 0, 16]);
  const mark = (await corner(page).locator("svg").boundingBox())!;
  expect([mark.width, mark.height]).toEqual([10, 10]);
  expect(Math.round(chip.x + chip.width - (mark.x + mark.width))).toBe(4);
  await corner(page).click();
  await expect(corner(page)).toHaveAttribute("aria-expanded", "true");
  const rows = menu(page).getByRole("menuitemradio");
  await expect(rows).toHaveText([
    "PerspectiveOrbit, pan and dolly freely5",
    "TopFlat, from above7",
    "FrontFlat, from the front1",
    "SideFlat, from the right3",
    "The game's cameraWhat the player sees, with the interface0",
  ]);
  await expect(rows.nth(4)).toHaveAttribute("aria-checked", "true");
  await expect(menu(page)).toContainText("Frame the selectionF");
  // Where the frame hangs it, 6 under the corner and 6 in from its left edge: at 255, 59 in the
  // window (the pane's corner is a fraction off a whole pixel here); rows of 39.
  // Measured once it has come in: while its opening animation runs (on the popup round it) it
  // stands a fraction off where it is hung.
  await menu(page).evaluate((el) =>
    Promise.all((el.parentElement ?? el).getAnimations({ subtree: true }).map((a) => a.finished)),
  );
  const hung = (await menu(page).boundingBox())!;
  expect([Math.round(hung.x), Math.round(hung.y)]).toEqual([255, 59]);
  expect(Math.abs(hung.x - pane.x - 6)).toBeLessThan(1);
  expect(Math.abs(hung.y - (chip.y + chip.height) - 6)).toBeLessThan(1);
  expect(Math.round((await rows.nth(0).boundingBox())!.height)).toBe(39);
  await shoot(page, "view-menu");
  // A choice looks from there and closes the menu: Top, flat, and the corner says so.
  await rows.nth(1).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(corner(page)).toHaveAttribute("data-view", "top");
  await expect(corner(page)).toHaveText(/^Top · \d+ px a metre$/);
  expect((await lastEye(page))?.ortho).toBeGreaterThan(0);
  // And back to the game's camera from the menu.
  await corner(page).click();
  await expect(menu(page).getByRole("menuitemradio", { name: /^Top/ })).toHaveAttribute("aria-checked", "true");
  await menu(page)
    .getByRole("menuitemradio", { name: /^The game's camera/ })
    .click();
  await expect(corner(page)).toHaveText("The game's camera · 60°");
  expect(await lastEye(page)).toBeNull();
});

test("an eye's picture fills the pane edge to edge in every view: the engine draws it at the pane's size", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  const pane = await stage(page).boundingBox();
  const size = await stage(page).evaluate((el) => ({ width: el.clientWidth, height: el.clientHeight }));
  // The frame's pane at 1442 × 862.
  expect(size).toEqual({ width: 852, height: 628 });
  await game(page).locator("xpath=..").focus();
  for (const [key, view] of [
    ["7", "top"],
    ["5", "perspective"],
    ["1", "front"],
    ["3", "side"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(corner(page)).toHaveAttribute("data-view", view);
    const asked = (await lastEye(page))!;
    expect({ width: asked.width, height: asked.height }).toEqual(size);
    await expect.poll(async () => Math.round((await box(game(page))).width)).toBe(size.width);
    const pic = await box(game(page));
    expect([pic.x - pane!.x, pic.y - pane!.y, pic.width, pic.height].map(Math.round)).toEqual([0, 0, 852, 628]);
    if (view === "top") {
      await expect(corner(page)).toHaveText(`Top · ${Math.round(628 / asked.ortho!)} px a metre`);
      await shoot(page, "view-top");
    }
    if (view === "perspective") await shoot(page, "view-perspective");
  }
});

test("through the game's camera the game's picture stands where the frame stands it, and the world round it is the same camera's, dimmed", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  const pane = (await stage(page).boundingBox())!;
  // The game's own picture, at its own shape, 24 in from the pane's sides: 804 × 452.25 at 24, 87.9.
  const pic = await box(game(page));
  expect(pic.width / pic.height).toBeCloseTo(PICTURE.width / PICTURE.height, 2);
  expect(Math.round(pic.x - pane.x)).toBe(24);
  expect(Math.round(pic.width)).toBe(804);
  expect(Math.round(pic.y - pane.y + pic.height / 2)).toBe(314);
  // Round it, the whole pane: one picture asked from the game's camera itself, its field of view
  // widened so that the game's picture is its middle, at the pane's size; nothing kept.
  const surround = page.getByTestId("studio-game-surround");
  await expect(surround).toBeVisible();
  const around = (await surround.boundingBox())!;
  expect([around.x, around.y, around.width, around.height]).toEqual([pane.x, pane.y, pane.width, pane.height]);
  const captures = (await ipcCalls(page, "engine_capture")).map((c) => c.eye as Asked | null).filter((e) => e !== null);
  const wide = captures.at(-1)!;
  const camera = CAR.step20.values.eye!.find((c) => c.component === "Camera")!.fields.find((f) => f.name === "fov")!;
  const fov = (camera.value as { value: number }).value;
  const want = (Math.atan(Math.tan((fov * Math.PI) / 360) * (628 / pic.height)) * 360) / Math.PI;
  expect(wide.fov).toBeCloseTo(want, 6);
  expect({ width: wide.width, height: wide.height, ortho: wide.ortho }).toEqual({
    width: 852,
    height: 628,
    ortho: null,
  });
  expect(await lastEye(page)).toBeNull();
  // The line round the game's picture, at its edge.
  const edge = (await page.getByTestId("studio-game-edge").boundingBox())!;
  expect(Math.abs(edge.x + 0.5 - (pic.x - 0.5))).toBeLessThanOrEqual(1);
  expect(Math.abs(edge.width - (pic.width + 1))).toBeLessThanOrEqual(1);
  await shoot(page, "view-game");
});
