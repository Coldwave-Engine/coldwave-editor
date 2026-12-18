/**
 * Moving a thing of a 3D game by hand in its picture: with Move, the picked thing has three
 * arrows from its place, one along each axis of the world, where the camera's matrix puts
 * them. A pull at one moves the thing along that axis so that it stays under the pointer, the
 * Inspector's numbers following; let go, it is one value kept and one step to undo; Escape
 * puts it back. X, Y and Z take an arrow in hand and the arrow keys step along it. The
 * engine's side answers as r191 answered the editor's own door for the car game
 * (`carFixture.ts`): a place set is read back as set, as the engine does of a paused game.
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

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const transform = (page: Page) => inspector(page).getByRole("region", { name: "Transform", exact: true });
const box = (page: Page, name: string) => transform(page).getByRole("textbox", { name, exact: true });
const tools = (page: Page) => page.getByRole("toolbar", { name: "Tools", exact: true });
const tool = (page: Page, name: string) => tools(page).getByRole("button", { name, exact: true });
const game = (page: Page) => page.getByRole("img", { name: "The game", exact: true });
const arrow = (page: Page, axis: string) => page.locator(`[data-testid="studio-axes"] g[data-axis="${axis}"]`);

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
const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } as const;
const moved = (p: P3, axis: keyof typeof AXES, by: number): P3 => ({
  x: p.x + AXES[axis][0] * by,
  y: p.y + AXES[axis][1] * by,
  z: p.z + AXES[axis][2] * by,
});

/** The recording's own place of a thing (step 20), read from its values. */
function placeOf(name: string): P3 {
  const fields = CAR.step20.values[name]!.find((c) => c.component === "Transform")!.fields;
  const n = (field: string) => (fields.find((f) => f.name === field)!.value as { value: number }).value;
  return { x: n("x"), y: n("y"), z: n("z") };
}

/**
 * How long in the world the three arrows of a thing at `p` are: the longest of them 78 pixels (the frame's)
 * on the 960-wide picture times `scale`. Worked out here from the recording's matrix alone.
 */
function arrowLength(p: P3, scale: number): number {
  const step = 1e-3;
  const [ox, oy] = onPicture(p);
  const per = (["x", "y", "z"] as const).map((axis) => {
    const [x, y] = onPicture(moved(p, axis, step));
    return (Math.hypot(x - ox, y - oy) * scale) / step;
  });
  return 78 / Math.max(...per);
}

const ends = async (page: Page, axis: string) => {
  const of = async (name: string) =>
    (await arrow(page, axis).getAttribute(name))!.split(" ").map(Number) as [number, number];
  return { from: await of("data-from"), to: await of("data-to") };
};

/** Where a world point is in the window. */
async function inWindow(page: Page, p: P3): Promise<[number, number]> {
  const pic = (await game(page).boundingBox())!;
  const [x, y] = onPicture(p);
  return [pic.x + (x / PICTURE.width) * pic.width, pic.y + (y / PICTURE.height) * pic.height];
}

const setsOf = async (page: Page) =>
  (await ipcCalls(page, "engine_set"))
    .filter((c) => c.component === "Transform")
    .map((c) => [String(c.field), (c.value as { value: number }).value] as [string, number]);

const kept = (page: Page) => page.evaluate(() => (window as unknown as { __car: { kept: string[] } }).__car.kept);

/** A value kept in the scene is a step that Undo takes back, as the host answers. */
async function withUndo(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const kept = () => (window as unknown as { __car: { kept: string[] } }).__car.kept.length;
    let undone = 0;
    const stack = () => ({ files: ["road.toml"], undo: kept() - undone, redo: undone });
    h.engine_steps = () => ({ kind: kept() > undone ? "value" : null, step: kept() - undone, ...stack() });
    h.engine_trial_undo = () => {
      const step = kept() - undone++;
      return { kind: "value", step, ...stack(), live: true };
    };
  });
}

test("with Move a 3D thing has three arrows from its place, along the world's axes, where the camera puts them", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  await expect(game(page)).toBeVisible();
  // Move is the hand at first, as in a 2D game; with Select there are no arrows.
  await expect(tool(page, "Move")).toBeEnabled();
  await expect(tool(page, "Move")).toHaveAttribute("aria-pressed", "true");
  await tool(page, "Select").click();
  await expect(page.getByTestId("studio-axes")).toHaveCount(0);
  await tool(page, "Move").click();
  await expect(page.locator('[data-testid="studio-axes"] g[data-axis]')).toHaveCount(3);

  const pic = (await game(page).boundingBox())!;
  const scale = pic.width / PICTURE.width;
  const place = placeOf("xgate");
  expect(place).toEqual({ x: 0, y: 1, z: -4 });
  const length = arrowLength(place, scale);
  for (const axis of ["x", "y", "z"] as const) {
    const { from, to } = await ends(page, axis);
    const [fx, fy] = onPicture(place);
    const [tx, ty] = onPicture(moved(place, axis, length));
    expect(Math.hypot(from[0] - fx * scale, from[1] - fy * scale), `${axis} from`).toBeLessThan(0.5);
    expect(Math.hypot(to[0] - tx * scale, to[1] - ty * scale), `${axis} to`).toBeLessThan(0.5);
    // No letter, as the frame's: the ink says which.
    await expect(arrow(page, axis).locator("text")).toHaveCount(0);
    await expect(arrow(page, axis).locator("title")).toHaveText(`Move along ${axis}`);
  }
  // Each in its own ink, the ones a 2D thing's arrows have, over the dark room in both themes.
  const ink = (axis: string) =>
    arrow(page, axis)
      .locator("path")
      .nth(1)
      .evaluate((line) => getComputedStyle(line).stroke);
  for (const look of ["light", "dark"] as const) {
    await theme(page, look);
    expect([await ink("x"), await ink("y"), await ink("z")]).toEqual([
      "rgb(242, 54, 75)",
      "rgb(127, 214, 164)",
      "rgb(143, 183, 255)",
    ]);
  }

  // The arrow under the pointer is the one in hand.
  const [hx, hy] = await inWindow(page, moved(place, "y", length / 2));
  await page.mouse.move(hx, hy);
  await expect(arrow(page, "y")).toHaveAttribute("data-hover", "true");
  await expect(arrow(page, "x")).not.toHaveAttribute("data-hover", "true");
  await shoot(page, "move-3d-arrows");

  // Another thing picked has the arrows at its own place.
  await run(page, "studio.selectEntity", idOf("post"));
  const [px, py] = onPicture(placeOf("post"));
  await expect.poll(async () => (await ends(page, "x")).from[0]).toBeCloseTo(px * scale, 0);
  expect((await ends(page, "x")).from[1]).toBeCloseTo(py * scale, 0);
  // While the game plays there are none.
  await run(page, "studio.game.playPause");
  await expect(page.getByTestId("studio-axes")).toHaveCount(0);
});

test("a pull at an arrow moves the thing along that axis under the pointer: one value kept, one Undo, and Escape puts it back", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  await withUndo(page);
  await expect(game(page)).toBeVisible();
  await tool(page, "Move").click();
  await expect(arrow(page, "x")).toHaveCount(1);
  const pic = (await game(page).boundingBox())!;
  const scale = pic.width / PICTURE.width;
  const place = placeOf("xgate");
  const length = arrowLength(place, scale);

  // Pressed half way along the x arrow and pulled to where a point 0.8 further along x is.
  const grab = moved(place, "x", length / 2);
  await page.mouse.move(...(await inWindow(page, grab)));
  await page.mouse.down();
  await page.mouse.move(...(await inWindow(page, moved(grab, "x", 0.4))), { steps: 4 });
  await expect(arrow(page, "x")).toHaveAttribute("data-pulling", "true");
  // The numbers follow while it is held.
  await expect.poll(async () => parseFloat(await box(page, "Transform x").inputValue())).toBeCloseTo(0.4, 1);
  await page.mouse.move(...(await inWindow(page, moved(grab, "x", 0.8))), { steps: 4 });
  await expect.poll(async () => parseFloat(await box(page, "Transform x").inputValue())).toBeCloseTo(0.8, 1);
  await shoot(page, "move-3d-pulling");
  await page.mouse.up();
  await expect(arrow(page, "x")).not.toHaveAttribute("data-pulling", "true");

  // Only x was written, the last of it within a hundredth of 0.8; y and z are as they were.
  const sets = await setsOf(page);
  expect(sets.length).toBeGreaterThan(0);
  expect(sets.every(([field]) => field === "x")).toBe(true);
  const reached = sets.at(-1)![1];
  expect(Math.abs(reached - 0.8)).toBeLessThan(0.01);
  await expect.poll(async () => parseFloat(await box(page, "Transform y").inputValue())).toBe(1);
  await expect.poll(async () => parseFloat(await box(page, "Transform z").inputValue())).toBe(-4);
  // The arrows stand where the engine now says the thing is.
  const [nx, ny] = onPicture({ ...place, x: reached });
  await expect.poll(async () => (await ends(page, "x")).from[0]).toBeCloseTo(nx * scale, 0);
  expect((await ends(page, "y")).from[1]).toBeCloseTo(ny * scale, 0);
  // The press that pulled picked nothing else.
  expect(
    await page.evaluate(async () => {
      const path = "/src/features/studio/store.ts";
      return (await import(/* @vite-ignore */ path)).useStudio.getState().selection;
    }),
  ).toBe(idOf("xgate"));

  // Kept where the thing is written, once: one step, which one Undo takes back.
  await expect.poll(() => kept(page)).toEqual([`xgate Transform.x=${reached}`]);
  await run(page, "studio.step.undo");
  await expect.poll(async () => parseFloat(await box(page, "Transform x").inputValue())).toBe(0);
  expect((await ipcCalls(page, "engine_trial_undo")).length).toBe(1);
  expect((await setsOf(page)).at(-1)).toEqual(["x", 0]);

  // Pulled up along y and dropped with Escape: back where it was, and nothing more kept.
  const before = (await setsOf(page)).length;
  const up = moved(place, "y", length / 2);
  await page.mouse.move(...(await inWindow(page, up)));
  await page.mouse.down();
  await page.mouse.move(...(await inWindow(page, moved(up, "y", 0.5))), { steps: 4 });
  await expect.poll(async () => parseFloat(await box(page, "Transform y").inputValue())).toBeCloseTo(1.5, 1);
  await page.keyboard.press("Escape");
  await expect.poll(async () => parseFloat(await box(page, "Transform y").inputValue())).toBe(1);
  await page.mouse.up();
  await expect(arrow(page, "y")).not.toHaveAttribute("data-pulling", "true");
  const after = (await setsOf(page)).slice(before);
  expect(after.every(([field]) => field === "y")).toBe(true);
  expect(after.at(-1)).toEqual(["y", 1]);
  await expect.poll(async () => parseFloat(await box(page, "Transform y").inputValue())).toBe(1);
  expect(await kept(page)).toHaveLength(1);
  // It is still the picked thing: Escape dropped the pull, not the selection.
  await expect(arrow(page, "y")).toHaveCount(1);
});

test("X, Y and Z take an arrow in hand, and the arrow keys step the thing along it", async ({ workbench: page }) => {
  await openCarGame(page, { pick: "xgate" });
  await expect(game(page)).toBeVisible();
  await tool(page, "Move").click();
  await expect(arrow(page, "z")).toHaveCount(1);
  await game(page).locator("xpath=..").focus();
  // With no arrow in hand the arrow keys move nothing.
  await page.keyboard.press("ArrowRight");
  expect(await setsOf(page)).toEqual([]);

  await page.keyboard.press("z");
  await expect(arrow(page, "z")).toHaveAttribute("data-picked", "true");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => parseFloat(await box(page, "Transform z").inputValue())).toBe(-3.9);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => parseFloat(await box(page, "Transform z").inputValue())).toBe(-4.1);
  await page.keyboard.press("Shift+ArrowUp");
  await expect.poll(async () => parseFloat(await box(page, "Transform z").inputValue())).toBe(-3.1);
  expect((await setsOf(page)).map(([field]) => field)).toEqual(["z", "z", "z", "z"]);
  await shoot(page, "move-3d-picked-axis");

  // Another letter takes that arrow; the same again lets go.
  await page.keyboard.press("x");
  await expect(arrow(page, "x")).toHaveAttribute("data-picked", "true");
  await expect(arrow(page, "z")).not.toHaveAttribute("data-picked", "true");
  await page.keyboard.press("x");
  await expect(arrow(page, "x")).not.toHaveAttribute("data-picked", "true");
  const before = (await setsOf(page)).length;
  await page.keyboard.press("ArrowRight");
  expect((await setsOf(page)).length).toBe(before);
});

test("a pull let go off its arrow is kept all the same: one value, one Undo, as the walk's drag let go over the picture", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  await withUndo(page);
  await expect(game(page)).toBeVisible();
  await tool(page, "Move").click();
  await expect(arrow(page, "x")).toHaveCount(1);
  const pic = (await game(page).boundingBox())!;
  const place = placeOf("xgate");
  const length = arrowLength(place, pic.width / PICTURE.width);
  const grab = moved(place, "x", length / 2);
  const [x0, y0] = await inWindow(page, grab);
  const [x1, y1] = await inWindow(page, moved(grab, "x", 0.8));
  // Events sent to the page as a script sends them (the walk's own way): no pointer capture
  // carries the moves and the release to the arrow, so the release lands on what is under it.
  await page.evaluate(
    async ({ x0, y0, x1, y1 }) => {
      const fire = (type: string, x: number, y: number, target?: Element) =>
        (target ?? document.elementFromPoint(x, y) ?? document.body).dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === "pointerup" ? 0 : 1,
            pointerId: 1,
            pointerType: "mouse",
            isPrimary: true,
          }),
        );
      const on = document.elementFromPoint(x0, y0)!;
      fire("pointerdown", x0, y0, on);
      for (let i = 1; i <= 8; i++) {
        fire("pointermove", x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8, on);
        await new Promise((r) => setTimeout(r, 16));
      }
      // Let go past the arrow's end, over the picture.
      fire("pointerup", x1 + 60, y1 + 60);
    },
    { x0, y0, x1, y1 },
  );
  await expect(arrow(page, "x")).not.toHaveAttribute("data-pulling", "true");
  const reached = (await setsOf(page)).at(-1)![1];
  expect(Math.abs(reached - 0.8)).toBeLessThan(0.01);
  // Written where the thing is written, once, on the release: one step, which one Undo takes back.
  await expect.poll(() => kept(page)).toEqual([`xgate Transform.x=${reached}`]);
  await run(page, "studio.step.undo");
  await expect.poll(async () => parseFloat(await box(page, "Transform x").inputValue())).toBe(0);
  expect((await ipcCalls(page, "engine_trial_undo")).length).toBe(1);
  expect((await setsOf(page)).at(-1)).toEqual(["x", 0]);
});
