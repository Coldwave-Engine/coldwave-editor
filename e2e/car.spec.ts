/**
 * A car in a 3D game: its `Vehicle` in the docked Inspector, and its wheels and the game's
 * joints over the picture. The engine's side answers as r185 answered the editor's own door
 * for the car game (`carFixture.ts`).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { CAR, idOf, onPicture, openCarGame, PICTURE } from "./carFixture";

test.setTimeout(60_000);
// The frame's window, at which the pictures are shot.
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures of the Inspector and of the picture there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const part = (page: Page, name: string) => inspector(page).getByRole("region", { name, exact: true });
const fold = (page: Page, name: string) => part(page, name).getByRole("button", { name, exact: true });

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

/** A kit ink as the page resolves it now: `rgb(r, g, b)`. */
const ink = (page: Page, token: string) =>
  page.evaluate((token) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${token})`;
    document.body.append(probe);
    const said = getComputedStyle(probe).color;
    probe.remove();
    return said;
  }, token);

const eye = (page: Page) => page.getByRole("toolbar", { name: "What the picture shows" });
const bodies = (page: Page) => eye(page).getByRole("button", { name: "Bodies and zones", exact: true });

async function showBodies(page: Page) {
  await eye(page).getByRole("button", { name: "What the picture shows" }).click();
  await bodies(page).click();
  await expect(bodies(page)).toHaveAttribute("aria-pressed", "true");
}

/**
 * Each wheel's middle as the overlay drew it, and where the recording's matrix puts it on
 * the picture as it lies on the page: within a pixel of each other.
 */
async function wheelsLieWhereTheMatrixPuts(page: Page, step: 20 | 120) {
  const drawn = page.getByTestId("studio-cars");
  const turn = step === 20 ? CAR.step20 : CAR.step120;
  const wheels = turn.physics.vehicles[0]!.wheels;
  await expect(drawn.locator(`[data-wheel][data-touching="${wheels[0]!.touching}"][data-wheel="0"]`)).toHaveCount(1);
  const box = (await drawn.boundingBox())!;
  const picture = (await page.getByRole("img", { name: "The game", exact: true }).boundingBox())!;
  // The overlay lies exactly over the picture.
  expect(Math.abs(box.x - picture.x)).toBeLessThan(1);
  expect(Math.abs(box.y - picture.y)).toBeLessThan(1);
  expect(Math.abs(box.width - picture.width)).toBeLessThan(1);
  const scale = picture.width / PICTURE.width;
  for (const [i, wheel] of wheels.entries()) {
    const mark = drawn.locator(`[data-wheel="${i}"]`);
    await expect(mark).toHaveAttribute("data-entity", idOf("car"));
    await expect(mark).toHaveAttribute("data-touching", String(wheel.touching));
    const [x, y] = onPicture(wheel as { x: number; y: number; z: number }, step);
    const at = (await mark.getAttribute("data-at"))!.split(" ").map(Number);
    expect(Math.abs(at[0]! - x * scale), `wheel ${i} across`).toBeLessThan(1);
    expect(Math.abs(at[1]! - y * scale), `wheel ${i} down`).toBeLessThan(1);
    // The ring is drawn about that middle (seen at a slant, so not evenly): a wheel of radius 0.3 is tens of pixels tall here.
    const ring = (await mark.locator("path[data-rim]").boundingBox())!;
    const [mx, my] = [picture.x + x * scale, picture.y + y * scale];
    expect(Math.abs(ring.x + ring.width / 2 - mx), `ring ${i} across`).toBeLessThan(3);
    expect(Math.abs(ring.y + ring.height / 2 - my), `ring ${i} down`).toBeLessThan(3);
    expect(mx > ring.x && mx < ring.x + ring.width && my > ring.y && my < ring.y + ring.height).toBe(true);
    expect(ring.height).toBeGreaterThan(20);
    // Its spring's line passes the wheel's middle, up and down the body.
    const spring = (await mark.locator("path[data-spring]").boundingBox())!;
    expect(spring.y).toBeLessThanOrEqual(picture.y + y * scale + 1);
    expect(spring.y + spring.height).toBeGreaterThanOrEqual(picture.y + y * scale - 1);
  }
}

test("a car's Vehicle is a part of the Inspector: driven by sliders, read back live, made of numbers and a choice", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  const vehicle = part(page, "Vehicle");
  // Folded, as every part of the engine's is at first, it says itself in words.
  await expect(fold(page, "Vehicle")).toHaveAttribute("aria-expanded", "false");
  await expect(vehicle).toContainText("front drive · 4 wheels · 35° steer");
  await expect(part(page, "Mesh").getByRole("button", { name: "Mesh", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    for (const look of ["dark", "light"] as const) {
      await theme(page, look);
      await page.screenshot({ path: `${SHOTS}/inspector-vehicle-folded-${look}.png`, animations: "disabled" });
    }
  }

  await fold(page, "Vehicle").click();
  // Its rows in the reference's three sorts, each under its words.
  await expect(vehicle.getByRole("heading")).toHaveText(["Driven by", "Reads back", "Made of"]);

  // What a driver does: a slider over the reach the reference gives, and the number beside it.
  for (const [name, low, high] of [
    ["forward", "-1", "1"],
    ["right", "-1", "1"],
    ["brake", "0", "1"],
    ["handbrake", "0", "1"],
  ] as const) {
    const slider = vehicle.getByRole("slider", { name: `Vehicle ${name} slider` });
    await expect(slider).toHaveAttribute("min", low);
    await expect(slider).toHaveAttribute("max", high);
    await expect(vehicle.getByRole("textbox", { name: `Vehicle ${name}`, exact: true })).toHaveValue("0");
  }
  await vehicle.getByRole("slider", { name: "Vehicle brake slider" }).fill("0.5");
  await expect
    .poll(async () => (await ipcCalls(page, "engine_set")).at(-1))
    .toMatchObject({
      entity: idOf("car"),
      component: "Vehicle",
      field: "brake",
      value: { kind: "number", value: 0.5 },
    });
  await expect(vehicle.getByRole("textbox", { name: "Vehicle brake", exact: true })).toHaveValue("0.5");

  // What it reads back is read, never typed into: the engine's own numbers at step 20.
  for (const [name, said] of [
    ["speed", "0"],
    ["revs", "1000"],
    ["gear", "0"],
    ["touching", "2"],
  ] as const) {
    await expect(vehicle.getByRole("status", { name: `Vehicle ${name}`, exact: true })).toHaveText(said);
    await expect(vehicle.getByRole("textbox", { name: `Vehicle ${name}`, exact: true })).toHaveCount(0);
    await expect(vehicle.getByRole("slider", { name: `Vehicle ${name} slider` })).toHaveCount(0);
  }

  // What it is made of: a number each, the steering in degrees, and the driven wheels as the kit's select.
  for (const [name, said] of [
    ["wheel", "0.3"],
    ["width", "0.2"],
    ["track", "1.6"],
    ["front", "1.25"],
    ["back", "-1.25"],
    ["hang", "-0.2"],
    ["travel", "0.2"],
    ["spring", "1.5"],
    ["damping", "0.5"],
    ["steer", "35"],
    ["torque", "500"],
    ["rpm", "6000"],
    ["brakes", "1500"],
    ["handbrakes", "4000"],
  ] as const) {
    await expect(vehicle.getByRole("textbox", { name: `Vehicle ${name}`, exact: true })).toHaveValue(said);
  }
  const steer = vehicle.getByRole("textbox", { name: "Vehicle steer", exact: true });
  const degree = steer.locator("xpath=..").getByText("°", { exact: true });
  await expect(degree).toBeVisible();
  const [number, sign] = [(await steer.boundingBox())!, (await degree.boundingBox())!];
  expect(sign.x, "the degree sign follows the number").toBeGreaterThanOrEqual(number.x + number.width - 1);

  const drive = vehicle.getByRole("button", { name: "Vehicle drive", exact: true });
  await expect(drive).toHaveText("front");
  await expect(drive).toHaveAttribute("aria-haspopup", "menu");
  await drive.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitemcheckbox")).toHaveText(["front", "back", "all"]);
  await expect(menu.getByRole("menuitemcheckbox", { name: "front", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await menu.getByRole("menuitemcheckbox", { name: "all", exact: true }).click();
  await expect
    .poll(async () => (await ipcCalls(page, "engine_set")).at(-1))
    .toMatchObject({ component: "Vehicle", field: "drive", value: { kind: "text", value: "all" } });
  await expect(drive).toHaveText("all");

  if (SHOTS) {
    // The place folded, so the car's rows are in the picture.
    await fold(page, "Transform").click();
    for (const look of ["dark", "light"] as const) {
      await theme(page, look);
      await page.screenshot({ path: `${SHOTS}/inspector-vehicle-open-${look}.png`, animations: "disabled" });
      // And what it is made of, which lies further down the pane.
      await drive.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/inspector-vehicle-made-of-${look}.png`, animations: "disabled" });
      await fold(page, "Vehicle").scrollIntoViewIfNeeded();
    }
  }

  // Folded again, it says the wheels now driven.
  await fold(page, "Vehicle").click();
  await expect(vehicle).toContainText("all drive · 4 wheels · 35° steer");
});

test("what a car reads back follows the playing game", async ({ workbench: page }) => {
  await openCarGame(page, { pick: "car" });
  const vehicle = part(page, "Vehicle");
  await fold(page, "Vehicle").click();
  await expect(vehicle.getByRole("status", { name: "Vehicle touching", exact: true })).toHaveText("2");
  await run(page, "studio.game.playPause");
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  // A hundred steps on, driven: the engine's numbers at step 120.
  await page.evaluate(() => window.__studio.frame(120));
  await expect(vehicle.getByRole("status", { name: "Vehicle speed", exact: true })).toHaveText("4.827");
  await expect(vehicle.getByRole("status", { name: "Vehicle revs", exact: true })).toHaveText("6000");
  await expect(vehicle.getByRole("status", { name: "Vehicle gear", exact: true })).toHaveText("1");
  await expect(vehicle.getByRole("status", { name: "Vehicle touching", exact: true })).toHaveText("4");
});

test("a 3D joint is a part with its points and its line each on a row, and the kinds a 3D game has", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "door" });
  const joint = part(page, "Joint");
  await expect(joint).toContainText("revolute · to post");
  await fold(page, "Joint").click();
  // Where it holds its thing, where the other, and the line it turns about: three numbers a row.
  for (const [names, said] of [
    [
      ["x", "y", "z"],
      ["-0.6", "0", "0"],
    ],
    [
      ["to_x", "to_y", "to_z"],
      ["0", "0", "0"],
    ],
    [
      ["axis_x", "axis_y", "axis_z"],
      ["0", "1", "0"],
    ],
  ] as const) {
    const boxes = names.map((name) => joint.getByRole("textbox", { name: `Joint ${name}`, exact: true }));
    for (const [i, box] of boxes.entries()) await expect(box).toHaveValue(said[i]!);
    const tops = await Promise.all(boxes.map(async (box) => (await box.boundingBox())!.y));
    expect(Math.max(...tops) - Math.min(...tops), `${names.join()} on one row`).toBeLessThan(1);
  }
  await expect(joint).toContainText("Holds at");
  await expect(joint).toContainText("Holds the other at");
  await expect(joint).toContainText("Axis");
  // The thing it holds to is a name, picked or typed; its kinds are a 3D game's.
  await expect(joint.getByRole("textbox", { name: "Joint to", exact: true })).toHaveValue("post");
  const kind = joint.getByRole("button", { name: "Joint kind", exact: true });
  await expect(kind).toHaveText("revolute");
  await kind.click();
  await expect(page.getByRole("menu").getByRole("menuitemcheckbox")).toHaveText([
    "distance",
    "revolute",
    "prismatic",
    "weld",
    "ball",
  ]);
  await page.keyboard.press("Escape");
  // And a 3D game's shapes have depth.
  await fold(page, "Collider").click();
  await part(page, "Collider").getByRole("button", { name: "Collider shape", exact: true }).click();
  await expect(page.getByRole("menu").getByRole("menuitemcheckbox")).toHaveText([
    "box",
    "sphere",
    "capsule",
    "cylinder",
  ]);
});

test("Add a part offers Vehicle to a thing that can be a car, and the engine's no is said in its words", async ({
  workbench: page,
}) => {
  // The door: a Collider and a dynamic Body, in a 3D game.
  await openCarGame(page, { pick: "door" });
  await inspector(page).getByTestId("studio-add-part").click();
  const picker = page.getByRole("dialog", { name: "Add a part" });
  const offered = picker.getByRole("option", { name: "Vehicle", exact: true });
  await expect(offered).toBeVisible();
  // With what it is, in the engine's words and the editor's "thing".
  await expect(offered).toContainText("makes the thing's dynamic body a car on four wheels");
  await page.keyboard.press("Escape");

  // The post never moves: no car is offered for it.
  await run(page, "studio.selectEntity", idOf("post"));
  await expect(part(page, "Body")).toContainText("static");
  await inspector(page).getByTestId("studio-add-part").click();
  await expect(picker.getByRole("option", { name: "Light", exact: true })).toBeVisible();
  await expect(picker.getByRole("option", { name: "Vehicle", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Asked for all the same (the list of commands, an agent), the engine refuses, and its words are shown.
  await page.evaluate((said) => {
    (window as unknown as { __car: { refuse: string | null } }).__car.refuse = said;
  }, CAR.refused.static);
  await run(page, "studio.part.add", "Vehicle");
  const problem = inspector(page).getByTestId("studio-part-problem");
  await expect(problem).toContainText(
    "Post has a Vehicle on a static body, and a car is a dynamic body that its wheels hold up and push.",
  );
  await expect(problem).toContainText("E0460");
  await expect(part(page, "Vehicle")).toHaveCount(0);

  // A thing with no body at all is told what to give it.
  await page.evaluate((said) => {
    (window as unknown as { __car: { refuse: string | null } }).__car.refuse = said;
  }, CAR.refused.noCollider);
  await run(page, "studio.part.add", "Vehicle");
  await expect(problem).toContainText("has a Vehicle and no Collider, so it has no body to be a car.");
  await expect(problem).toContainText("E0461");
});

test("a car made of what no car is stops the game with the engine's words", async ({ workbench: page }) => {
  await openCarGame(page, { pick: "car" });
  await run(page, "studio.game.playPause");
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate((said) => window.__studio.stop(said), CAR.refused.wheel);
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  await expect(stop.getByRole("heading")).toHaveText("The game stopped");
  await expect(stop).toContainText("E0462");
  await expect(stop).toContainText("Vehicle.wheel");
  await expect(stop).toContainText("a wheel's radius is above 0");
});

test("Bodies and zones in a 3D game: each wheel where the camera's matrix puts it, in another ink off the ground, and each joint", async ({
  workbench: page,
}) => {
  await openCarGame(page);
  const drawn = page.getByTestId("studio-cars");
  const reads = () =>
    page.evaluate(() => (window as unknown as { __car: { physicsReads: number } }).__car.physicsReads);
  // Off at first: nothing drawn, and the engine is not asked.
  await expect(drawn).toHaveCount(0);
  expect(await reads()).toBe(0);
  await showBodies(page);
  await expect(drawn.locator("[data-wheel]")).toHaveCount(4);
  await wheelsLieWhereTheMatrixPuts(page, 20);
  // A press still reaches the picture under it.
  await expect(drawn).toHaveCSS("pointer-events", "none");

  // On the ground, the kit's teal; in the air, its sand, dashed.
  const [teal, sand] = [await ink(page, "--tel"), await ink(page, "--amb")];
  expect(teal).not.toBe(sand);
  await expect(drawn.locator('[data-wheel="1"] path[data-rim]')).toHaveCSS("stroke", teal);
  await expect(drawn.locator('[data-wheel="3"] path[data-rim]')).toHaveCSS("stroke", teal);
  await expect(drawn.locator('[data-wheel="0"] path[data-rim]')).toHaveCSS("stroke", sand);
  await expect(drawn.locator('[data-wheel="2"] path[data-rim]')).toHaveCSS("stroke", sand);
  await expect(drawn.locator('[data-wheel="0"] path[data-rim]')).not.toHaveCSS("stroke-dasharray", "none");
  await expect(drawn.locator('[data-wheel="1"] path[data-rim]')).toHaveCSS("stroke-dasharray", "none");

  // Each joint: its two points where the matrix puts them, and its line for a hinge and a slider.
  const picture = (await page.getByRole("img", { name: "The game", exact: true }).boundingBox())!;
  const scale = picture.width / PICTURE.width;
  const joints = CAR.step20.physics.joints;
  await expect(drawn.locator("[data-kind]")).toHaveCount(joints.length);
  for (const joint of joints) {
    const mark = drawn.locator(`[data-kind="${joint.kind}"]`);
    await expect(mark).toHaveAttribute("data-entity", joint.entity);
    for (const end of ["a", "b"] as const) {
      const [x, y] = onPicture(joint[end] as { x: number; y: number; z: number });
      const dot = mark.locator(`circle[data-anchor="${end}"]`);
      expect(Math.abs(Number(await dot.getAttribute("cx")) - x * scale), `${joint.kind} ${end}`).toBeLessThan(1);
      expect(Math.abs(Number(await dot.getAttribute("cy")) - y * scale), `${joint.kind} ${end}`).toBeLessThan(1);
    }
    const lined = joint.kind === "revolute" || joint.kind === "prismatic";
    await expect(mark.locator("path[data-axis]")).toHaveCount(lined ? 1 : 0);
  }
  // The door's hinge turns about the world's up: its line stands upright on the picture.
  const hinge = (await drawn.locator('[data-kind="revolute"] path[data-axis]').boundingBox())!;
  expect(hinge.height).toBeGreaterThan(20);
  expect(hinge.width).toBeLessThan(8);
  await expect(drawn.locator('[data-kind="revolute"] path[data-axis]')).toHaveCSS("stroke", await ink(page, "--blu"));

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    for (const look of ["dark", "light"] as const) {
      await theme(page, look);
      await page.screenshot({ path: `${SHOTS}/picture-overlay-${look}.png`, animations: "disabled" });
      await page
        .getByRole("img", { name: "The game", exact: true })
        .screenshot({ path: `${SHOTS}/picture-overlay-${look}-picture.png` });
    }
  }

  // Stepped while paused, it is read again: at step 120 the car is on all four, further on.
  const before = await reads();
  await page.evaluate(() => {
    window.__studio.step = 119;
  });
  await run(page, "studio.game.step");
  await expect(drawn.locator('[data-wheel][data-touching="true"]')).toHaveCount(4);
  await wheelsLieWhereTheMatrixPuts(page, 120);
  expect(await reads()).toBeGreaterThan(before);

  // Off from the list of commands, as from the eye: gone, and the engine is not asked again.
  await run(page, "studio.view.bodies");
  await expect(drawn).toHaveCount(0);
  const after = await reads();
  await run(page, "studio.game.step");
  expect(await reads()).toBe(after);
});

test("the wheels follow the playing game", async ({ workbench: page }) => {
  await openCarGame(page);
  await showBodies(page);
  const drawn = page.getByTestId("studio-cars");
  await expect(drawn.locator('[data-wheel][data-touching="true"]')).toHaveCount(2);
  await run(page, "studio.game.playPause");
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(120));
  await expect(drawn.locator('[data-wheel][data-touching="true"]')).toHaveCount(4);
  await wheelsLieWhereTheMatrixPuts(page, 120);
});

test("a picture with no matrix has nothing drawn on it, and the switch says why", async ({ workbench: page }) => {
  // An engine from before r183: a 3D game's picture does not say where its camera looks.
  await openCarGame(page, { matrix: false });
  await eye(page).getByRole("button", { name: "What the picture shows" }).click();
  await expect(bodies(page)).toBeDisabled();
  await expect(bodies(page)).toHaveAttribute(
    "title",
    "Bodies and zones: this engine's picture of a 3D game does not say where its camera looks",
  );
  await expect(bodies(page)).toHaveAttribute("aria-pressed", "false");
  // Asked for from the list of commands all the same: still nothing is drawn, and nothing is asked.
  await run(page, "studio.view.bodies");
  await expect(page.getByTestId("studio-cars")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __car: { physicsReads: number } }).__car.physicsReads)).toBe(
    0,
  );
});
