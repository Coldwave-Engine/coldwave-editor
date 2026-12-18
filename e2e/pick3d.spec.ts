/**
 * A press on a 3D game's picture picks what the engine says its ray meets, the nearest first,
 * as a press on a 2D picture picks what is drawn there: pressed again at the same spot it goes
 * to the one behind, with Shift the thing joins the picked ones, and on the sky nothing stays
 * picked. Under the pointer the thing a press would take is outlined by its collider, and no
 * box is ever wider than the picture, though the ground's passes the camera. The Why? card
 * says where in the world the press landed, the Things list counts what is in the picture as
 * its solids, and what means a 2D camera only says so. The engine's side answers as r185
 * answered the editor's own door for the car game (`carFixture.ts`), at the pixels the
 * recording asked; an engine before it says nothing of a 3D picture, and nothing is picked.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { CAR, idOf, openCarGame, pickedAt, PICTURE } from "./carFixture";

test.setTimeout(60_000);
// The frame's window, at which the pictures are shot.
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

const game = (page: Page) => page.getByRole("img", { name: "The game", exact: true });
const stage = (page: Page) => page.locator("[data-stage]");
const eye = (page: Page) => page.getByRole("toolbar", { name: "What the picture shows" });
const tools = (page: Page) => page.getByRole("toolbar", { name: "Tools", exact: true });
const picked = (page: Page, name: string) => page.locator(`path[data-picked="${idOf(name)}"]`);
const pointed = (page: Page, name: string) => page.locator(`path[data-hover="${idOf(name)}"]`);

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

/** Where a pixel of the game's picture (from its top-left corner) is in the window. */
async function onScreen(page: Page, x: number, y: number): Promise<[number, number]> {
  const box = (await game(page).boundingBox())!;
  return [box.x + (x / PICTURE.width) * box.width, box.y + (y / PICTURE.height) * box.height];
}

async function press(page: Page, x: number, y: number, shift = false) {
  const [sx, sy] = await onScreen(page, x, y);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(sx, sy);
  if (shift) await page.keyboard.up("Shift");
}

/** What the editor has picked: the one whose values are shown, then the others. */
const selection = (page: Page) =>
  page.evaluate(async () => {
    const path = "/src/features/studio/store.ts";
    const { useStudio } = await import(/* @vite-ignore */ path);
    const { selection, also } = useStudio.getState();
    return [selection, ...also] as (string | null)[];
  });

/** The pixels the recording asked: the picture's middle (the car, the ground behind), the sky, a ball, a zone. */
const MIDDLE = [480, 270] as const;
const SKY = [480, 10] as const;
const BALL = [661, 270] as const;

test("a press on a 3D picture picks the nearest thing, the one behind when pressed again, and the sky lets go", async ({
  workbench: page,
}) => {
  await openCarGame(page);
  await expect(game(page)).toBeVisible();
  // What the engine answered there: the car's collider first, the ground behind it.
  expect(pickedAt(...MIDDLE).drawn!.map((hit) => hit.entity)).toEqual([idOf("car"), idOf("ground")]);
  expect(pickedAt(...SKY).drawn).toEqual([]);

  await press(page, ...MIDDLE);
  await expect.poll(() => selection(page)).toEqual([idOf("car")]);
  // Its mark is its own collider's outline: no box of the 2D kind, and nothing to pull at.
  await expect(picked(page, "car")).toHaveCount(1);
  await expect(stage(page).locator("span[data-entity]")).toHaveCount(0);
  await expect(stage(page).locator("[data-tool]")).toHaveCount(0);
  await shoot(page, "pick-3d-car");

  // Pressed again at the same spot: the one behind. And once more: round to the first.
  await press(page, ...MIDDLE);
  await expect.poll(() => selection(page)).toEqual([idOf("ground")]);
  await expect(picked(page, "ground")).toHaveCount(1);
  // The ground's box passes the camera (many times the picture's width): no box of it is drawn.
  const told = CAR.step20.boxes!.find((b) => b.entity === idOf("ground"))!;
  expect(told.w!).toBeGreaterThan(PICTURE.width * 100);
  await expect(stage(page).locator("span[data-entity], span[data-hover], span[data-also]")).toHaveCount(0);
  await press(page, ...MIDDLE);
  await expect.poll(() => selection(page)).toEqual([idOf("car")]);

  // With Shift a thing joins the picked ones, and leaves them; on the sky Shift changes nothing.
  await press(page, ...BALL, true);
  await expect.poll(() => selection(page)).toEqual([idOf("car"), idOf("xball")]);
  await expect(picked(page, "xball")).toHaveCount(1);
  await expect(stage(page).locator("span[data-also]")).toHaveCount(0);
  await press(page, ...SKY, true);
  await expect.poll(() => selection(page)).toEqual([idOf("car"), idOf("xball")]);
  await press(page, ...BALL, true);
  await expect.poll(() => selection(page)).toEqual([idOf("car")]);

  // A press on the sky, where the engine says nothing is: nothing stays picked.
  await press(page, ...SKY);
  await expect.poll(() => selection(page)).toEqual([null]);
  await expect(page.locator("path[data-picked]")).toHaveCount(0);
});

test("under the pointer a 3D thing is outlined by its collider, a wheel by its box, and no box is wider than the picture", async ({
  workbench: page,
}) => {
  await openCarGame(page);
  await expect(game(page)).toBeVisible();
  const over = async (x: number, y: number) => page.mouse.move(...(await onScreen(page, x, y)));

  await over(...BALL);
  await expect(pointed(page, "xball")).toHaveCount(1);
  await expect(pointed(page, "xball")).toHaveAttribute("data-shape", "sphere");
  await expect(stage(page).locator("span[data-hover]")).toHaveCount(0);
  await shoot(page, "pick-3d-hover");

  // Over the ground alone: its own outline, and no rectangle of the box that passes the camera.
  await over(480, 520);
  await expect(pointed(page, "ground")).toHaveCount(1);
  await expect(stage(page).locator("span[data-hover]")).toHaveCount(0);
  // No rectangle wider than half the picture is drawn for it, whatever draws it; the one line
  // round the whole picture is the focus ring of the game's own keys, there only once pressed,
  // and the line round the game's picture in the world drawn about it.
  const wide = await stage(page).evaluate(
    (el, half) => {
      const boxes = [...el.querySelectorAll("span, rect")].filter((box) => {
        const style = getComputedStyle(box);
        const drawn = style.borderTopWidth !== "0px" || style.outlineStyle !== "none" || box.tagName === "rect";
        return drawn && box.getBoundingClientRect().width > half && !box.closest("[data-testid=studio-game-surround]");
      });
      return boxes.map((box) => box.outerHTML.slice(0, 80));
    },
    (await game(page).boundingBox())!.width / 2,
  );
  expect(wide).toEqual([]);
  // Its name stands by the pointer, not at the far corner of a box that is not drawn.
  const tag = (await stage(page)
    .locator(`[data-name-of="${idOf("ground")}"]`)
    .boundingBox())!;
  const [px, py] = await onScreen(page, 480, 520);
  expect(Math.abs(tag.x - px)).toBeLessThan(4);
  expect(py - (tag.y + tag.height)).toBeGreaterThanOrEqual(0);
  expect(py - (tag.y + tag.height)).toBeLessThan(12);

  // A wheel has no collider of its own: the engine says it is there by its mesh, behind the
  // car's collider. With the car picked the next press there would take it, and its box, as the
  // camera projects it, is what outlines it: inside the picture.
  const wheel = CAR.step20.picks.find((p) => p.drawn?.[1]?.kind === "Mesh")!;
  expect(wheel.drawn![0]!.entity).toBe(idOf("car"));
  // With Select: under Move the picked car's arrows are drawn through that spot once its place
  // is read, and a press on an arrow moves the car, so nothing is outlined to be picked there.
  await tools(page).getByRole("button", { name: "Select", exact: true }).click();
  await press(page, wheel.x, wheel.y);
  await expect.poll(() => selection(page)).toEqual([idOf("car")]);
  await over(wheel.x + 1, wheel.y);
  await over(wheel.x, wheel.y);
  const pin = stage(page).locator(`span[data-hover="${wheel.drawn![1]!.entity}"]`);
  await expect(pin).toHaveCount(1);
  const [box, picture] = [(await pin.boundingBox())!, (await game(page).boundingBox())!];
  const told = CAR.step20.boxes!.find((b) => b.entity === wheel.drawn![1]!.entity)!;
  const scale = picture.width / PICTURE.width;
  // The pin stands 3 pixels clear of the box on every side.
  expect(box.width).toBeCloseTo(told.w! * scale + 6, 0);
  expect(box.x).toBeGreaterThanOrEqual(picture.x - 4);
  expect(box.x + box.width).toBeLessThanOrEqual(picture.x + picture.width + 4);

  // Off the sky: nothing is outlined.
  await over(...SKY);
  await expect(page.locator("path[data-hover]")).toHaveCount(0);
  await expect(stage(page).locator("span[data-hover]")).toHaveCount(0);
});

test("Why? on a 3D picture stands a card at the pixel: the nearest body the engine meets there, its line, the pass", async ({
  workbench: page,
}) => {
  await openCarGame(page);
  await expect(game(page)).toBeVisible();
  await tools(page).getByRole("button", { name: "Why is this pixel like this?", exact: true }).click();
  await press(page, ...MIDDLE);
  await expect.poll(() => selection(page)).toEqual([idOf("car")]);
  const card = page.getByTestId("studio-pixel-card");
  // r198's ray meets the car by its collider: the card names the nearest body, not what the
  // picture shows there (depth frame 4's "This pixel is" waits on a drawn-thing hit in 3D).
  expect(pickedAt(...MIDDLE).at.hits[0]!.kind).toBe("Collider");
  await expect(card).toContainText(`Nearest body here is car${MIDDLE[0]}, ${MIDDLE[1]} · step 20`);
  const title = card.locator("div").first().locator("span").first();
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(card.locator('[data-row="thing"]')).toHaveText(/^Thingroad\.toml:\d+$/);
  await expect(card.locator('[data-row="passes"]')).toHaveText("Passesin frame, meshes drew car, before layers.");
  // No model part or material named: the engine names none for a collider's hit.
  await expect(card.locator('[data-row="mesh"], [data-row="material"]')).toHaveCount(0);
  // The frame's card: 340 wide, 18 to the right of the pixel and its top 40 over it; a head of 30;
  // the rows' words 80 in (10, a column of 62, 8).
  const [px, py] = await onScreen(page, MIDDLE[0] + 0.5, MIDDLE[1] + 0.5);
  const c = (await card.boundingBox())!;
  expect([Math.round(c.x - px), Math.round(c.y - py), Math.round(c.width)]).toEqual([18, -40, 340]);
  // The pixel itself is ringed, as the frame's: a ring of 7 at its middle (a box of 30 with the ticks).
  const ring = (await page.getByTestId("studio-pixel-ring").boundingBox())!;
  expect(Math.abs(ring.x + ring.width / 2 - px)).toBeLessThan(0.5);
  expect(Math.abs(ring.y + ring.height / 2 - py)).toBeLessThan(0.5);
  expect(Math.round(ring.width)).toBe(30);
  await expect(page.getByTestId("studio-pixel-ring").locator("circle").first()).toHaveAttribute("r", "7");
  const head = (await card.locator("div").first().boundingBox())!;
  expect(Math.round(head.height)).toBe(30);
  const value = (await card.locator('[data-row="thing"] > span').nth(1).boundingBox())!;
  expect(Math.round(value.x - c.x)).toBe(81);
  await shoot(page, "pick-3d-why");
  // Esc puts it away.
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId("studio-pixel-ring")).toHaveCount(0);
});

test("the Things list counts what is in a 3D picture as its solids, and a 2D camera's words are not said of a 3D one", async ({
  workbench: page,
}) => {
  await openCarGame(page);
  await expect(game(page)).toBeVisible();
  const things = page.getByRole("listbox", { name: "Things" });
  const inPicture = CAR.step20.boxes!.length;
  expect(inPicture).toBe(17);
  await expect(things.locator('[data-kind="Solid"]')).toHaveText(`Solids${inPicture}`);
  // What is left unseen is what the engine names nowhere in the picture: the sky and the sun.
  const rest = CAR.step20.entities.length - inPicture - 1;
  expect(rest).toBe(2);
  await expect(things.locator('[data-kind="Unseen"]')).toHaveText(`Unseen${rest}`);
  await shoot(page, "pick-3d-things");

  // The corner says whose eye the picture is drawn from and how wide it sees (`depth3d.spec.ts`);
  // no size of a camera's rectangle of the world.
  const corner = page.getByTestId("studio-picture-tag");
  await expect(corner).toHaveText("The game's camera · 60°");
  await expect(corner).toHaveAttribute("title", "The view: perspective, top, front, side or the game's camera");
  // The camera's frame is a 2D camera's: off here, with the reason.
  await eye(page).getByRole("button", { name: "What the picture shows" }).click();
  const frame = eye(page).getByRole("button", { name: "The camera's frame", exact: true });
  await expect(frame).toBeDisabled();
  await expect(frame).toHaveAttribute("aria-pressed", "false");
  await expect(frame).toHaveAttribute(
    "title",
    "The camera's frame: a 3D game's picture is always its camera's own view",
  );
});

test("an engine that says nothing of a 3D picture: a press picks nothing, and no place is said", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car", answers: false });
  await expect(game(page)).toBeVisible();
  await expect(picked(page, "car")).toHaveCount(1);
  await page.mouse.move(...(await onScreen(page, ...BALL)));
  await press(page, ...MIDDLE);
  await expect.poll(() => selection(page)).toEqual([null]);
  await expect(page.locator("path[data-hover], path[data-picked]")).toHaveCount(0);
  await expect(stage(page).locator("span[data-hover], span[data-entity]")).toHaveCount(0);
  // Picked from the list, as before, it is outlined by its collider all the same.
  await page.evaluate(async (id) => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.selectEntity", id);
  }, idOf("car"));
  await expect(picked(page, "car")).toHaveCount(1);
});
