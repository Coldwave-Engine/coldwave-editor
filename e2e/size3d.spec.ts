/**
 * Sizing a thing of a 3D game by hand in its picture: with Size, the picked thing has three
 * handles from its place along its OWN axes (as it is turned in the world), a box at each tip,
 * and a box at its place. A pull at a handle scales it along that axis of its own, a pull at
 * the middle all three together; let go, it is one step to undo; Escape puts the scale back.
 * X, Y and Z take a handle in hand and the arrow keys step the scale along it. The Inspector's
 * Scale follows. Its collider is what the physics says: as large as its thing's scale makes it
 * (r191 on), once the game has stepped; until then the physics holds it as it was, and the
 * outline says so. The engine's side answers as r191 answered the editor's own door
 * (`carFixture.ts`).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { ARM, CAR, idOf, onPicture, openCarGame, PICTURE, type CarRecorded } from "./carFixture";

test.setTimeout(60_000);
// The frame's window, at which the pictures are shot.
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const transform = (page: Page) => inspector(page).getByRole("region", { name: "Transform", exact: true });
const box = (page: Page, name: string) => transform(page).getByRole("textbox", { name, exact: true });
const tools = (page: Page) => page.getByRole("toolbar", { name: "Tools", exact: true });
const tool = (page: Page, name: string) => tools(page).getByRole("button", { name, exact: true });
const game = (page: Page) => page.getByRole("img", { name: "The game", exact: true });

async function run(page: Page, action: string, arg?: unknown) {
  await page.evaluate(
    async ({ action, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(action, arg);
    },
    { action, arg },
  );
}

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

type P3 = { x: number; y: number; z: number };

/** The recording's own place of a thing (step 20), read from its values. */
function placeOf(name: string, recorded: CarRecorded = CAR): P3 {
  const fields = recorded.step20.values[name]!.find((c) => c.component === "Transform")!.fields;
  const n = (field: string) => (fields.find((f) => f.name === field)!.value as { value: number }).value;
  return { x: n("x"), y: n("y"), z: n("z") };
}

/** Where a world point is in the window. */
async function inWindow(page: Page, p: P3, recorded: CarRecorded = CAR): Promise<[number, number]> {
  const pic = (await game(page).boundingBox())!;
  const [x, y] = onPicture(p, 20, recorded);
  return [pic.x + (x / PICTURE.width) * pic.width, pic.y + (y / PICTURE.height) * pic.height];
}

const setsOf = async (page: Page) =>
  (await ipcCalls(page, "engine_set"))
    .filter((c) => c.component === "Transform")
    .map((c) => [String(c.field), (c.value as { value: number }).value] as [string, number]);

const kept = (page: Page) => page.evaluate(() => (window as unknown as { __car: { kept: string[] } }).__car.kept);

/**
 * A value kept in the scene is a step that Undo takes back, as the host answers: the last kept
 * that is not taken back yet, by the number it was kept under.
 */
async function withUndo(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const kept = () => (window as unknown as { __car: { kept: string[] } }).__car.kept.length;
    const gone = new Set<number>();
    const last = () => {
      for (let step = kept(); step > 0; step--) if (!gone.has(step)) return step;
      return 0;
    };
    const stack = () => ({ files: ["road.toml"], undo: kept() - gone.size, redo: 0 });
    h.engine_steps = () => ({ kind: last() ? "value" : null, step: last(), ...stack() });
    h.engine_trial_undo = () => {
      const step = last();
      gone.add(step);
      return { kind: "value", step, ...stack(), live: true };
    };
  });
}

const handle = (page: Page, axis: string) => page.locator(`[data-testid="studio-sizes"] g[data-axis="${axis}"]`);
const scaleBox = (page: Page, axis: string) => box(page, `Transform s${axis}`);
const scaleOf = async (page: Page, axis: string) => parseFloat(await scaleBox(page, axis).inputValue());
const ends = async (page: Page, axis: string) => {
  const of = async (name: string) =>
    (await handle(page, axis).getAttribute(name))!.split(" ").map(Number) as [number, number];
  return { from: await of("data-from"), to: await of("data-to") };
};

type V = [number, number, number];
type Q = [number, number, number, number];
/** A vector turned by a turn, by the turn's matrix: apart from the editor's own code. */
function turned([x, y, z, w]: Q, v: V): V {
  const m = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
  return [0, 1, 2].map((r) => m[r]![0]! * v[0] + m[r]![1]! * v[1] + m[r]![2]! * v[2]) as V;
}
const UNITS: Record<"x" | "y" | "z", V> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const along = (p: P3, [x, y, z]: V, by: number): P3 => ({ x: p.x + x * by, y: p.y + y * by, z: p.z + z * by });
/** A thing's own three axes in the world, by its turn there. */
const ownAxes = (turn: Q) => ({ x: turned(turn, UNITS.x), y: turned(turn, UNITS.y), z: turned(turn, UNITS.z) });
/**
 * How long in the world the three handles along `axes` are, the frame's: each ends at 0.85 of
 * an arrow's length, and the longest arrow is 78 pixels on the picture times `scale`.
 */
function handleLength(p: P3, axes: Record<"x" | "y" | "z", V>, scale: number, recorded: CarRecorded = CAR): number {
  const step = 1e-3;
  const [ox, oy] = onPicture(p, 20, recorded);
  const per = (["x", "y", "z"] as const).map((axis) => {
    const [x, y] = onPicture(along(p, axes[axis], step), 20, recorded);
    return (Math.hypot(x - ox, y - oy) * scale) / step;
  });
  return (0.85 * 78) / Math.max(...per);
}
/** The gate is turned 30 about y: its own x and z are the world's turned so. */
const GATE: Q = [0, Math.sin(Math.PI / 12), 0, Math.cos(Math.PI / 12)];

test("with Size a 3D thing has three handles along its own axes, a box at each tip and one at its place", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  await expect(game(page)).toBeVisible();
  await expect(tool(page, "Size")).toBeEnabled();
  await expect(page.getByTestId("studio-sizes")).toHaveCount(0);
  await tool(page, "Size").click();
  await expect(tool(page, "Size")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-testid="studio-sizes"] g[data-axis]')).toHaveCount(4);
  // The arrows are Move's and the rings Turn's: with Size there are neither.
  await expect(page.getByTestId("studio-axes")).toHaveCount(0);
  await expect(page.getByTestId("studio-rings")).toHaveCount(0);

  const pic = (await game(page).boundingBox())!;
  const scale = pic.width / PICTURE.width;
  const place = placeOf("xgate");
  const axes = ownAxes(GATE);
  const length = handleLength(place, axes, scale);
  const [fx, fy] = onPicture(place).map((n) => n * scale) as [number, number];
  for (const axis of ["x", "y", "z"] as const) {
    const { from, to } = await ends(page, axis);
    const [tx, ty] = onPicture(along(place, axes[axis], length)).map((n) => n * scale) as [number, number];
    expect(Math.hypot(from[0] - fx, from[1] - fy), `${axis} from`).toBeLessThan(0.5);
    expect(Math.hypot(to[0] - tx, to[1] - ty), `${axis} to`).toBeLessThan(0.5);
    // A box at the tip, its middle the tip.
    const tip = handle(page, axis).locator("rect[data-tip]");
    const at = await tip.evaluate((r) => ["x", "y", "width", "height"].map((n) => Number(r.getAttribute(n))));
    expect(Math.hypot(at[0]! + at[2]! / 2 - to[0], at[1]! + at[3]! / 2 - to[1])).toBeLessThan(0.1);
    // 9 px a side, as the frame's; and no letter: the ink says which.
    expect([at[2], at[3]]).toEqual([9, 9]);
    await expect(handle(page, axis).locator("text")).toHaveCount(0);
    await expect(handle(page, axis).locator("title")).toHaveText(`Size along its ${axis}`);
  }
  // Its own x is not the world's: the gate is turned.
  const worldX = onPicture(along(place, UNITS.x, length)).map((n) => n * scale);
  expect(
    Math.hypot((await ends(page, "x")).to[0] - worldX[0]!, (await ends(page, "x")).to[1] - worldX[1]!),
  ).toBeGreaterThan(5);
  // The middle: a box at its place, for all three together.
  const middle = await handle(page, "all")
    .locator("rect[data-middle]")
    .evaluate((r) => ["x", "y", "width", "height"].map((n) => Number(r.getAttribute(n))));
  expect(Math.hypot(middle[0]! + middle[2]! / 2 - fx, middle[1]! + middle[3]! / 2 - fy)).toBeLessThan(0.5);
  // 10 px a side, an outline in the stage's own ink.
  expect([middle[2], middle[3]]).toEqual([10, 10]);
  await expect(handle(page, "all").locator("title")).toHaveText("Size all three together");
  // Each handle in the ink its arrow has, in both themes.
  const ink = (axis: string) =>
    handle(page, axis)
      .locator("rect[data-tip]")
      .evaluate((r) => getComputedStyle(r).fill);
  for (const look of ["light", "dark"] as const) {
    await theme(page, look);
    expect([await ink("x"), await ink("y"), await ink("z")]).toEqual([
      "rgb(242, 54, 75)",
      "rgb(127, 214, 164)",
      "rgb(143, 183, 255)",
    ]);
  }
  await page.mouse.move(...(await inWindow(page, along(place, axes.y, length / 2))));
  await expect(handle(page, "y")).toHaveAttribute("data-hover", "true");
  await shoot(page, "size-3d-handles");
  await run(page, "studio.game.playPause");
  await expect(page.getByTestId("studio-sizes")).toHaveCount(0);
});

test("a pull at a handle scales the thing along that axis of its own, the middle all three: one Undo each, Escape puts it back, and the collider is what the physics says", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  await withUndo(page);
  await expect(game(page)).toBeVisible();
  await tool(page, "Size").click();
  await expect(handle(page, "y")).toHaveCount(1);
  const pic = (await game(page).boundingBox())!;
  const scale = pic.width / PICTURE.width;
  const place = placeOf("xgate");
  const axes = ownAxes(GATE);
  const length = handleLength(place, axes, scale);
  const outline = page.locator(`[data-testid="studio-solids"] path[data-picked="${idOf("xgate")}"]`);
  await expect(outline).toHaveCount(1);
  const before = await outline.getAttribute("d");
  expect([await scaleOf(page, "x"), await scaleOf(page, "y"), await scaleOf(page, "z")]).toEqual([1, 1, 1]);

  // Pressed half way up its y handle and pulled half the handle's length further: half as large again.
  const grab = along(place, axes.y, length / 2);
  await page.mouse.move(...(await inWindow(page, grab)));
  await page.mouse.down();
  await page.mouse.move(...(await inWindow(page, along(grab, axes.y, length / 4))), { steps: 4 });
  await expect(handle(page, "y")).toHaveAttribute("data-pulling", "true");
  await expect.poll(() => scaleOf(page, "y")).toBeCloseTo(1.25, 1);
  await page.mouse.move(...(await inWindow(page, along(grab, axes.y, length / 2))), { steps: 4 });
  await expect.poll(() => scaleOf(page, "y")).toBeCloseTo(1.5, 1);
  await shoot(page, "size-3d-pulling");
  await page.mouse.up();
  await expect(handle(page, "y")).not.toHaveAttribute("data-pulling", "true");
  const sets = await setsOf(page);
  expect(sets.length).toBeGreaterThan(0);
  expect(sets.every(([field]) => field === "sy")).toBe(true);
  const reached = sets.at(-1)![1];
  expect(Math.abs(reached - 1.5)).toBeLessThan(0.02);
  expect([await scaleOf(page, "x"), await scaleOf(page, "z")]).toEqual([1, 1]);
  // The handles stay where they were: the thing has not moved, and they are as long on the picture.
  const [tx, ty] = onPicture(along(place, axes.y, length)).map((n) => n * scale);
  expect(Math.hypot((await ends(page, "y")).to[0] - tx!, (await ends(page, "y")).to[1] - ty!)).toBeLessThan(0.5);
  // Its collider is the physics' own answer: sized with its thing's scale once the game steps
  // (r191), and held as it was until then, which the outline says.
  expect(await outline.getAttribute("d")).toBe(before);
  await expect(outline).toHaveAttribute("data-stale", "");
  await expect(page.getByTestId("studio-stale")).toHaveText("where the physics holds it until the game steps");

  // Kept where the thing is written, once: one step, which one Undo takes back.
  await expect.poll(() => kept(page)).toEqual([`xgate Transform.sy=${reached}`]);
  await run(page, "studio.step.undo");
  await expect.poll(() => scaleOf(page, "y")).toBe(1);
  expect((await ipcCalls(page, "engine_trial_undo")).length).toBe(1);

  // The middle pulled half the longest handle (0.85 of the frame's 78 pixels) to the right: all
  // three half as large again.
  const [mx, my] = await inWindow(page, place);
  await page.mouse.move(mx, my);
  await page.mouse.down();
  await page.mouse.move(mx + 18, my, { steps: 3 });
  await page.mouse.move(mx + (0.85 * 78) / 2, my, { steps: 3 });
  await expect(handle(page, "all")).toHaveAttribute("data-pulling", "true");
  await expect.poll(() => scaleOf(page, "x")).toBeCloseTo(1.5, 2);
  await shoot(page, "size-3d-all");
  await page.mouse.up();
  await expect(handle(page, "all")).not.toHaveAttribute("data-pulling", "true");
  expect([await scaleOf(page, "x"), await scaleOf(page, "y"), await scaleOf(page, "z")]).toEqual([1.5, 1.5, 1.5]);
  // Three numbers of one gesture: one Undo takes all three back.
  await expect
    .poll(async () => (await kept(page)).slice(1))
    .toEqual(["xgate Transform.sx=1.5", "xgate Transform.sy=1.5", "xgate Transform.sz=1.5"]);
  await run(page, "studio.step.undo");
  await expect.poll(() => scaleOf(page, "z")).toBe(1);
  expect([await scaleOf(page, "x"), await scaleOf(page, "y")]).toEqual([1, 1]);
  expect((await ipcCalls(page, "engine_trial_undo")).length).toBe(4);

  // Pulled along its x and dropped with Escape: the scale it had, and nothing more kept.
  const side = along(place, axes.x, length / 2);
  await page.mouse.move(...(await inWindow(page, side)));
  await page.mouse.down();
  await page.mouse.move(...(await inWindow(page, along(side, axes.x, length / 2))), { steps: 4 });
  await expect.poll(() => scaleOf(page, "x")).toBeGreaterThan(1.2);
  await page.keyboard.press("Escape");
  await expect.poll(() => scaleOf(page, "x")).toBe(1);
  await page.mouse.up();
  await expect(handle(page, "x")).not.toHaveAttribute("data-pulling", "true");
  expect(await kept(page)).toHaveLength(4);
  // It is still the picked thing: Escape dropped the pull, not the selection.
  await expect(handle(page, "x")).toHaveCount(1);

  // Pulled up its y again and the game stepped: the physics sizes the collider with the scale,
  // and the outline is the new one, whole: taller than it was, and hardly wider (seen from above,
  // its top is a little nearer the camera).
  await page.mouse.move(...(await inWindow(page, grab)));
  await page.mouse.down();
  await page.mouse.move(...(await inWindow(page, along(grab, axes.y, length / 2))), { steps: 4 });
  await page.mouse.up();
  await expect(outline).toHaveAttribute("data-stale", "");
  const short = (await outline.boundingBox())!;
  await run(page, "studio.game.step");
  await expect(outline).not.toHaveAttribute("data-stale", "");
  await expect(page.getByTestId("studio-stale")).toHaveCount(0);
  expect(await outline.getAttribute("d")).not.toBe(before);
  const tall = (await outline.boundingBox())!;
  expect(tall.height).toBeGreaterThan(short.height + 10);
  expect(Math.abs(tall.width - short.width)).toBeLessThan((tall.height - short.height) / 4);
});

test("X, Y and Z take a handle in hand and the arrow keys step the scale along it", async ({ workbench: page }) => {
  await openCarGame(page, { pick: "xgate" });
  await expect(game(page)).toBeVisible();
  await tool(page, "Size").click();
  await expect(handle(page, "z")).toHaveCount(1);
  await game(page).locator("xpath=..").focus();
  // With no handle in hand the arrow keys size nothing.
  await page.keyboard.press("ArrowRight");
  expect(await setsOf(page)).toEqual([]);
  await page.keyboard.press("z");
  await expect(handle(page, "z")).toHaveAttribute("data-picked", "true");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => parseFloat(await scaleBox(page, "z").inputValue())).toBe(1.1);
  await page.keyboard.press("Shift+ArrowUp");
  await expect.poll(async () => parseFloat(await scaleBox(page, "z").inputValue())).toBe(2.1);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => parseFloat(await scaleBox(page, "z").inputValue())).toBe(2);
  expect((await setsOf(page)).map(([field]) => field)).toEqual(["sz", "sz", "sz"]);
  await page.keyboard.press("z");
  await expect(handle(page, "z")).not.toHaveAttribute("data-picked", "true");
});

test("a thing under another has its handles where the engine says it is, along its own axes as it is turned in the world", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "hand", recorded: ARM });
  await expect(game(page)).toBeVisible();
  await tool(page, "Size").click();
  await expect(handle(page, "x")).toHaveCount(1);
  const pic = (await game(page).boundingBox())!;
  const scale = pic.width / PICTURE.width;
  const hand = ARM.step20.entities.find((e) => e.name === "hand")!.placed!;
  const place: P3 = { x: hand.at[0]!, y: hand.at[1]!, z: hand.at[2]! };
  const axes = ownAxes(hand.turn as Q);
  const length = handleLength(place, axes, scale, ARM);
  for (const axis of ["x", "y", "z"] as const) {
    const { from, to } = await ends(page, axis);
    const [fx, fy] = onPicture(place, 20, ARM).map((n) => n * scale);
    const [tx, ty] = onPicture(along(place, axes[axis], length), 20, ARM).map((n) => n * scale);
    expect(Math.hypot(from[0] - fx!, from[1] - fy!), `${axis} from`).toBeLessThan(0.5);
    expect(Math.hypot(to[0] - tx!, to[1] - ty!), `${axis} to`).toBeLessThan(0.5);
  }
  await shoot(page, "size-3d-child");
  // The scale written is its own: 0.4 a tenth larger along its y, the other two as they were.
  await game(page).locator("xpath=..").focus();
  await page.keyboard.press("y");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => parseFloat(await scaleBox(page, "y").inputValue())).toBe(0.5);
  expect(await setsOf(page)).toEqual([["sy", 0.5]]);
});
