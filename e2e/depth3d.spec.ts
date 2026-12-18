/**
 * A 3D game's picture as the depth frame draws it: the tool strip without the painter's four
 * (tiles lie on a 2D picture) and with the axes tool; the corner that says whose eye the
 * picture is drawn from and how wide it sees, from the game camera's own field of view; the
 * world's three axes in the bottom right corner, from the camera's matrix. Orbit is in the
 * strip with an engine that draws from an eye of the editor's own (r188 on): a drag goes round
 * the picked thing, the wheel comes nearer, Pan moves the eye across, and the picture, its
 * picks and what is drawn over it are that eye's, the game untouched. An engine from before it
 * refuses the eye and has no Orbit. The engine's side answers as r191 answered the editor's
 * own door (`carFixture.ts`): step 20 as the game's camera sees it, and as the one eye the
 * drag here comes to sees it.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { CAR, idOf, onPicture, openCarGame, PICTURE } from "./carFixture";

test.setTimeout(60_000);
// The frame's window, at which the pictures are shot.
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

const tools = (page: Page) => page.getByRole("toolbar", { name: "Tools", exact: true });
const tool = (page: Page, name: string) => tools(page).getByRole("button", { name, exact: true });
const game = (page: Page) => page.getByRole("img", { name: "The game", exact: true });
const corner = (page: Page) => page.getByTestId("studio-picture-tag");
const triad = (page: Page) => page.getByTestId("studio-triad");
const AXES_TOOL = "Handles along the world's axes; press for the thing's own";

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

const pictureBox = async (page: Page) => (await game(page).boundingBox())!;

/** The pane, edge to edge: what an eye's picture fills (the stage keeps no band round it). */
const roomOf = (page: Page) =>
  page.locator("[data-stage]").evaluate((stage) => ({ width: stage.clientWidth, height: stage.clientHeight }));

/** The game's camera again, from the corner's view menu. */
async function throughTheGamesCamera(page: Page) {
  await corner(page).click();
  await page
    .getByRole("menu", { name: "The view" })
    .getByRole("menuitemradio", { name: /^The game's camera/ })
    .click();
}

test("a 3D game's strip is the frame's: no painter's tools, the axes tool, and no Orbit on an engine that has no eye", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car", eye: false });
  await expect(game(page)).toBeVisible();
  const names = await tools(page)
    .getByRole("button")
    .evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")));
  expect(names).toEqual([
    "Select",
    "Move",
    "Turn",
    "Size",
    AXES_TOOL,
    "Measure",
    "Why is this pixel like this?",
    "Pan",
  ]);
  // The engine was asked once whether it draws from an eye, and refused the parameter as r185 does.
  const asked = (await ipcCalls(page, "engine_read")).filter(
    (c) => c.method === "frame.at" && String(c.params).includes('"eye"'),
  );
  expect(asked).toHaveLength(1);
  // O takes no tool that is not there.
  await game(page).locator("xpath=..").focus();
  await page.keyboard.press("o");
  await expect(tool(page, "Move")).toHaveAttribute("aria-pressed", "true");
  // The strip, the main frame's float: 26 px buttons 2 apart in 3 px of padding and a 1 px line,
  // one divider (1 px and 3 each side) after the axes tool.
  const bar = (await tools(page).boundingBox())!;
  const first = (await tool(page, "Select").boundingBox())!;
  expect([bar.height, first.width, first.height]).toEqual([34, 26, 26]);
  expect(Math.round(bar.width)).toBe(8 * 26 + 8 * 2 + 7 + 8);
  await shoot(page, "strip");
});

test("the corner names the eye the picture is drawn from: at rest the editor's 40°, and the game camera's own field of view", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car", rest: true });
  // At rest the eye is the editor's own, 40° wide from the game camera's place (depth frame 1).
  await expect(corner(page)).toHaveText("Perspective · 40°");
  await throughTheGamesCamera(page);
  // The recording's camera: a thing named eye, whose Camera has fov 60.
  const fov = CAR.step20.values.eye!.find((c) => c.component === "Camera")!.fields.find((f) => f.name === "fov")!;
  expect(fov.value).toEqual({ kind: "number", value: 60 });
  await expect(corner(page)).toHaveText("The game's camera · 60°");
  const [box, pane] = [(await corner(page).boundingBox())!, (await page.locator("[data-stage]").boundingBox())!];
  // In the pane's top left corner, 16 px high, as the frame's.
  expect(Math.round(box.height)).toBe(16);
  expect([Math.round(box.x - pane.x), Math.round(box.y - pane.y)]).toEqual([0, 0]);
  const look = await corner(page).evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.fontSize, s.fontWeight, s.fontFamily.includes("mono") || s.fontFamily.includes("Mono")];
  });
  expect(look).toEqual(["10.5px", "400", true]);
});

test("the world's three axes stand in the picture's bottom right corner, as its camera sees them", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  await expect(triad(page)).toBeVisible();
  // In the pane's corner, 8 px in, as the frame's.
  const [box, pic] = [(await triad(page).boundingBox())!, (await page.locator("[data-stage]").boundingBox())!];
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([60, 60]);
  expect(Math.round(pic.x + pic.width - (box.x + box.width))).toBe(8);
  expect(Math.round(pic.y + pic.height - (box.y + box.height))).toBe(8);
  // Each arm is where the camera's own matrix puts that way of the world: a point a little along
  // it from the picture's middle goes the same way on the picture as the arm does in its corner.
  const arms = await triad(page)
    .locator("g[data-axis]")
    .evaluateAll((all) =>
      all.map((g) => {
        const [, x, y] = /L([-\d.]+) ([-\d.]+)/.exec(g.querySelector("path")!.getAttribute("d")!)!;
        return { axis: g.getAttribute("data-axis")!, x: Number(x) - 30, y: Number(y) - 30 };
      }),
    );
  expect(arms.map((a) => a.axis).sort()).toEqual(["x", "y", "z"]);
  const at = (p: [number, number, number]) => onPicture({ x: p[0], y: p[1], z: p[2] }, 20, CAR);
  const middle = at([0, 0.5, 0]);
  for (const arm of arms) {
    if (Math.hypot(arm.x, arm.y) < 6) continue;
    const unit = { x: [0.2, 0.5, 0], y: [0, 0.7, 0], z: [0, 0.5, 0.2] }[arm.axis] as [number, number, number];
    const to = at(unit);
    const [dx, dy] = [to[0]! - middle[0]!, to[1]! - middle[1]!];
    const cos = (dx * arm.x + dy * arm.y) / (Math.hypot(dx, dy) * Math.hypot(arm.x, arm.y));
    expect(cos, arm.axis).toBeGreaterThan(0.95);
    // No arm is longer than the frame's 18 px.
    expect(Math.hypot(arm.x, arm.y)).toBeLessThanOrEqual(18.05);
  }
  await shoot(page, "triad");
});

const field = (thing: string, part: string, name: string) =>
  (
    CAR.step20.values[thing]!.find((c) => c.component === part)!.fields.find((f) => f.name === name)!.value as {
      value: number;
    }
  ).value;
const placeOf = (thing: string) => [
  field(thing, "Transform", "x"),
  field(thing, "Transform", "y"),
  field(thing, "Transform", "z"),
];
const far = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
type Asked = {
  at: number[];
  turn: number[];
  fov: number | null;
  ortho?: number | null;
  width?: number | null;
  height?: number | null;
};
const eyesAsked = async (page: Page) =>
  (await ipcCalls(page, "engine_eye")).map((c) => c.eye as Asked | null).filter((e): e is Asked => e !== null);
const writes = async (page: Page) =>
  (await ipcCalls(page, "engine_set")).length + (await ipcCalls(page, "engine_keep_value")).length;

test("Orbit goes round the picked thing from an eye of the editor's own: the picture, its outlines, its handles and its picks are that eye's, the game untouched", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  await expect(tool(page, "Orbit")).toBeEnabled();
  const names = await tools(page)
    .getByRole("button")
    .evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")));
  expect(names.slice(-2)).toEqual(["Orbit", "Pan"]);
  expect(Math.round((await tools(page).boundingBox())!.width)).toBe(9 * 26 + 9 * 2 + 7 + 8);
  const outline = page.locator(`path[data-picked="${idOf("car")}"]`).first();
  const arms = () =>
    triad(page)
      .locator("g[data-axis] path")
      .evaluateAll((all) => all.map((p) => p.getAttribute("d")));
  const [outlineBefore, armsBefore] = [await outline.getAttribute("d"), await arms()];
  const before = await writes(page);

  await game(page).locator("xpath=..").focus();
  await page.keyboard.press("o");
  await expect(tool(page, "Orbit")).toHaveAttribute("aria-pressed", "true");
  // One drag of 50 pixels to the right: 20 degrees round the car to the left.
  const pic = await pictureBox(page);
  const from = { x: pic.x + pic.width / 2, y: pic.y + pic.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 50, from.y, { steps: 1 });
  await page.mouse.up();
  await expect(corner(page)).toHaveText("Perspective · 60°");
  // The eye asked is the one the recording was made from: as far from the car as the game's
  // camera, no higher, looking at the car.
  const asked = (await eyesAsked(page)).at(-1)!;
  const want = CAR.eye20!.asked;
  expect(far(asked.at, want.at)).toBeLessThan(1e-6);
  expect(far(asked.at, placeOf("car"))).toBeCloseTo(far(placeOf("eye"), placeOf("car")), 6);
  expect(asked.at[1]).toBeCloseTo(placeOf("eye")[1]!, 6);
  expect(asked.fov).toBe(60);
  // Drawn at the pane's room, exactly: the picture fills the pane, where the game camera's
  // picture is the game's shape with bars beside it.
  const room = await roomOf(page);
  expect({ width: asked.width, height: asked.height }).toEqual(room);
  expect({ width: CAR.eye20!.frame.width, height: CAR.eye20!.frame.height }).toEqual(room);
  await expect.poll(async () => Math.round((await pictureBox(page)).width)).toBe(room.width);
  const filled = await pictureBox(page);
  expect(Math.abs(filled.width - room.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(filled.height - room.height)).toBeLessThanOrEqual(1);
  expect(pic.width / pic.height).toBeCloseTo(PICTURE.width / PICTURE.height, 2);
  // What is drawn over the picture is drawn by that eye's matrix: the car's outline and the
  // corner's axes are elsewhere.
  await expect.poll(() => outline.getAttribute("d")).not.toBe(outlineBefore);
  expect(await arms()).not.toEqual(armsBefore);
  await shoot(page, "orbit");

  // A press picks in the picture on screen: what the engine answered from that eye.
  const slide = CAR.eye20!.picks.find((p) => p.drawn?.[0]?.name === "slide")!;
  expect(CAR.step20.picks.find((p) => p.x === slide.x && p.y === slide.y)).toBeUndefined();
  await tool(page, "Select").click();
  await page.mouse.click(
    filled.x + (slide.x / room.width) * filled.width,
    filled.y + (slide.y / room.height) * filled.height,
  );
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/features/studio/store.ts";
        return (await import(/* @vite-ignore */ path)).useStudio.getState().selection as string | null;
      }),
    )
    .toBe(idOf("slide"));

  // Nothing of the game was written: neither a value set nor one kept.
  expect(await writes(page)).toBe(before);
  // The game's camera chosen in the corner's menu: the game's camera again, and what is drawn over the picture with it.
  await throughTheGamesCamera(page);
  await expect(corner(page)).toHaveText("The game's camera · 60°");
  expect((await ipcCalls(page, "engine_eye")).at(-1)!.eye).toBeNull();
  await expect.poll(() => arms()).toEqual(armsBefore);
  // The game's own picture is the game's shape again.
  const back = await pictureBox(page);
  expect(back.width / back.height).toBeCloseTo(PICTURE.width / PICTURE.height, 2);
});

test("with nothing picked Orbit goes round what is in the picture's middle, where the engine says the ray through it meets a thing", async ({
  workbench: page,
}) => {
  await openCarGame(page);
  await expect(tool(page, "Orbit")).toBeEnabled();
  await tool(page, "Orbit").click();
  const pic = await pictureBox(page);
  const from = { x: pic.x + pic.width / 2, y: pic.y + pic.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 50, from.y, { steps: 1 });
  await page.mouse.up();
  await expect.poll(async () => (await eyesAsked(page)).length).toBeGreaterThan(0);
  // The middle pixel's first hit, as the engine answered it: the car's collider.
  const middle = CAR.step20.picks.find((p) => p.x === PICTURE.width / 2 && p.y === PICTURE.height / 2)!.at.hits[0]!;
  expect(middle.kind).toBe("Collider");
  const asked = (await eyesAsked(page)).at(-1)!;
  // As far from that point as the game's camera, no higher, and looking at it.
  expect(far(asked.at, middle.point)).toBeCloseTo(far(placeOf("eye"), middle.point), 6);
  expect(asked.at[1]).toBeCloseTo(placeOf("eye")[1]!, 6);
  const [x, y, z, w] = asked.turn as [number, number, number, number];
  const ahead = [-(2 * (x * z + y * w)), -(2 * (y * z - x * w)), -(1 - 2 * (x * x + y * y))];
  const to = middle.point.map((n, i) => (n - asked.at[i]!) / far(middle.point, asked.at));
  expect(far(ahead, to)).toBeLessThan(1e-6);
});

test("Top, Front and Side look flat at the picked thing and say how many pixels a metre is; 5 looks with perspective from there, and 0 or the corner's menu through the game's camera", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  await expect(tool(page, "Orbit")).toBeEnabled();
  const [top, deep, front, side] = CAR.more20!;
  const outline = page.locator(`path[data-picked="${idOf("car")}"]`).first();
  const before = await writes(page);
  const room = await roomOf(page);
  const near = (a: number[], b: number[]) => far(a, b) < 1e-6;
  const lastAsked = async () => (await eyesAsked(page)).at(-1)!;
  await game(page).locator("xpath=..").focus();

  // 7: flat from above, as tall at the car as the game's camera showed there, at the pane's room.
  await page.keyboard.press("7");
  const metre = Math.round(room.height / top!.asked.ortho!);
  await expect(corner(page)).toHaveText(`Top · ${metre} px a metre`);
  await expect(corner(page)).toHaveAttribute("data-view", "top");
  const flat = await lastAsked();
  expect(near(flat.at, top!.asked.at) && near(flat.turn, top!.asked.turn)).toBe(true);
  expect(flat.fov).toBeNull();
  expect(flat.ortho).toBeCloseTo(top!.asked.ortho!, 9);
  expect(flat.ortho).toBeCloseTo(2 * far(placeOf("eye"), placeOf("car")) * Math.tan(Math.PI / 6), 9);
  expect({ width: flat.width, height: flat.height }).toEqual(room);
  // The car's outline is drawn by that flat eye's matrix: a box seen from above, in the middle.
  await expect.poll(async () => Math.round((await pictureBox(page)).width)).toBe(room.width);
  const pic = await pictureBox(page);
  const box = (await outline.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - (pic.x + pic.width / 2))).toBeLessThan(20);
  expect(Math.abs(box.y + box.height / 2 - (pic.y + pic.height / 2))).toBeLessThan(20);
  await shoot(page, "top");

  // 1 and 3: the front and the right side, as large.
  await page.keyboard.press("1");
  await expect(corner(page)).toHaveText(`Front · ${metre} px a metre`);
  expect(near((await lastAsked()).at, front!.asked.at)).toBe(true);
  await page.keyboard.press("3");
  await expect(corner(page)).toHaveText(`Side · ${metre} px a metre`);
  expect(near((await lastAsked()).turn, side!.asked.turn)).toBe(true);

  // The wheel shows more of the world, flat: fewer pixels a metre, and the eye stays where it is.
  await page.keyboard.press("7");
  await expect(corner(page)).toHaveText(`Top · ${metre} px a metre`);
  await tool(page, "Orbit").click();
  await page.mouse.move(pic.x + pic.width / 2, pic.y + pic.height / 2);
  await page.mouse.wheel(0, 200);
  await expect.poll(async () => (await lastAsked()).ortho ?? 0).toBeGreaterThan(top!.asked.ortho!);
  expect(near((await lastAsked()).at, top!.asked.at)).toBe(true);
  // Not recorded, that picture is refused: the game's camera again, which says so.
  await expect(corner(page)).toHaveText("The game's camera · 60°");

  // 5 from above: with perspective, straight down at the car from as far as shows it as large.
  await game(page).locator("xpath=..").focus();
  await page.keyboard.press("7");
  await expect(corner(page)).toHaveAttribute("data-view", "top");
  await page.keyboard.press("5");
  await expect(corner(page)).toHaveText("Perspective · 60°");
  const looked = await lastAsked();
  expect(near(looked.at, deep!.asked.at) && near(looked.turn, deep!.asked.turn)).toBe(true);
  expect([looked.fov, looked.ortho]).toEqual([60, null]);

  // 0: the game's camera, and the game's shape.
  await page.keyboard.press("0");
  await expect(corner(page)).toHaveText("The game's camera · 60°");
  expect((await ipcCalls(page, "engine_eye")).at(-1)!.eye).toBeNull();
  const back = await pictureBox(page);
  expect(back.width / back.height).toBeCloseTo(PICTURE.width / PICTURE.height, 2);
  // And the corner's menu in a flat view does the same.
  await page.keyboard.press("3");
  await expect(corner(page)).toHaveAttribute("data-view", "side");
  await throughTheGamesCamera(page);
  await expect(corner(page)).toHaveText("The game's camera · 60°");
  // Nothing of the game was written by any of it.
  expect(await writes(page)).toBe(before);
});

test("with Orbit the wheel takes the eye nearer the picked thing, and with Pan a drag moves it across what it sees", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  await expect(tool(page, "Orbit")).toBeEnabled();
  const [car, eye] = [placeOf("car"), placeOf("eye")];
  const turn = ["qx", "qy", "qz", "qw"].map((n) => field("eye", "Transform", n));
  const pic = await pictureBox(page);
  const middle = { x: pic.x + pic.width / 2, y: pic.y + pic.height / 2 };
  const before = await writes(page);

  await tool(page, "Orbit").click();
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await eyesAsked(page)).length).toBe(1);
  const near = (await eyesAsked(page))[0]!;
  // 200 of the wheel toward: e to the -0.5 times as far, along the line to the car, turned as it was.
  expect(far(near.at, car)).toBeCloseTo(far(eye, car) * Math.exp(-0.5), 6);
  expect(far(near.turn, turn)).toBeLessThan(1e-9);
  // The recording has a picture from one eye only, and says so of another: the picture stays
  // the game camera's.
  await expect(corner(page)).toHaveText("The game's camera · 60°");

  await tool(page, "Pan").click();
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 40, middle.y, { steps: 1 });
  await page.mouse.up();
  await expect.poll(async () => (await eyesAsked(page)).length).toBe(2);
  const across = (await eyesAsked(page))[1]!;
  // 40 pixels of the picture at the car's depth, to the eye's own left: what was under the hand stays under it.
  const each = (2 * far(eye, car) * Math.tan((60 * Math.PI) / 360)) / pic.height;
  expect(far(across.at, eye)).toBeCloseTo(40 * each, 6);
  expect(far(across.turn, turn)).toBeLessThan(1e-9);
  expect(await writes(page)).toBe(before);
});

test("the axes tool turns the arrows to the picked thing's own axes, and back", async ({ workbench: page }) => {
  await openCarGame(page, { pick: "car" });
  const axes = page.getByTestId("studio-axes");
  await expect(axes).toBeVisible();
  const tips = () =>
    axes.locator("g[data-axis][data-to]").evaluateAll((all) => all.map((g) => g.getAttribute("data-to")));
  const world = await tips();
  await tool(page, AXES_TOOL).click();
  const pressed = tool(page, "Handles along the thing's own axes; press for the world's");
  await expect(pressed).toHaveAttribute("aria-pressed", "true");
  // The car of the recording is turned about y: its own x and z are not the world's, its y is.
  const own = await tips();
  expect(own).not.toEqual(world);
  await game(page).locator("xpath=..").focus();
  await page.keyboard.press("l");
  await expect(tool(page, AXES_TOOL)).toHaveAttribute("aria-pressed", "false");
  expect(await tips()).toEqual(world);
});

/** The longest of a thing's arrows is the frame's 78 pixels on the picture: how long that is in the world at `p`. */
function arrowLength(p: P3, scale: number): number {
  const step = 1e-3;
  const [ox, oy] = onPicture(p, 20, CAR);
  const per = (["x", "y", "z"] as const).map((axis) => {
    const [x, y] = onPicture({ ...p, [axis]: p[axis] + step }, 20, CAR);
    return (Math.hypot(x - ox, y - oy) * scale) / step;
  });
  return 78 / Math.max(...per);
}
type P3 = { x: number; y: number; z: number };

test("Move has the frame's handles: three arrows, a square on each plane and a ring at the middle; a pull at a square moves across that plane, the ground ruled under it and the name saying how far", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  const axes = page.getByTestId("studio-axes");
  await expect(axes).toBeVisible();
  await expect(axes.locator("g[data-axis]")).toHaveCount(3);
  await expect(axes.locator("g[data-handle=view] circle").last()).toHaveAttribute("r", "5");
  const planes = await axes
    .locator("g[data-plane]")
    .evaluateAll((all) => all.map((g) => [g.getAttribute("data-plane"), g.getAttribute("data-ink")]));
  // Each square in the ink of the axis across its plane; one seen edge on is not drawn.
  for (const [plane, ink] of planes) expect({ xy: "z", xz: "y", yz: "x" }[plane!]).toBe(ink);
  expect(planes.map((p) => p[0])).toContain("xy");
  // At rest the picked thing is named under its outline, as the frame's.
  const name = page.getByTestId("studio-picked-name");
  await expect(name).toHaveText("xgate");
  await expect(page.getByTestId("studio-axes-ground")).toHaveCount(0);
  await shoot(page, "move-rest");

  const pic = await pictureBox(page);
  const scale = pic.width / 960;
  const field = (n: string) =>
    (
      CAR.step20.values.xgate!.find((c) => c.component === "Transform")!.fields.find((f) => f.name === n)!.value as {
        value: number;
      }
    ).value;
  const place: P3 = { x: field("x"), y: field("y"), z: field("z") };
  const length = arrowLength(place, scale);
  const inWindow = (p: P3): [number, number] => {
    const [x, y] = onPicture(p, 20, CAR);
    return [pic.x + x * scale, pic.y + y * scale];
  };
  // A point of the square between x and y (0.22 to 0.46 of an arrow along each) that no other
  // handle lies over on the picture.
  let grab: P3 | null = null;
  for (const [u, v] of [
    [0.34, 0.34],
    [0.42, 0.42],
    [0.42, 0.26],
    [0.26, 0.42],
    [0.26, 0.26],
  ] as const) {
    const at: P3 = { x: place.x + u * length, y: place.y + v * length, z: place.z };
    const [x, y] = inWindow(at);
    const under = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x!, y!)?.closest("g")?.getAttribute("data-plane") ?? null,
      [x, y],
    );
    if (under === "xy") {
      grab = at;
      break;
    }
  }
  expect(grab, "a point of the square in the clear").not.toBeNull();
  if (!grab) return;
  const to: P3 = { x: grab.x + 0.5, y: grab.y + 0.25, z: place.z };
  await page.mouse.move(...inWindow(grab));
  await page.mouse.down();
  await page.mouse.move(...inWindow(to), { steps: 6 });
  await expect(axes.locator("g[data-plane=xy]")).toHaveAttribute("data-pulling", "true");
  // The others step back, the ground is ruled under it, and its name says how far it has gone.
  await expect(axes.locator("g[data-axis=x]")).toHaveAttribute("data-faded", "");
  await expect(page.getByTestId("studio-axes-ground")).toBeVisible();
  await expect(page.getByTestId("studio-axes-gone")).toHaveText(/^\+0\.5\d, \+0\.2\d, 0 m$/);
  await shoot(page, "move-pulling");
  await page.mouse.up();
  await expect(page.getByTestId("studio-axes-ground")).toHaveCount(0);
  await expect(name).toHaveText("xgate");
  const sets = (await ipcCalls(page, "engine_set")).filter((c) => c.component === "Transform");
  // Across that plane: x and y written, z never.
  expect(new Set(sets.map((c) => String(c.field)))).toEqual(new Set(["x", "y"]));
  const last = (f: string) => (sets.filter((c) => c.field === f).at(-1)!.value as { value: number }).value;
  expect(last("x")).toBeCloseTo(place.x + 0.5, 1);
  expect(last("y")).toBeCloseTo(place.y + 0.25, 1);
});

test("the dock counts the passes a 3D game's frame is drawn in, as the engine compiled them", async ({
  workbench: page,
}) => {
  await openCarGame(page);
  // r185 draws a 3D game with no [render] of its own in two: the meshes, then the layers.
  await expect(page.getByTestId("studio-stats")).toHaveText(/ · 2 passes · \d+ things$/);
});

test("with a picked thing's handles out no other thing is named over them: the only name is the picked thing's", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  // What the engine answers at the picture's middle it answers everywhere here: the car, the ground behind it.
  await page.evaluate(
    (drawn) => {
      window.__ipc.handlers.engine_pick = () => structuredClone(drawn);
    },
    CAR.step20.picks.find((p) => p.x === 480 && p.y === 270)!.drawn,
  );
  const frame = (await page.locator("[data-working]").first().boundingBox())!;
  const [x, y] = [frame.x + frame.width * 0.2, frame.y + frame.height * 0.8];
  const ground = page.locator(`[data-name-of="${idOf("ground")}"]`);
  // With Select a press on the car picks it, and what the next press there would take is named: the ground.
  await tool(page, "Select").click();
  await page.mouse.click(x, y);
  await page.mouse.move(x + 1, y);
  await expect(ground).toHaveCount(1);
  // With Size the car's handles are out: the same pointer there names nothing but the car.
  await tool(page, "Size").click();
  await page.mouse.move(x + 1, y);
  await page.mouse.move(x, y);
  await expect(page.getByTestId("studio-picked-name")).toHaveText("car");
  await page.waitForTimeout(300);
  await expect(ground).toHaveCount(0);
});
