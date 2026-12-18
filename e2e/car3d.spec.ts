/**
 * A 3D game in the editor, beyond its car: nothing of a 2D picture's chrome lies over its
 * picture (no rulers, no handles, no box worked out from x and y; the tools that mean
 * something in 2D only are off and say why), its colliders are outlined where the camera's
 * matrix puts them, the picked thing by its own, and its place is three numbers a row in the
 * Inspector: Position, Turn in degrees and Scale. The engine's side answers as r191 answered
 * the editor's own door for the car game (`carFixture.ts`); a 2D game has none of it.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { CAR, idOf, inWorld, onPicture, openCarGame, PICTURE, type RecordedShape } from "./carFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import { stubDesktop } from "./fixtures";

test.setTimeout(60_000);
// The frame's window, at which the pictures are shot.
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const part = (page: Page, name: string) => inspector(page).getByRole("region", { name, exact: true });
const tools = (page: Page) => page.getByRole("toolbar", { name: "Tools", exact: true });
const tool = (page: Page, name: string) => tools(page).getByRole("button", { name, exact: true });
const eye = (page: Page) => page.getByRole("toolbar", { name: "What the picture shows" });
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

async function showBodies(page: Page) {
  await eye(page).getByRole("button", { name: "What the picture shows" }).click();
  const bodies = eye(page).getByRole("button", { name: "Bodies and zones", exact: true });
  await bodies.click();
  await expect(bodies).toHaveAttribute("aria-pressed", "true");
}

const shapeOf = (name: string, step: 20 | 120 = 20): RecordedShape =>
  (step === 20 ? CAR.step20 : CAR.step120).read.shapes.find((s) => s.entity === idOf(name))!;

/** Every point a path goes through, in the overlay's own pixels. */
async function vertices(path: Locator): Promise<[number, number][]> {
  const d = (await path.getAttribute("d"))!;
  return [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

/** How far the nearest of `points` is from where the recording's matrix puts a world point, in screen pixels. */
function nearest(
  points: [number, number][],
  world: { x: number; y: number; z: number },
  scale: number,
  step: 20 | 120,
) {
  const [x, y] = onPicture(world, step);
  return Math.min(...points.map((p) => Math.hypot(p[0] - x * scale, p[1] - y * scale)));
}

/** The points a shape's outline must go through, in its own frame: worked out here from its size alone. */
function marks(shape: RecordedShape): [number, number, number][] {
  const [w, h, d] = shape.size;
  if (shape.shape === "box")
    return [-1, 1].flatMap((x) =>
      [-1, 1].flatMap((y) => [-1, 1].map((z): [number, number, number] => [(x * w) / 2, (y * h) / 2, (z * d) / 2])),
    );
  const r = w / 2;
  // A sphere: where each of its axes leaves it.
  if (shape.shape === "sphere")
    return [
      [r, 0, 0],
      [-r, 0, 0],
      [0, r, 0],
      [0, -r, 0],
      [0, 0, r],
      [0, 0, -r],
    ];
  // An upright cylinder's two rims, and a capsule's two where its round ends begin, at the
  // four sides; and a capsule's top and bottom, its whole height apart.
  const rim = shape.shape === "cylinder" ? h / 2 : h / 2 - r;
  const round: [number, number, number][] = [-rim, rim].flatMap((y): [number, number, number][] => [
    [r, y, 0],
    [-r, y, 0],
    [0, y, r],
    [0, y, -r],
  ]);
  return shape.shape === "capsule" ? [...round, [0, h / 2, 0], [0, -h / 2, 0]] : round;
}

/** The outline drawn of a shape goes through each of its marks, within a pixel of where the matrix puts it. */
async function liesWhereTheMatrixPuts(page: Page, path: Locator, shape: RecordedShape, step: 20 | 120 = 20) {
  const picture = (await game(page).boundingBox())!;
  const scale = picture.width / PICTURE.width;
  const drawn = await vertices(path);
  expect(drawn.length, `${shape.entity} is drawn`).toBeGreaterThan(7);
  for (const own of marks(shape)) {
    const off = nearest(drawn, inWorld(shape, own), scale, step);
    expect(off, `${shape.shape} ${shape.entity} at ${own.join(" ")}`).toBeLessThan(1);
  }
  // And nothing of it is drawn further from its middle than its farthest mark, but for a ring's bulge.
  const [mx, my] = onPicture(inWorld(shape, [0, 0, 0]), step).map((n) => n * scale) as [number, number];
  const reach = Math.max(
    ...marks(shape).map((own) => {
      const [x, y] = onPicture(inWorld(shape, own), step);
      return Math.hypot(x * scale - mx, y * scale - my);
    }),
  );
  const bulge = shape.shape === "box" ? 1 : reach * 0.45 + 1;
  for (const [x, y] of drawn) expect(Math.hypot(x - mx, y - my)).toBeLessThan(reach + bulge);
}

/**
 * A picked thing's line round it (depth frame 1): one closed line on which or inside which every
 * mark stands, as the matrix puts it, within a pixel; a box's line goes only through its corners.
 */
async function roundsWhereTheMatrixPuts(page: Page, path: Locator, shape: RecordedShape, step: 20 | 120 = 20) {
  const picture = (await game(page).boundingBox())!;
  const scale = picture.width / PICTURE.width;
  const d = (await path.getAttribute("d"))!;
  expect([d.match(/M/g)?.length, d.endsWith("Z")], `${shape.entity} is one closed line`).toEqual([1, true]);
  const drawn = await vertices(path);
  const seen = marks(shape).map(
    (own) => onPicture(inWorld(shape, own), step).map((n) => n * scale) as [number, number],
  );
  // Inside or on the line: on the inner side of every edge of the hull (drawn turning one way), within a pixel.
  const turns = drawn.map((p, i) => {
    const q = drawn[(i + 1) % drawn.length]!;
    return (q[0] - p[0]) * (seen[0]![1] - p[1]) - (q[1] - p[1]) * (seen[0]![0] - p[0]);
  });
  const sign = Math.sign(turns.find((t) => Math.abs(t) > 1e-6) ?? 1);
  for (const [x, y] of seen) {
    for (let i = 0; i < drawn.length; i++) {
      const [p, q] = [drawn[i]!, drawn[(i + 1) % drawn.length]!];
      const side = ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) / Math.hypot(q[0] - p[0], q[1] - p[1]);
      expect(side * sign, `${shape.entity}'s mark at ${f2(x)} ${f2(y)} is inside its line`).toBeGreaterThan(-1);
    }
  }
  if (shape.shape === "box")
    for (const p of drawn)
      expect(
        Math.min(...seen.map((m) => Math.hypot(m[0] - p[0], m[1] - p[1]))),
        "the line turns at a corner",
      ).toBeLessThan(1);
}
const f2 = (n: number) => n.toFixed(1);

const WHY = {
  Measure: "Measure counts across a 2D picture. A 3D picture has depth it cannot count",
} as const;
/** The painter's four: tiles lie on a 2D picture, so a 3D game's strip has none of them (the frame's). */
const PAINTERS = ["Paint tiles", "Erase", "Fill", "Rectangle"] as const;

test("a 3D picture has no rulers, no handles and no box from x and y, and the 2D tools are off and say why", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  await expect(game(page)).toBeVisible();
  await expect(tools(page)).toBeVisible();

  // No ruler counts the picture: its units would be the 2D layers', true of nothing in it.
  await expect(page.getByTestId("studio-ruler-x")).toHaveCount(0);
  await expect(page.getByTestId("studio-ruler-y")).toHaveCount(0);

  // Each tool of 2D pictures is off, and says why in words, where the same is done here.
  for (const [name, why] of Object.entries(WHY)) {
    await expect(tool(page, name), name).toBeDisabled();
    await expect(tool(page, name), name).toHaveAttribute("title", why);
    await expect(tool(page, name), name).toHaveAttribute("aria-pressed", "false");
  }
  for (const name of PAINTERS) await expect(tool(page, name), name).toHaveCount(0);
  // Move is the hand, as in a 2D game: here it is three arrows along the world's axes
  // (`move3d.spec.ts`). Picking, asking why a pixel is so and moving the view stay.
  await expect(tool(page, "Move")).toBeEnabled();
  await expect(tool(page, "Move")).toHaveAttribute("aria-pressed", "true");
  await expect(tool(page, "Select")).toBeEnabled();
  await expect(tool(page, "Why is this pixel like this?")).toBeEnabled();
  await expect(tool(page, "Pan")).toBeEnabled();

  // The picked car has no box of the 2D kind and nothing to pull at: its collider is its outline.
  const stage = page.locator("[data-stage]");
  await expect(page.locator('[data-picked="' + idOf("car") + '"]')).toHaveCount(1);
  await expect(stage.locator("span[data-entity]")).toHaveCount(0);
  await expect(stage.locator("[data-tool]")).toHaveCount(0);

  await shoot(page, "picture-3d-tools");

  // Nor does a key or a command move it the 2D way: no 2D tool is taken, and nothing is written.
  const before = (await ipcCalls(page, "engine_set")).length;
  await game(page).locator("xpath=..").focus();
  await expect(page.getByTestId("studio-hint")).toHaveText(/Keys go to the game/);
  await page.keyboard.press("m");
  await page.keyboard.press("t");
  await page.keyboard.press("s");
  await page.keyboard.press("r");
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await page.keyboard.press("ArrowRight");
  for (const action of ["studio.tool.move", "studio.nudge.right", "studio.thing.grab", "studio.tiles.brush"])
    await run(page, action);
  await run(page, "studio.change.begin", { tool: "move" });
  await run(page, "studio.change.to", { kind: "move", dx: 40, dy: 0 });
  await run(page, "studio.change.end", { keep: true });
  await expect(tool(page, "Move")).toHaveAttribute("aria-pressed", "true");
  for (const flat of ["Turn", "Size", "Measure"])
    await expect(tool(page, flat)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-testid='studio-tile-cells']")).toHaveCount(0);
  expect((await ipcCalls(page, "engine_set")).length).toBe(before);
  // And the car is still the picked thing, where it was.
  await expect(page.locator(`[data-picked="${idOf("car")}"]`)).toHaveCount(1);
});

test("the picked thing is outlined by its own collider where the camera sees it, or marked where it stands", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  const drawn = page.getByTestId("studio-solids");
  // With Bodies and zones off, only the picked thing is drawn: the car's box, in the stage's ink.
  const car = drawn.locator(`path[data-picked="${idOf("car")}"]`);
  await expect(car).toHaveAttribute("data-shape", "box");
  await expect(drawn.locator("path")).toHaveCount(1);
  await roundsWhereTheMatrixPuts(page, car, shapeOf("car"));
  const stageInk = await page.evaluate(() => {
    const probe = document.createElement("i");
    probe.style.color = "var(--stage-fg)";
    document.querySelector("[data-stage]")!.append(probe);
    const said = getComputedStyle(probe).color;
    probe.remove();
    return said;
  });
  await expect(car).toHaveCSS("stroke", stageInk);
  await expect(car).toHaveCSS("fill", "none");
  // The overlay lies exactly over the picture.
  const [box, picture] = [(await drawn.boundingBox())!, (await game(page).boundingBox())!];
  expect(Math.abs(box.x - picture.x) + Math.abs(box.y - picture.y)).toBeLessThan(1);
  await shoot(page, "picture-3d-picked");

  // A round thing by its rings; a thing under the capsule's shape by its own.
  for (const name of ["xball", "xcap", "xcyl", "xgate"]) {
    await run(page, "studio.selectEntity", idOf(name));
    const outline = drawn.locator(`path[data-picked="${idOf(name)}"]`);
    await expect(outline).toHaveAttribute("data-shape", shapeOf(name).shape);
    await expect(drawn.locator("path")).toHaveCount(1);
    await roundsWhereTheMatrixPuts(page, outline, shapeOf(name));
  }

  // A thing with no collider (the sun, a light) is a cross at its place, as the matrix puts it.
  await run(page, "studio.selectEntity", idOf("sun"));
  const cross = drawn.locator(`path[data-picked="${idOf("sun")}"]`);
  await expect(cross).toHaveCount(1);
  const place = Object.fromEntries(
    CAR.step20.values.sun!.find((c) => c.component === "Transform")!.fields.map((f) => [f.name, f.value.value]),
  ) as { x: number; y: number; z: number };
  const scale = picture.width / PICTURE.width;
  const [sx, sy] = onPicture(place);
  const stands = (await cross.getAttribute("data-stands"))!.split(" ").map(Number);
  expect(Math.abs(stands[0]! - sx * scale)).toBeLessThan(1);
  expect(Math.abs(stands[1]! - sy * scale)).toBeLessThan(1);

  // Stepped on, the car's outline is where it is now.
  await run(page, "studio.selectEntity", idOf("car"));
  await page.evaluate(() => {
    window.__studio.step = 119;
  });
  await run(page, "studio.game.step");
  // Its line round it turns at its corners where they are now (a corner of step 20's stands far from all of them).
  const corners120 = marks(shapeOf("car", 120)).map((own) => inWorld(shapeOf("car", 120), own));
  await expect
    .poll(async () => {
      const drawn = await vertices(car);
      return Math.max(...drawn.map((p) => Math.min(...corners120.map((c) => nearest([p], c, scale, 120)))));
    })
    .toBeLessThan(1);
  await roundsWhereTheMatrixPuts(page, car, shapeOf("car", 120), 120);

  // Nothing picked, nothing drawn.
  await run(page, "studio.clearSelection");
  await expect(drawn).toHaveCount(0);
});

test("Bodies and zones outlines every collider of a 3D game in the inks a 2D game's have", async ({
  workbench: page,
}) => {
  await openCarGame(page);
  await expect(page.getByTestId("studio-solids")).toHaveCount(0);
  await showBodies(page);
  const drawn = page.getByTestId("studio-solids");
  const shapes = CAR.step20.read.shapes;
  // One of each shape a 3D game has, and each sort of body, are in the recording.
  expect([...new Set(shapes.map((s) => s.shape))].sort()).toEqual(["box", "capsule", "cylinder", "sphere"]);
  expect([...new Set(shapes.map((s) => s.body))].sort()).toEqual(["dynamic", "kinematic", "static"]);
  await expect(drawn.locator("path[data-entity]")).toHaveCount(shapes.length);

  for (const shape of shapes) {
    const outline = drawn.locator(`path[data-entity="${shape.entity}"]`);
    await expect(outline).toHaveAttribute("data-shape", shape.shape);
    // The ground is sixty across: most of it is behind the camera or past the picture, and is cut there.
    if (shape.size[0] < 10) await liesWhereTheMatrixPuts(page, outline, shape);
    if (!shape.sensor) await expect(outline).toHaveAttribute("data-body", shape.body);
  }
  // The ground's near corners are drawn; what is behind the camera is not, so no line crosses the picture wildly.
  const ground = await vertices(drawn.locator(`path[data-entity="${idOf("ground")}"]`));
  expect(ground.length).toBeGreaterThan(3);
  for (const [x, y] of ground) expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);

  // The 2D outlines' inks: a body in the frame's cyan, a zone dashed in its sand and named.
  const body = drawn.locator(`path[data-entity="${idOf("xcap")}"]`);
  await expect(body).toHaveCSS("stroke", "rgb(53, 195, 214)");
  await expect(body).toHaveCSS("stroke-opacity", "0.55");
  await expect(body).toHaveCSS("stroke-dasharray", "none");
  await expect(body).toHaveCSS("fill", "none");
  const zone = drawn.locator(`path[data-entity="${idOf("xgate")}"]`);
  await expect(zone).toHaveAttribute("data-zone", "");
  await expect(zone).toHaveCSS("stroke", "rgb(217, 185, 138)");
  await expect(zone).toHaveCSS("stroke-dasharray", "4px, 3px");
  await expect(drawn.locator("text")).toHaveText(["zone: xgate"]);
  // A static and a kinematic body are bodies as a 2D game's are: the same ink, told by their kind.
  await expect(drawn.locator('path[data-body="static"]')).toHaveCount(2);
  await expect(drawn.locator('path[data-body="kinematic"]')).toHaveCount(1);
  await expect(drawn.locator('path[data-body="kinematic"]')).toHaveCSS("stroke", "rgb(53, 195, 214)");
  // The car's wheels and the joints are drawn beside them, as before.
  await expect(page.getByTestId("studio-cars").locator("[data-wheel]")).toHaveCount(4);
  // The 2D drawing has nothing of a 3D game to draw.
  await expect(page.getByTestId("studio-bodies").locator("path")).toHaveCount(0);

  // The picked thing's outline lies over its body's.
  await run(page, "studio.selectEntity", idOf("xcyl"));
  await run(page, "studio.showInspector");
  await roundsWhereTheMatrixPuts(page, drawn.locator(`path[data-picked="${idOf("xcyl")}"]`), shapeOf("xcyl"));
  await shoot(page, "picture-3d-bodies");
  if (SHOTS) {
    for (const look of ["dark", "light"] as const) {
      await theme(page, look);
      await game(page).screenshot({ path: `${SHOTS}/picture-3d-bodies-${look}-picture.png` });
    }
  }

  // Off: the outlines go, the picked thing's stays.
  await run(page, "studio.view.bodies");
  await expect(drawn.locator("path[data-entity]")).toHaveCount(0);
  await expect(drawn.locator("path[data-picked]")).toHaveCount(1);
});

test("a 3D thing's place in the Inspector is Position, Turn in degrees and Size, three boxes a row", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  const transform = part(page, "Transform");
  const fold = transform.getByRole("button", { name: "Transform", exact: true });
  await expect(fold).toHaveAttribute("aria-expanded", "true");

  // Three rows, each three boxes with its letter; the four numbers of the turn are not rows.
  const row = (name: string) => transform.getByText(name, { exact: true }).locator("xpath=..");
  for (const name of ["Position", "Turn", "Size"]) {
    await expect(row(name).getByRole("textbox")).toHaveCount(3);
    await expect(row(name).locator("i")).toHaveText(["X", "Y", "Z"]);
  }
  await expect(transform.getByRole("textbox")).toHaveCount(9);
  for (const hidden of ["qx", "qy", "qz", "qw"])
    await expect(transform.getByText(hidden, { exact: true })).toHaveCount(0);

  // The gate as its scene writes it: at 0, 1, -4, turned 30 degrees about y, not scaled.
  const box = (name: string) => transform.getByRole("textbox", { name, exact: true });
  await expect(box("Transform x")).toHaveValue("0.00");
  await expect(box("Transform y")).toHaveValue("1.00");
  await expect(box("Transform z")).toHaveValue("-4.00");
  await expect(box("Transform turn x")).toHaveValue(/^0°?$/);
  await expect(box("Transform turn y")).toHaveValue(/^30°?$/);
  await expect(box("Transform turn z")).toHaveValue(/^0°?$/);
  for (const name of ["sx", "sy", "sz"]) await expect(box(`Transform ${name}`)).toHaveValue("1.00");

  // The three fit the Inspector's 340: side by side on one line, none past the row's value column.
  const panel = (await inspector(page).boundingBox())!;
  expect(panel.width).toBe(340);
  for (const name of ["Position", "Turn", "Size"]) {
    const boxes = await row(name).locator("[data-field]").all();
    const rects = await Promise.all(boxes.map(async (b) => (await b.boundingBox())!));
    expect(rects).toHaveLength(3);
    const line = (await row(name).boundingBox())!;
    expect(line.height, name).toBeLessThanOrEqual(27);
    for (const [i, r] of rects.entries()) {
      expect(r.y, `${name} ${i}`).toBe(rects[0]!.y);
      expect(Math.abs(r.width - rects[0]!.width), `${name} ${i}`).toBeLessThan(1);
      expect(r.width, `${name} ${i}`).toBeGreaterThan(55);
      if (i) expect(r.x - (rects[i - 1]!.x + rects[i - 1]!.width), `${name} ${i}`).toBeCloseTo(6, 0);
    }
    // 28 before the name, 76 for it; "Why?" has its 34 and the row's 6 after the last box.
    expect(rects[0]!.x - panel.x, name).toBeCloseTo(28 + 76, 0);
    expect(panel.x + panel.width - (rects[2]!.x + rects[2]!.width), name).toBeCloseTo(34 + 6, 0);
    // A number of six characters is read whole in its box.
    const input = (await row(name).getByRole("textbox").first().boundingBox())!;
    expect(input.width, name).toBeGreaterThan(40);
  }

  // Folded, it says what it holds.
  await fold.click();
  await expect(transform).toContainText("place, turn, size");
  await fold.click();
  await shoot(page, "inspector-3d-transform");

  // The car as physics left it at step 20 reads as angles too, the same turn as its four numbers.
  await run(page, "studio.selectEntity", idOf("car"));
  const q = Object.fromEntries(
    CAR.step20.values.car!.find((c) => c.component === "Transform")!.fields.map((f) => [f.name, f.value.value]),
  ) as Record<string, number>;
  const shown = async () => {
    const [x, y, z] = await Promise.all(
      ["x", "y", "z"].map(async (a) => (parseFloat(await box(`Transform turn ${a}`).inputValue()) * Math.PI) / 360),
    );
    // Yaw, then pitch, then roll, each a turn about one axis: multiplied out here by hand.
    const mul = (a: number[], b: number[]) => [
      a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!,
      a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!,
      a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!,
      a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!,
    ];
    return mul(mul([0, Math.sin(y!), 0, Math.cos(y!)], [Math.sin(x!), 0, 0, Math.cos(x!)]), [
      0,
      0,
      Math.sin(z!),
      Math.cos(z!),
    ]);
  };
  await expect(box("Transform turn y")).not.toHaveValue("30°");
  // Its place is in metres, shown to a hundredth as the depth frame shows it.
  await expect(box("Transform x")).toHaveValue("0.02");
  await expect(box("Transform y")).toHaveValue("0.67");
  await expect(box("Transform z")).toHaveValue("-0.01");
  const back = await shown();
  // Shown to a hundredth of a degree: the same turn to that.
  expect(Math.abs(back[0]! * q.qx! + back[1]! * q.qy! + back[2]! * q.qz! + back[3]! * q.qw!)).toBeGreaterThan(1 - 1e-7);
});

test("a turn typed in degrees is written as the engine's four numbers, kept, and undone as one", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "xgate" });
  // A value kept in the scene is a step that Undo takes back, as the host answers.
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
  const transform = part(page, "Transform");
  const fold = transform.getByRole("button", { name: "Transform", exact: true });
  const box = (name: string) => transform.getByRole("textbox", { name, exact: true });
  const sets = async () =>
    (await ipcCalls(page, "engine_set"))
      .filter((c) => c.component === "Transform")
      .map((c) => `${String(c.entity)} ${String(c.field)}=${String((c.value as { value: number }).value)}`);
  const gate = idOf("xgate");

  // A quarter turn about y: of the four, the two that change are written, each to seven places.
  await box("Transform turn y").fill("90");
  await box("Transform turn y").press("Enter");
  await expect.poll(sets).toEqual([`${gate} qy=0.7071068`, `${gate} qw=0.7071068`]);
  await expect(box("Transform turn y")).toHaveValue(/^90°?$/);
  await expect(box("Transform turn x")).toHaveValue(/^0°?$/);
  await expect(box("Transform turn z")).toHaveValue(/^0°?$/);
  // Set by hand: the boxes are marked, and "Why?" stays seen.
  const marked = transform.locator('[data-field="turn_y"]');
  await expect(marked).toHaveAttribute("data-changed", "true");
  await expect(transform.getByRole("button", { name: "Why is Transform qx so?" })).toHaveCSS("opacity", "1");

  // Kept where the thing is written, as any value set by hand: the two numbers, two steps of one gesture.
  const kept = () => page.evaluate(() => (window as unknown as { __car: { kept: string[] } }).__car.kept);
  await expect.poll(kept).toEqual(["xgate Transform.qy=0.7071068", "xgate Transform.qw=0.7071068"]);

  // One Undo takes the whole turn back: both numbers as they were, the angle 30 again.
  // (A box that has the keyboard shows what was typed there until it is left, as every field does.)
  await fold.focus();
  await run(page, "studio.step.undo");
  await expect(box("Transform turn y")).toHaveValue(/^30°?$/);
  expect((await sets()).slice(2).sort()).toEqual([`${gate} qw=0.9659258`, `${gate} qy=0.25881904`].sort());
  expect((await ipcCalls(page, "engine_trial_undo")).length).toBe(2);
  await expect(marked).not.toHaveAttribute("data-changed", "true");

  // Typed as it stands, nothing is written; what is no number is not sent, and Escape puts the angle back.
  const before = (await sets()).length;
  await box("Transform turn y").fill("30");
  await box("Transform turn y").press("Enter");
  await box("Transform turn z").fill("north");
  await box("Transform turn z").press("Enter");
  await expect(box("Transform turn z")).toHaveAttribute("aria-invalid", "true");
  await box("Transform turn z").press("Escape");
  await expect(box("Transform turn z")).toHaveValue(/^0°?$/);
  expect((await sets()).length).toBe(before);

  // A pitch and a roll with it: all three angles stand as typed, and the four are one turn long.
  await box("Transform turn x").fill("15");
  await box("Transform turn x").press("Enter");
  await expect(box("Transform turn x")).toHaveValue(/^15°?$/);
  await box("Transform turn z").fill("-40");
  await box("Transform turn z").press("Tab");
  await expect(box("Transform turn z")).toHaveValue(/^-40°?$/);
  await expect(box("Transform turn y")).toHaveValue(/^30°?$/);
  await expect(box("Transform turn x")).toHaveValue(/^15°?$/);
  const held = await page.evaluate(async (gate) => {
    const values = (await window.__ipc.handlers.engine_entity!({ entity: gate })) as {
      component: string;
      fields: { name: string; value: { value: number } }[];
    }[];
    const fields = values.find((c) => c.component === "Transform")!.fields;
    return ["qx", "qy", "qz", "qw"].map((name) => fields.find((f) => f.name === name)!.value.value);
  }, gate);
  expect(Math.hypot(...held)).toBeCloseTo(1, 6);

  // Position and Scale are the engine's own fields, written through the same door.
  await box("Transform z").fill("-2.5");
  await box("Transform z").press("Enter");
  await box("Transform sy").fill("2");
  await box("Transform sy").press("Enter");
  await expect.poll(async () => (await sets()).slice(-2)).toEqual([`${gate} z=-2.5`, `${gate} sy=2`]);

  // What the engine refuses of a turn is said under the row, in its words, and nothing of it stays.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const set = h.engine_set!;
    h.engine_set = (args) => {
      if (args.field === "qw")
        throw { kind: "invalidInput", message: "E0416: Transform.qw is not a number", detail: null, data: null };
      return set(args);
    };
  });
  await box("Transform turn y").fill("120");
  await box("Transform turn y").press("Enter");
  await expect(transform.getByRole("alert")).toHaveText("E0416: Transform.qw is not a number");
  await fold.focus();
  await expect(box("Transform turn y")).toHaveValue(/^30°?$/);
  await expect(box("Transform turn x")).toHaveValue(/^15°?$/);
  await expect(box("Transform turn z")).toHaveValue(/^-40°?$/);
});

test("a 2D game has its rulers, its tools and its one angle as before, and none of a 3D game's", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await run(page, "studio.showInspector");
  await run(page, "studio.selectEntity", "e1.0");
  await expect(game(page)).toBeVisible();
  await expect(page.getByTestId("studio-ruler-x")).toBeVisible();
  await expect(page.getByTestId("studio-ruler-y")).toBeVisible();
  for (const name of ["Select", "Move", "Turn", "Size", "Measure", "Pan"]) {
    await expect(tool(page, name), name).toBeEnabled();
    await expect(tool(page, name), name).toHaveAttribute("title", new RegExp(`^${name}`));
  }
  // The hand a 2D game starts with moves the picked thing, and its box is the engine's.
  await expect(tool(page, "Move")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-stage] span[data-entity]")).toHaveCount(1);
  await expect(page.locator("[data-stage] [data-tool]")).toHaveCount(1);
  // No 3D outline, with Bodies and zones on or off.
  await expect(page.getByTestId("studio-solids")).toHaveCount(0);
  await showBodies(page);
  await expect(page.getByTestId("studio-bodies")).toBeVisible();
  await expect(page.getByTestId("studio-solids")).toHaveCount(0);
  await expect(page.getByTestId("studio-cars")).toHaveCount(0);
  // Its place is a pair, and its Turn is one angle (the flat frame's, F3): no Turn of three angles.
  const transform = part(page, "Transform");
  await expect(transform.getByText("Position", { exact: true })).toBeVisible();
  await expect(transform.getByRole("textbox", { name: /^Transform [xy]$/ })).toHaveCount(2);
  await expect(transform.getByRole("textbox", { name: "Rotation angle" })).toHaveCount(1);
  await expect(transform.getByRole("textbox", { name: /turn/ })).toHaveCount(0);
});
