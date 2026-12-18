/**
 * Turning a thing of a 3D game by hand in its picture, and moving and turning one that is under
 * another. With Turn, the picked thing has three rings round its place, one about each axis of
 * the world, where the camera's matrix puts them; a pull round one turns the thing about that
 * axis by the angle the pointer sweeps round the ring's middle, the Inspector's degrees
 * following; let go, it is one step to undo; Escape turns it back. X, Y and Z take a ring in
 * hand and the arrow keys turn about it. A thing under another has its arrows and rings where
 * the engine says it is in the world, and a pull along the world's axis is written as its own
 * numbers. After a thing is set by hand, its collider is drawn where the physics still holds
 * it, dashed, until the game steps. The engine's side answers as r191 answered the editor's
 * own door for the car game and for the game of things under things (`carFixture.ts`).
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
function placeOf(name: string, recorded: CarRecorded = CAR): P3 {
  const fields = recorded.step20.values[name]!.find((c) => c.component === "Transform")!.fields;
  const n = (field: string) => (fields.find((f) => f.name === field)!.value as { value: number }).value;
  return { x: n("x"), y: n("y"), z: n("z") };
}

/**
 * How long in the world the three arrows of a thing at `p` are: the longest of them 78 pixels (the frame's)
 * on the 960-wide picture times `scale`. Worked out here from the recording's matrix alone.
 */
function arrowLength(p: P3, scale: number, recorded: CarRecorded = CAR): number {
  const step = 1e-3;
  const [ox, oy] = onPicture(p, 20, recorded);
  const per = (["x", "y", "z"] as const).map((axis) => {
    const [x, y] = onPicture(moved(p, axis, step), 20, recorded);
    return (Math.hypot(x - ox, y - oy) * scale) / step;
  });
  return 78 / Math.max(...per);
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

const ring = (page: Page, axis: string) => page.locator(`[data-testid="studio-rings"] g[data-axis="${axis}"]`);
const turnBox = (page: Page, axis: string) => box(page, `Transform turn ${axis}`);
const degrees = async (page: Page, axis: string) => parseFloat(await turnBox(page, axis).inputValue());

/** A ring is this much of an arrow's length across. */
const SHARE = 0.82;
/** The two axes a turn about each goes from and to, a right hand's way. */
const ACROSS = { x: ["y", "z"], y: ["z", "x"], z: ["x", "y"] } as const;
/** The point of a thing's ring about `axis` that is `angle` degrees round it, `radius` from its place. */
function onRing(p: P3, axis: keyof typeof ACROSS, radius: number, angle: number): P3 {
  const a = (angle * Math.PI) / 180;
  return moved(moved(p, ACROSS[axis][0], radius * Math.cos(a)), ACROSS[axis][1], radius * Math.sin(a));
}

/** The angle on the window from `middle` to `to`, in degrees. */
const angleAt = (middle: [number, number], to: [number, number]) =>
  (Math.atan2(to[1] - middle[1], to[0] - middle[0]) * 180) / Math.PI;
/** How far round `middle` the pointer went through `points`, in degrees, whichever way. */
function swept(middle: [number, number], points: [number, number][]): number {
  let all = 0;
  for (let i = 1; i < points.length; i++) {
    let more = angleAt(middle, points[i]!) - angleAt(middle, points[i - 1]!);
    if (more > 180) more -= 360;
    if (more < -180) more += 360;
    all += more;
  }
  return Math.abs(all);
}

/** Pulls round a thing's ring from one angle of it to another, held at the end; the pointer's path on the window. */
async function pullRound(page: Page, p: P3, axis: keyof typeof ACROSS, radius: number, from: number, to: number) {
  const path: [number, number][] = [];
  for (let i = 0; i <= 8; i++) path.push(await inWindow(page, onRing(p, axis, radius, from + ((to - from) * i) / 8)));
  await page.mouse.move(...path[0]!);
  await page.mouse.down();
  for (const point of path.slice(1)) await page.mouse.move(...point, { steps: 2 });
  return path;
}

type Q = [number, number, number, number];
const times = ([ax, ay, az, aw]: Q, [bx, by, bz, bw]: Q): Q => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
];
/** A vector turned by a turn, by the turn's matrix: apart from the editor's own code. */
function turned([x, y, z, w]: Q, v: [number, number, number]): [number, number, number] {
  const m = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
  return [0, 1, 2].map((r) => m[r]![0]! * v[0] + m[r]![1]! * v[1] + m[r]![2]! * v[2]) as [number, number, number];
}
/** A thing's own numbers in the arm's recording. */
function own(name: string) {
  const fields = ARM.step20.values[name]!.find((c) => c.component === "Transform")!.fields;
  const n = (field: string) => (fields.find((f) => f.name === field)!.value as { value: number }).value;
  return {
    at: [n("x"), n("y"), n("z")] as [number, number, number],
    turn: [n("qx"), n("qy"), n("qz"), n("qw")] as Q,
    scale: [n("sx"), n("sy"), n("sz")] as [number, number, number],
  };
}
const placedOf = (name: string, among = ARM.step20.entities) => among.find((e) => e.name === name)!.placed!;
const p3 = ([x, y, z]: number[]): P3 => ({ x: x!, y: y!, z: z! });

test("with Turn a 3D thing has three rings round its place, about the world's axes, where the camera puts them", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  await expect(game(page)).toBeVisible();
  // Turn is a tool of a 3D picture too.
  await expect(tool(page, "Turn")).toBeEnabled();
  await expect(page.getByTestId("studio-rings")).toHaveCount(0);
  await tool(page, "Turn").click();
  await expect(tool(page, "Turn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-testid="studio-rings"] g[data-axis]')).toHaveCount(3);
  // The arrows are Move's: with Turn there are none.
  await expect(page.getByTestId("studio-axes")).toHaveCount(0);

  const pic = (await game(page).boundingBox())!;
  const scale = pic.width / PICTURE.width;
  const place = placeOf("xgate");
  const radius = arrowLength(place, scale) * SHARE;
  const [mx, my] = onPicture(place).map((n) => n * scale) as [number, number];
  for (const axis of ["x", "y", "z"] as const) {
    const middle = (await ring(page, axis).getAttribute("data-middle"))!.split(" ").map(Number);
    expect(Math.hypot(middle[0]! - mx, middle[1]! - my), `${axis} middle`).toBeLessThan(0.5);
    await expect(ring(page, axis).locator("title")).toHaveText(`Turn about ${axis}`);
    // No letter, as the frame's: the ink says which.
    await expect(ring(page, axis).locator("text")).toHaveCount(0);
    // Every point drawn of it is a point of that circle of the world: the front half and the back.
    const drawn = await ring(page, axis)
      .locator("path[data-front], path[data-back]")
      .evaluateAll((paths) =>
        paths
          .flatMap((p) => [...(p.getAttribute("d") ?? "").matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)])
          .map((m) => [+m[1]!, +m[2]!]),
      );
    expect(drawn.length, axis).toBeGreaterThan(60);
    const circle = Array.from({ length: 720 }, (_, i) =>
      onPicture(onRing(place, axis, radius, i / 2)).map((n) => n * scale),
    );
    for (const [x, y] of drawn) {
      const off = Math.min(...circle.map(([cx, cy]) => Math.hypot(cx! - x!, cy! - y!)));
      expect(off, `${axis} ${x} ${y}`).toBeLessThan(1.5);
    }
    // The half behind the thing is fainter.
    const faint = (which: string) =>
      ring(page, axis)
        .locator(`path[${which}]`)
        .evaluate((p) => Number(getComputedStyle(p).opacity));
    expect(await faint("data-back")).toBeLessThan(await faint("data-front"));
  }
  // Each in the ink its arrow has, in both themes.
  const ink = (axis: string) =>
    ring(page, axis)
      .locator("path[data-front]")
      .evaluate((p) => getComputedStyle(p).stroke);
  for (const look of ["light", "dark"] as const) {
    await theme(page, look);
    expect([await ink("x"), await ink("y"), await ink("z")]).toEqual([
      "rgb(242, 54, 75)",
      "rgb(127, 214, 164)",
      "rgb(143, 183, 255)",
    ]);
  }
  // The ring under the pointer is the one in hand.
  await page.mouse.move(...(await inWindow(page, onRing(place, "y", radius, 45))));
  await expect(ring(page, "y")).toHaveAttribute("data-hover", "true");
  await shoot(page, "turn-3d-rings");
  // While the game plays there are none.
  await run(page, "studio.game.playPause");
  await expect(page.getByTestId("studio-rings")).toHaveCount(0);
});

test("a pull round a ring turns the thing about that axis by the angle the pointer sweeps: one Undo, Escape turns it back, and its collider stays dashed where the physics holds it until a step", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  await withUndo(page);
  await expect(game(page)).toBeVisible();
  await tool(page, "Turn").click();
  await expect(ring(page, "y")).toHaveCount(1);
  const pic = (await game(page).boundingBox())!;
  const place = placeOf("xgate");
  const radius = arrowLength(place, pic.width / PICTURE.width) * SHARE;
  const middle = await inWindow(page, place);
  expect([await degrees(page, "x"), await degrees(page, "y"), await degrees(page, "z")]).toEqual([0, 30, 0]);
  // Its collider is where the thing is: drawn whole.
  const outline = page.locator(`[data-testid="studio-solids"] path[data-picked="${idOf("xgate")}"]`);
  await expect(outline).toHaveCount(1);
  await expect(outline).not.toHaveAttribute("data-stale", "");
  await expect(page.getByTestId("studio-stale")).toHaveCount(0);

  // Round the y ring from 45 to 85 degrees of it: the way a turn about y goes, so the turn grows
  // by what the pointer swept round the middle on the picture.
  const path = await pullRound(page, place, "y", radius, 45, 85);
  const by = swept(middle, path);
  expect(by).toBeGreaterThan(15);
  await expect(ring(page, "y")).toHaveAttribute("data-pulling", "true");
  // The Inspector's degrees follow while it is held.
  await expect.poll(() => degrees(page, "y")).toBeCloseTo(30 + by, 0);
  await shoot(page, "turn-3d-pulling");
  await page.mouse.up();
  await expect(ring(page, "y")).not.toHaveAttribute("data-pulling", "true");
  expect(Math.abs((await degrees(page, "y")) - (30 + by))).toBeLessThan(1);
  expect([await degrees(page, "x"), await degrees(page, "z")]).toEqual([0, 0]);
  // Written as the engine's four numbers: of them, the two a turn about y changes.
  const sets = await setsOf(page);
  expect(new Set(sets.map(([field]) => field))).toEqual(new Set(["qy", "qw"]));
  const half = ((30 + by) * Math.PI) / 360;
  expect(sets.findLast(([field]) => field === "qy")![1]).toBeCloseTo(Math.sin(half), 2);
  expect(sets.findLast(([field]) => field === "qw")![1]).toBeCloseTo(Math.cos(half), 2);
  // The press that pulled picked nothing else.
  expect(
    await page.evaluate(async () => {
      const path = "/src/features/studio/store.ts";
      return (await import(/* @vite-ignore */ path)).useStudio.getState().selection;
    }),
  ).toBe(idOf("xgate"));

  // The game has not stepped: the physics holds the collider as it was, and the outline says so.
  await expect(outline).toHaveAttribute("data-stale", "");
  await expect(outline.locator("title")).toHaveText("where the physics holds it until the game steps");
  await expect(page.getByTestId("studio-stale")).toHaveText("where the physics holds it until the game steps");
  expect(await outline.evaluate((p) => getComputedStyle(p).strokeDasharray)).not.toBe("none");
  // The words are a tag with its own ground, clear of the rings: no ring's line runs through them.
  const tag = (await page.getByTestId("studio-stale").boundingBox())!;
  expect(await page.getByTestId("studio-stale").evaluate((t) => getComputedStyle(t).backgroundColor)).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
  for (const axis of ["x", "y", "z"]) {
    const round = (await ring(page, axis).locator("path").first().boundingBox())!;
    const apart =
      tag.y >= round.y + round.height ||
      tag.y + tag.height <= round.y ||
      tag.x >= round.x + round.width ||
      tag.x + tag.width <= round.x;
    expect(apart, `the tag and the ${axis} ring`).toBe(true);
  }
  expect(tag.y + tag.height).toBeLessThanOrEqual(pic.y + pic.height);
  await shoot(page, "turn-3d-stale");

  // Kept where the thing is written: the two numbers of one gesture, which one Undo takes back.
  await expect
    .poll(async () => (await kept(page)).map((k) => k.split("=")[0]))
    .toEqual(["xgate Transform.qy", "xgate Transform.qw"]);
  await run(page, "studio.step.undo");
  await expect.poll(() => degrees(page, "y")).toBe(30);
  expect((await ipcCalls(page, "engine_trial_undo")).length).toBe(2);
  // Back where the physics has it: whole again.
  await expect(outline).not.toHaveAttribute("data-stale", "");
  await expect(page.getByTestId("studio-stale")).toHaveCount(0);

  // Pulled round the x ring and dropped with Escape: the turn it had, and nothing more kept.
  const before = (await setsOf(page)).length;
  await pullRound(page, place, "x", radius, 40, 75);
  await expect.poll(async () => Math.abs(await degrees(page, "x"))).toBeGreaterThan(5);
  await page.keyboard.press("Escape");
  await expect.poll(() => degrees(page, "x")).toBe(0);
  await page.mouse.up();
  await expect(ring(page, "x")).not.toHaveAttribute("data-pulling", "true");
  expect([await degrees(page, "x"), await degrees(page, "y"), await degrees(page, "z")]).toEqual([0, 30, 0]);
  expect((await setsOf(page)).length).toBeGreaterThan(before);
  expect(await kept(page)).toHaveLength(2);
  // It is still the picked thing: Escape dropped the pull, not the selection.
  await expect(ring(page, "x")).toHaveCount(1);

  // Turned again and the game stepped: the physics has it where the thing is, and the outline is whole.
  await pullRound(page, place, "y", radius, 45, 70);
  await page.mouse.up();
  await expect(outline).toHaveAttribute("data-stale", "");
  await run(page, "studio.game.step");
  await expect(outline).toHaveCount(1);
  await expect(outline).not.toHaveAttribute("data-stale", "");
  await expect(page.getByTestId("studio-stale")).toHaveCount(0);
});

test("X, Y and Z take a ring in hand and the arrow keys turn about it; a ring seen edge on is faint, is not pulled, and says so", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  await expect(game(page)).toBeVisible();
  await tool(page, "Turn").click();
  await expect(ring(page, "y")).toHaveCount(1);
  await game(page).locator("xpath=..").focus();
  // With no ring in hand the arrow keys turn nothing.
  await page.keyboard.press("ArrowRight");
  expect(await setsOf(page)).toEqual([]);
  await page.keyboard.press("y");
  await expect(ring(page, "y")).toHaveAttribute("data-picked", "true");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => parseFloat(await turnBox(page, "y").inputValue())).toBe(31);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => parseFloat(await turnBox(page, "y").inputValue())).toBe(29);
  // Shift is fifteen degrees.
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => parseFloat(await turnBox(page, "y").inputValue())).toBe(44);
  await page.keyboard.press("y");
  await expect(ring(page, "y")).not.toHaveAttribute("data-picked", "true");

  // Another camera: 5 up the world's z, looking back down it. The x and y rings are lines.
  await page.evaluate(() => {
    (window as unknown as { __car: { matrix: number[] } }).__car.matrix = [
      1, 0, 0, 0, 0, 1.78, 0, 0, 0, 0, 0, -1, 0, -1.78, 0.1, 9,
    ];
  });
  await run(page, "studio.game.step");
  await expect(ring(page, "x")).toHaveAttribute("data-off", "");
  await expect(ring(page, "y")).toHaveAttribute("data-off", "");
  await expect(ring(page, "z")).not.toHaveAttribute("data-off", "");
  await expect(ring(page, "x").locator("title")).toHaveText(
    "This ring is seen edge on: it cannot be pulled round from here",
  );
  const faint = (axis: string) => ring(page, axis).evaluate((g) => Number(getComputedStyle(g).opacity));
  expect(await faint("x")).toBeLessThan(await faint("z"));
  await shoot(page, "turn-3d-edge-on");
  // A press on it and a drag turn nothing.
  const before = (await setsOf(page)).length;
  const at = (await ring(page, "x").locator("path").first().boundingBox())!;
  // A quarter of the way down the line it is seen as: away from the z ring, which it meets at its ends.
  const [px, py] = [at.x + at.width / 2, at.y + at.height * 0.3];
  expect(
    await page.evaluate(
      ([x, y]) => document.elementFromPoint(x!, y!)?.closest("g")?.getAttribute("data-axis"),
      [px, py],
    ),
  ).toBe("x");
  await page.mouse.move(px, py);
  await page.mouse.down();
  await page.mouse.move(px + 12, py + 12, { steps: 4 });
  await page.mouse.up();
  await expect(ring(page, "x")).not.toHaveAttribute("data-pulling", "true");
  expect((await setsOf(page)).length).toBe(before);
});

test("a thing under another has its arrows where the engine says it is in the world, and a pull along the world's axis is written as its own numbers, undone together", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "hand", recorded: ARM });
  await withUndo(page);
  await expect(game(page)).toBeVisible();
  await expect(arrow(page, "x")).toHaveCount(1);
  await expect(page.getByTestId("studio-axes-note")).toHaveCount(0);
  const pic = (await game(page).boundingBox())!;
  const scale = pic.width / PICTURE.width;
  const from = async () => (await arrow(page, "x").getAttribute("data-from"))!.split(" ").map(Number);
  /** Where the engine's own answer of a thing's place in the world is on the picture. */
  const engineSays = (at: number[]) => onPicture(p3(at), 20, ARM).map((n) => n * scale);

  // The hand's own numbers are counted from the arm's: its arrows stand where the engine says it is.
  const hand = placedOf("hand");
  expect(placeOf("hand", ARM)).toEqual({ x: 0.8, y: 0.5, z: 0.25 });
  let [ex, ey] = engineSays(hand.at);
  await expect.poll(async () => Math.hypot((await from())[0]! - ex!, (await from())[1]! - ey!)).toBeLessThan(0.5);
  await shoot(page, "arm-3d-child-arrows");

  // Pulled 0.5 along the world's x, from half way along that arrow.
  const world = p3(hand.at);
  const length = arrowLength(world, scale, ARM);
  const grab = moved(world, "x", length / 2);
  await page.mouse.move(...(await inWindow(page, grab, ARM)));
  await page.mouse.down();
  await page.mouse.move(...(await inWindow(page, moved(grab, "x", 0.25), ARM)), { steps: 4 });
  await page.mouse.move(...(await inWindow(page, moved(grab, "x", 0.5), ARM)), { steps: 4 });
  await expect(arrow(page, "x")).toHaveAttribute("data-pulling", "true");
  await page.mouse.up();
  await expect(arrow(page, "x")).not.toHaveAttribute("data-pulling", "true");
  // Its own numbers, more than one of them: the arm is turned, so the world's x is none of the hand's own axes.
  const sets = await setsOf(page);
  expect(new Set(sets.map(([field]) => field)).size).toBeGreaterThan(1);
  expect(sets.every(([field]) => ["x", "y", "z"].includes(field))).toBe(true);
  // The numbers as written (the boxes show them to two places).
  const written = new Map(sets);
  const local = await Promise.all(
    ["x", "y", "z"].map(async (a) => written.get(a) ?? parseFloat(await box(page, `Transform ${a}`).inputValue())),
  );
  // Where those put it under the arm, by the arm's matrix here: 0.5 along the world's x, and nowhere else.
  const arm = own("arm");
  const under = turned(arm.turn, [local[0]! * arm.scale[0], local[1]! * arm.scale[1], local[2]! * arm.scale[2]]);
  const now = [arm.at[0] + under[0], arm.at[1] + under[1], arm.at[2] + under[2]];
  expect(Math.abs(now[0]! - (hand.at[0]! + 0.5))).toBeLessThan(0.02);
  expect(Math.abs(now[1]! - hand.at[1]!)).toBeLessThan(0.002);
  expect(Math.abs(now[2]! - hand.at[2]!)).toBeLessThan(0.002);
  [ex, ey] = engineSays(now);
  await expect.poll(async () => Math.hypot((await from())[0]! - ex!, (await from())[1]! - ey!)).toBeLessThan(1);

  // Kept where the thing is written, each number that changed; one Undo takes them all back.
  const changed = new Set(sets.map(([field]) => field)).size;
  await expect.poll(async () => (await kept(page)).length).toBe(changed);
  expect((await kept(page)).every((k) => /^hand Transform\.[xyz]=/.test(k))).toBe(true);
  await run(page, "studio.step.undo");
  await expect.poll(async () => parseFloat(await box(page, "Transform x").inputValue())).toBe(0.8);
  await expect.poll(async () => parseFloat(await box(page, "Transform y").inputValue())).toBe(0.5);
  await expect.poll(async () => parseFloat(await box(page, "Transform z").inputValue())).toBe(0.25);
  expect((await ipcCalls(page, "engine_trial_undo")).length).toBe(changed);

  // Its own place typed as the recording set it: the arrows are where the engine then said it was.
  for (const [i, axis] of (["x", "y", "z"] as const).entries()) {
    await box(page, `Transform ${axis}`).fill(String(ARM.moved.to[i]));
    await box(page, `Transform ${axis}`).press("Enter");
  }
  [ex, ey] = engineSays(placedOf("hand", ARM.moved.entities).at);
  await expect.poll(async () => Math.hypot((await from())[0]! - ex!, (await from())[1]! - ey!)).toBeLessThan(0.5);

  // Two deep, and under a parent scaled unevenly: each where the engine says.
  for (const name of ["tip", "knob"]) {
    await run(page, "studio.selectEntity", ARM.step20.entities.find((e) => e.name === name)!.id);
    const among = name === "tip" ? ARM.moved.entities : ARM.step20.entities;
    [ex, ey] = engineSays(placedOf(name, among).at);
    await expect
      .poll(async () => Math.hypot((await from())[0]! - ex!, (await from())[1]! - ey!), { message: name })
      .toBeLessThan(0.5);
  }
});

test("a thing under another is turned about the world's axis: its own turn is the one that comes to that under its parent", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "hand", recorded: ARM });
  await expect(game(page)).toBeVisible();
  await tool(page, "Turn").click();
  await expect(ring(page, "y")).toHaveCount(1);
  const pic = (await game(page).boundingBox())!;
  const scale = pic.width / PICTURE.width;
  // The rings are round where the engine says the hand is.
  const hand = placedOf("hand");
  const [ex, ey] = onPicture(p3(hand.at), 20, ARM).map((n) => n * scale);
  const middle = (await ring(page, "y").getAttribute("data-middle"))!.split(" ").map(Number);
  expect(Math.hypot(middle[0]! - ex!, middle[1]! - ey!)).toBeLessThan(0.5);
  await shoot(page, "arm-3d-child-rings");

  // The knob's collider is held by the physics where the knob is in the world under its plank
  // (r188; r185 held it at the knob's own numbers): it is where its thing is, and is not drawn
  // as waiting for a step.
  await run(page, "studio.selectEntity", ARM.step20.entities.find((e) => e.name === "knob")!.id);
  const held = page.locator(
    `[data-testid="studio-solids"] path[data-picked="${ARM.step20.entities.find((e) => e.name === "knob")!.id}"]`,
  );
  await expect(held).toHaveCount(1);
  await expect(held).not.toHaveAttribute("data-stale", "");
  await expect(page.getByTestId("studio-stale")).toHaveCount(0);
  await run(page, "studio.selectEntity", ARM.step20.entities.find((e) => e.name === "hand")!.id);
  await expect(ring(page, "y")).toHaveCount(1);

  // Fifteen degrees about the world's y, with the keys.
  await game(page).locator("xpath=..").focus();
  await page.keyboard.press("y");
  await expect(ring(page, "y")).toHaveAttribute("data-picked", "true");
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await setsOf(page)).length).toBeGreaterThan(1);
  const q = async (): Promise<Q> => {
    const fields = await page.evaluate(async () => {
      const path = "/src/features/studio/store.ts";
      const { useStudio } = await import(/* @vite-ignore */ path);
      const of = useStudio.getState().values.find((c: { component: string }) => c.component === "Transform").fields;
      return ["qx", "qy", "qz", "qw"].map((n) => of.find((f: { name: string }) => f.name === n).value.value);
    });
    return fields as Q;
  };
  // In the world that is the turn the engine said it had, turned 15 about y: by the arm's turn times its own.
  const half = (15 * Math.PI) / 360;
  const want = times([0, Math.sin(half), 0, Math.cos(half)], hand.turn as Q);
  await expect
    .poll(async () => {
      const got = times(own("arm").turn, await q());
      return Math.abs(got[0] * want[0] + got[1] * want[1] + got[2] * want[2] + got[3] * want[3]);
    })
    .toBeCloseTo(1, 5);
  // And it stands where it stood.
  const after = (await ring(page, "y").getAttribute("data-middle"))!.split(" ").map(Number);
  expect(Math.hypot(after[0]! - ex!, after[1]! - ey!)).toBeLessThan(0.5);
});
