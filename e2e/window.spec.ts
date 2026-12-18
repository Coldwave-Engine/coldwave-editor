import { inputHandled, trackInputActions, studioPicturesReady } from "./steadyFixture";
/**
 * The Game layout's window, built to the published frame and seen at its size (1442 by
 * 862): the picture with its tools floating over it, the picked thing's handles and name.
 * With STUDIO_SHOTS set, pictures of it, dark and light.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import {
  detectStudioProject,
  PINNED_RELEASE,
  stubStudioEngine,
  type StudioEngineOptions,
  testLineSettled,
} from "./studioFixture";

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
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, mode);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
  await theme(page, "dark");
}

/** Opens the stubbed game; `at(x, y)` is a point of its picture in the game's units, y up. */
async function openGame(page: Page, options: StudioEngineOptions = {}) {
  await stubDesktop(page);
  await stubStudioEngine(page, options);
  // The engine says what each step took (profile.steps): 0.21 ms, the frame's number.
  await page.evaluate(() => {
    const costs: Record<number, number> = {};
    for (let step = 0; step <= 600; step++) costs[step] = 0.21;
    window.__studio.costs = costs;
  });
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  const scale = box.width / 960;
  return { box, scale, at: (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + (540 - y) * scale }) };
}

test("the picture has its tools over it, and the picked thing its handles and its name", async ({
  workbench: page,
}) => {
  const { at, scale } = await openGame(page);
  // The bar's search is the frame's: its words, and ⌘K for it in the game's layouts.
  const field = page.locator("[data-find-field]");
  await expect(field).toHaveAccessibleName("Search things, assets and actions");
  await expect(field.locator("[class*='kbd']")).toHaveText(/^(⌘K|Ctrl\+K)$/);
  await page.keyboard.press("ControlOrMeta+KeyK");
  await expect(page.getByRole("dialog", { name: "Find anything", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  // The bar ends 11 from the window's right edge, as the frame's.
  const bar = page
    .locator('[data-title-item="studio.column"]')
    .locator("xpath=ancestor::*[contains(@class, 'flatBar')][1]");
  const barBox = (await bar.boundingBox())!;
  const last = await bar.evaluate((el) => {
    const right = Math.max(...[...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect().right));
    return right;
  });
  expect(Math.round(barBox.x + barBox.width - last)).toBe(11);
  const tools = page.getByRole("toolbar", { name: "Tools" });
  const tool = (name: string) => tools.getByRole("button", { name, exact: true });
  // Move is the tool a game opens with; Paint waits for a map; Pan is the last hand.
  await expect(tool("Move")).toHaveAttribute("aria-pressed", "true");
  // The frame's keys: Pick V, Move M, Turn T, Size S, Why? W, Pan H.
  await expect(tool("Move")).toHaveAttribute("title", "Move  M");
  await expect(tool("Turn")).toHaveAttribute("title", "Turn  T");
  await expect(tool("Size")).toHaveAttribute("title", "Size  S");
  await expect(tool("Why is this pixel like this?")).toHaveAttribute("title", "Why is this pixel like this?  W");
  await expect(tool("Pan")).toHaveAttribute("title", "Pan  H");
  // Framing the picked thing is F and in the command search, not a button of the strip.
  await expect(tool("Frame")).toHaveCount(0);
  await expect(tool("Paint tiles")).toBeDisabled();
  // The scene, how close, the picture's own size; what the last step cost and how many things.
  // How close, in the rulers' corner; pointed at, the scene, its camera's size in the world and how to zoom.
  await expect(page.getByTestId("studio-picture-tag")).toHaveText(/^\d+%$/);
  await expect(page.getByTestId("studio-picture-tag")).toHaveAttribute(
    "title",
    "demo, its camera 960 × 540. Zoom: wheel or pinch on the picture; 1 to 4; F frames the selection; 0 the room",
  );
  // What the picture shows besides the game is behind one quiet eye.
  const eye = page.getByRole("button", { name: "What the picture shows" });
  await eye.click();
  await expect(
    page.getByRole("toolbar", { name: "What the picture shows" }).getByRole("button", { name: "Bodies and zones" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  // Shut, the eye stands alone; its switches are put away.
  await expect(
    page.getByRole("toolbar", { name: "What the picture shows" }).getByRole("button", { name: "Bodies and zones" }),
  ).toHaveCount(0);
  await expect(page.getByTestId("studio-stats")).toHaveText(/^0\.21 ms\s*·\s*12 draws\s*·\s*8 things$/);

  // At rest the picture shows only the game: the keys line comes while the pointer is on it,
  // and stays while a playing game has the keys (a paused one leaves them to the tools).
  const hint = page.getByTestId("studio-hint");
  const seen = () => hint.evaluate((e) => getComputedStyle(e).opacity);
  await page.mouse.move(4, 4);
  await expect.poll(seen).toBe("0");
  const game = page.getByLabel("The game: focus it to play with the keyboard");
  await game.hover({ position: { x: 5, y: 5 } });
  await expect.poll(seen).toBe("1");
  await page.mouse.move(4, 4);
  await expect.poll(seen).toBe("0");
  await game.focus();
  await expect(game).toHaveAttribute("data-keyboard", "true");
  await expect.poll(seen).toBe("0");
  const transport = page.getByRole("toolbar", { name: "Game" });
  await transport.getByRole("button", { name: "Play", exact: true }).click();
  await game.focus();
  await expect(game).toHaveAttribute("data-playing", "true");
  await expect.poll(seen).toBe("1");
  await page.keyboard.press("Escape");
  await expect(game).not.toHaveAttribute("data-keyboard");
  await expect.poll(seen).toBe("0");
  await transport.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(game).not.toHaveAttribute("data-playing");

  // Pointed at, the player is outlined and named over its outline; picked, named under it.
  const player = at(120, 118);
  await page.mouse.move(player.x, player.y);
  await expect(page.locator("[data-hover]")).toHaveAttribute("data-hover", "e3.0");
  const over = page.locator('[data-name-of="e3.0"]');
  await expect(over).toBeVisible();
  const said = (await over.textContent())!;
  await page.mouse.click(player.x, player.y);
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");
  await expect(over).toHaveCount(1);
  await expect(over).toHaveText(said);
  const outline = (await page.locator("[data-entity]").boundingBox())!;
  const name = (await over.boundingBox())!;
  expect(name.y).toBeGreaterThan(outline.y + outline.height);
  expect(Math.abs(name.x - outline.x)).toBeLessThan(6);
  await shots(page, "window-move");

  // Move: an arrow moves the thing one way only.
  const middle = { x: outline.x + outline.width / 2, y: outline.y + outline.height / 2 };
  await page.mouse.move(middle.x + 30, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 30 + 20 * scale, middle.y + 15 * scale, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.filter((s) => s.entity === "e3.0").at(-1)))
    .toMatchObject({ component: "Transform", field: "x" });
  const moved = (await ipcCalls(page, "engine_set")).filter((s) => s.entity === "e3.0");
  expect(moved.some((s) => s.field === "y")).toBe(false);

  // Turn: the ring and its knob; Size: corners and the middles of the sides.
  await tool("Turn").click();
  await expect(tool("Turn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-edge]")).toHaveCount(0);
  await tool("Size").click();
  await expect(page.locator("[data-corner]:not([data-mark])")).toHaveCount(4);
  await expect(page.locator("[data-edge]")).toHaveCount(4);
  await shots(page, "window-size");

  // Select: a drag that begins on the picked thing draws a band; nothing moves.
  await tool("Select").click();
  await expect(tool("Select")).toHaveAttribute("aria-pressed", "true");
  const sets = (await ipcCalls(page, "engine_set")).length;
  const now = (await page.locator("[data-entity]").boundingBox())!;
  const from = { x: now.x + now.width / 2, y: now.y + now.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 160 * scale, from.y + 40 * scale, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(async () => (await ipcCalls(page, "engine_boxes")).some((c) => (c.width as number) < 960))
    .toBe(true);
  expect((await ipcCalls(page, "engine_set")).length).toBe(sets);
  // Measure (R): a drag shows how far apart two points are in the game's pixels; Esc puts it away.
  await page.mouse.move(at(600, 300).x, at(600, 300).y);
  await page.keyboard.press("KeyR");
  await expect(tool("Measure")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(at(100, 62).x, at(100, 62).y);
  await page.mouse.down();
  await page.mouse.move(at(164, 100).x, at(164, 100).y, { steps: 4 });
  await page.mouse.up();
  const tag = page.getByTestId("studio-measure-tag");
  await expect(tag).toHaveText(/^7[3-5] px 6[3-5] across · 3[7-9] up$/);
  expect((await ipcCalls(page, "engine_set")).length).toBe(sets);
  // An end lands on a thing's edge within 4 screen pixels: pressed 2 over the ground's top edge
  // (y 100), the measure starts on it: 30 up to y 130, not the 28 from where it was pressed.
  await page.mouse.move(at(300, 102).x, at(300, 102).y);
  await page.mouse.down();
  await page.mouse.move(at(360, 130).x, at(360, 130).y, { steps: 4 });
  await page.mouse.up();
  await expect(tag).toHaveText("67 px 60 across · 30 up");
  // Shift holds it level.
  await page.mouse.move(at(300, 160).x, at(300, 160).y);
  await page.mouse.down();
  await page.keyboard.down("Shift");
  await page.mouse.move(at(350, 166).x, at(350, 166).y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(tag).toHaveText("50 px 50 across");
  // The tag keeps clear of the picked thing's name tag: a measure whose middle is on it.
  const nameTag = page.locator("[data-name-of]").first();
  await expect(nameTag).toBeVisible();
  const n = (await nameTag.boundingBox())!;
  const nameAt = { x: n.x + n.width / 2, y: n.y + n.height / 2 };
  await page.mouse.move(nameAt.x - 60, nameAt.y);
  await page.mouse.down();
  await page.mouse.move(nameAt.x - 10, nameAt.y, { steps: 4 });
  await page.mouse.up();
  await expect(tag).toBeVisible();
  const t = (await tag.boundingBox())!;
  const meets = t.x < n.x + n.width && n.x < t.x + t.width && t.y < n.y + n.height && n.y < t.y + t.height;
  expect(meets).toBe(false);
  await shots(page, "window-measure");
  await page.keyboard.press("Escape");
  await expect(tag).toHaveCount(0);
  // Pan: a press on the picture takes hold of the view; nothing is picked or moved.
  await tool("Pan").click();
  await expect(tool("Pan")).toHaveAttribute("aria-pressed", "true");
  const before = (await ipcCalls(page, "engine_set")).length;
  const picked = () =>
    page.locator("[data-entity]").evaluateAll((all) => all.map((e) => e.getAttribute("data-entity")));
  const was = await picked();
  await page.mouse.move(at(600, 300).x, at(600, 300).y);
  await page.mouse.down();
  await page.mouse.move(at(560, 280).x, at(560, 280).y, { steps: 3 });
  await page.mouse.up();
  await page.mouse.click(at(600, 300).x, at(600, 300).y);
  expect(await picked()).toEqual(was);
  expect((await ipcCalls(page, "engine_set")).length).toBe(before);
});

test("the eye's Grid: a faint line every tile of the game's tile map over the picture, off at first", async ({
  workbench: page,
}) => {
  await openGame(page);
  const eye = page.getByRole("toolbar", { name: "What the picture shows" });
  const open = eye.getByRole("button", { name: "What the picture shows" });
  await expect(open).toHaveAttribute(
    "title",
    "What the picture shows: grid, bodies and zones, the camera's frame, snap",
  );
  await open.click();
  // The switches stand before the eye, Grid first.
  expect(await eye.getByRole("button").evaluateAll((b) => b.map((e) => e.getAttribute("aria-label")))).toEqual([
    "Grid",
    "Bodies and zones",
    "The interface",
    "The camera's frame",
    "Snap to the tiles",
    "What the picture shows",
  ]);
  // This scene has no tile map: the game has no tiles, and the Grid says so and cannot be turned on.
  const grid = eye.getByRole("button", { name: "Grid", exact: true });
  await expect(grid).toBeDisabled();
  await expect(grid).toHaveAttribute("title", "Grid: this game has no tiles");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.view.grid");
  });
  await expect(page.getByTestId("studio-grid")).toHaveCount(0);

  // A scene with a floor of tiles, sixteen across: the Grid is that map's cell, off at first.
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.scene.open", "bridge.toml");
  });
  await open.click();
  await expect(grid).toBeEnabled();
  await expect(grid).toHaveAttribute("title", "Grid");
  await expect(grid).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("studio-grid")).toHaveCount(0);
  await grid.click();
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  const lines = page.getByTestId("studio-grid");
  await expect(lines).toHaveAttribute("data-cell", "16x16");
  // It lies exactly over the picture, a line every 16 of the world's units, from the map's corner.
  const shown = page.getByRole("img", { name: "The game", exact: true });
  const [g, p] = [(await lines.boundingBox())!, (await shown.boundingBox())!];
  expect(Math.abs(g.x - p.x)).toBeLessThan(1.5);
  expect(Math.abs(g.width - p.width)).toBeLessThan(1.5);
  const d = (await lines.locator("path").getAttribute("d"))!;
  const xs = [...d.matchAll(/M([\d.]+) 0V/g)].map((m) => Number(m[1]));
  // 960 across: sixty-one lines, 0 to 960 in steps of 16.
  expect(xs.length).toBe(61);
  const step = (g.width / 960) * 16;
  for (let i = 1; i < xs.length; i++) expect(Math.abs(xs[i]! - xs[i - 1]! - step)).toBeLessThanOrEqual(1);
  // It takes no press: the picture still picks under it.
  await page.keyboard.press("Escape");
  await expect(lines).toHaveCSS("pointer-events", "none");
  // Off again from the list of commands, as from the eye.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.view.grid");
  });
  await expect(lines).toHaveCount(0);
});

test("the eye's Bodies and zones: the engine's shapes outlined, its zones dashed and named, its joints dotted", async ({
  workbench: page,
}) => {
  await openGame(page);
  // The engine's answer, in world units (the picture shows 0 to 960 across, 0 to 540 up).
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const read = h.engine_read!;
    h.engine_read = (args) =>
      (args as { method: string }).method === "physics.read"
        ? JSON.stringify({
            step: 0,
            paused: false,
            shapes: [
              {
                entity: "e1.0",
                body: "static",
                points: [
                  [0, 0],
                  [960, 0],
                  [960, 16],
                  [0, 16],
                ],
                radius: 0,
                closed: true,
                sensor: false,
                one_way: false,
              },
              {
                entity: "e3.0",
                body: "mover",
                points: [
                  [120, 110],
                  [120, 126],
                ],
                radius: 8,
                closed: false,
                sensor: false,
                one_way: false,
              },
              {
                entity: "e4.0",
                body: "static",
                points: [
                  [600, 100],
                  [680, 100],
                  [680, 160],
                  [600, 160],
                ],
                radius: 0,
                closed: true,
                sensor: true,
                one_way: false,
              },
            ],
            contacts: [],
            joints: [{ entity: "e5.0", kind: "distance", a: [300, 300], b: [300, 200] }],
          })
        : read(args);
  });
  const eye = page.getByRole("toolbar", { name: "What the picture shows" });
  await eye.getByRole("button", { name: "What the picture shows" }).click();
  const bodies = eye.getByRole("button", { name: "Bodies and zones", exact: true });
  // Off at first; it is no longer drawn into the engine's picture, and asks the engine only when on.
  await expect(bodies).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("studio-bodies")).toHaveCount(0);
  const reads = async () =>
    (await ipcCalls(page, "engine_read")).filter((c) => (c as { method: string }).method === "physics.read").length;
  expect(await reads()).toBe(0);
  await bodies.click();
  await expect(bodies).toHaveAttribute("aria-pressed", "true");
  const drawn = page.getByTestId("studio-bodies");
  await expect(drawn.locator("[data-body]")).toHaveCount(2);
  // The zone is dashed apart from the bodies, and named as the game names the thing.
  const names = await page.evaluate(
    () => window.__ipc.handlers.engine_entities!({}) as { id: string; name: string | null }[],
  );
  const zoneName = names.find((e) => e.id === "e4.0")?.name ?? "e4.0";
  await expect(drawn.locator("text")).toHaveText([`zone: ${zoneName}`]);
  await expect(drawn.locator('path[data-entity="e5.0"]')).toHaveCount(1);
  // It lies exactly over the picture: the floor's outline runs along the picture's bottom.
  const [g, p] = [
    (await drawn.boundingBox())!,
    (await page.getByRole("img", { name: "The game", exact: true }).boundingBox())!,
  ];
  expect(Math.abs(g.x - p.x)).toBeLessThan(1.5);
  expect(Math.abs(g.width - p.width)).toBeLessThan(1.5);
  // A press still reaches the picture under it.
  await expect(drawn).toHaveCSS("pointer-events", "none");
  expect(await reads()).toBeGreaterThan(0);
  // Off from the list of commands, as from the eye: gone, and the engine is not asked again.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.view.bodies");
  });
  await expect(drawn).toHaveCount(0);
});

test("the eye's Snap to the tiles: on where the game has tiles, a moved edge within 3 of a tile's edge goes to it", async ({
  workbench: page,
}) => {
  await openGame(page);
  const act = (id: string, arg?: unknown) =>
    page.evaluate(
      async ([id, arg]) => {
        const path = "/src/platform/actions.ts";
        await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
      },
      [id, arg] as const,
    );
  const eye = page.getByRole("toolbar", { name: "What the picture shows" });
  await eye.getByRole("button", { name: "What the picture shows" }).click();
  const snap = eye.getByRole("button", { name: "Snap to the tiles", exact: true });
  // This scene has no tile map: nothing to snap to, and the switch says so.
  await expect(snap).toBeDisabled();
  await expect(snap).toHaveAttribute("title", "Snap to the tiles: this game has no tiles to snap to");
  await expect(snap).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");

  // A scene with a floor of 16-wide tiles: Snap is on at first.
  await act("studio.scene.open", "bridge.toml");
  await expect(page.getByTestId("studio-things")).toHaveText("2");
  await expect(async () => {
    if (!(await snap.isVisible())) await eye.getByRole("button", { name: "What the picture shows" }).click();
    await expect(snap).toBeEnabled({ timeout: 1500 });
  }).toPass({ timeout: 15000 });
  await expect(snap).toHaveAttribute("aria-pressed", "true");
  await expect(snap).toHaveAttribute("title", "Snap to the tiles");
  await page.keyboard.press("Escape");

  // The bridge moved 3 to the right: an edge comes near a tile's edge and goes to it.
  await act("studio.selectEntity", "e1.0");
  const moveBy = async (dx: number) => {
    await act("studio.change.begin", { tool: "move" });
    await act("studio.change.to", { kind: "move", dx, dy: 0 });
    await expect.poll(async () => (await ipcCalls(page, "engine_set")).length).toBeGreaterThan(0);
  };
  await moveBy(3);
  const guide = page.getByTestId("studio-snap-guide");
  await expect(guide).toBeVisible();
  const sets = async () =>
    (await ipcCalls(page, "engine_set")).map((c) => c as { field: string; value: { value: number } });
  // The bridge is turned upright: drawn 10 wide from 475 to 485 and from 170 to 370. Moved 3,
  // its left edge (478) goes 2 to the tile edge at 480, and its top (370) 2 to 368: it stands
  // at 485, 268, and the guide marks both tile edges.
  await expect
    .poll(async () => (await sets()).map((c) => [c.field, c.value.value]))
    .toEqual([
      ["x", 485],
      ["y", 268],
    ]);
  await act("studio.change.end", { keep: false });
  await expect(guide).toHaveCount(0);

  // Off: the same move is the hand's own.
  await act("studio.view.snap");
  await moveBy(3);
  await expect.poll(async () => (await sets()).filter((c) => c.field === "x").at(-1)?.value.value).toBe(483);
  await act("studio.change.end", { keep: false });
});

test("the left column's head ends with a + whose title follows the tab, each going through its action", async ({
  workbench: page,
}) => {
  await openGame(page);
  const head = page.getByRole("region", { name: "Things" });
  const add = head.getByTestId("studio-add");
  const tab = (name: string) => head.getByRole("tab", { name, exact: true });
  // Things: "Add a thing", after the count; it opens the + menu under it.
  await expect(add).toHaveAttribute("title", "Add a thing");
  const [count, plus] = [(await head.getByTestId("studio-things").boundingBox())!, (await add.boundingBox())!];
  expect(plus.x).toBeGreaterThan(count.x + count.width - 1);
  await add.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /^An empty thing/ })).toBeVisible();
  const opened = (await menu.boundingBox())!;
  expect(Math.abs(opened.x - plus.x)).toBeLessThan(12);
  expect(opened.y).toBeGreaterThan(plus.y + plus.height - 1);
  await page.keyboard.press("Escape");
  // Layers: there is no layer to add by itself, and the + says why, drawn off, not hidden.
  await tab("Layers").click();
  await expect(add).toBeDisabled();
  await expect(add).toHaveAttribute("title", "Add a layer: a layer comes with the thing drawn on it");
  // Assets: "Bring a file in", which runs its action.
  await tab("Assets").click();
  await expect(add).toBeEnabled();
  await expect(add).toHaveAttribute("title", "Bring a file in");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { onActionExecuted } = await import(/* @vite-ignore */ path);
    const seen: string[] = [];
    (window as unknown as { __ran: string[] }).__ran = seen;
    onActionExecuted((id: string) => seen.push(id));
  });
  await add.click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __ran: string[] }).__ran))
    .toContain("studio.assets.bringIn");
});

test("the Why? tool: a press on the picture picks what is drawn there and says who put it there, and moves nothing", async ({
  workbench: page,
}) => {
  const { at } = await openGame(page);
  const tools = page.getByRole("toolbar", { name: "Tools" });
  const why = tools.getByRole("button", { name: "Why is this pixel like this?", exact: true });
  await expect(why).toHaveAttribute("aria-pressed", "false");
  await why.click();
  await expect(why).toHaveAttribute("aria-pressed", "true");
  await expect(tools.getByRole("button", { name: "Move", exact: true })).toHaveAttribute("aria-pressed", "false");
  // A press on the player picks it and asks the engine who put it where it stands (its place).
  const player = at(120, 118);
  await page.mouse.click(player.x, player.y);
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");
  await expect(page.getByTestId("studio-why")).toBeVisible();
  await expect
    .poll(async () => (await ipcCalls(page, "engine_blame_value")).at(-1))
    .toMatchObject({ component: "Transform", field: "x" });
  // A drag with it moves nothing and picks no band of things: the player alone stays picked.
  await page.mouse.move(player.x, player.y);
  await page.mouse.down();
  await page.mouse.move(player.x + 300, player.y - 200, { steps: 6 });
  await page.mouse.up();
  expect(await ipcCalls(page, "engine_set")).toEqual([]);
  await expect(page.locator("[data-entity]")).toHaveCount(1);
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");
  // Move again: a press picks, as before.
  await tools.getByRole("button", { name: "Move", exact: true }).click();
  await expect(why).toHaveAttribute("aria-pressed", "false");
});

test("under the picture: the transport, the timeline's rows on one scale, and the dock line", async ({
  workbench: page,
}) => {
  await openGame(page, { keys: [{ action: "jump", player: 1, key: "Space" }] });
  const foot = page.locator("footer").filter({ has: page.getByRole("toolbar", { name: "Game" }) });
  const game = page.getByRole("toolbar", { name: "Game" });
  // The frame's transport: ⏮ ◀ ▶ ▶| loop 1×, then the clock. Resetting the game is in the
  // command search, not a button here.
  for (const name of ["From the start", "Step back", "Play", "Step"])
    await expect(game.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(game.getByRole("button", { name: "Reset", exact: true })).toHaveCount(0);
  // Loop stands before the speed, as the frame has it, with its words (pressed: loopButton.spec.ts).
  const loop = game.getByRole("button", { name: "Loop", exact: true });
  await expect(loop).toHaveAttribute("title", "Again from the start when the run ends");
  const speed = page.getByTestId("studio-speed");
  expect((await loop.boundingBox())!.x).toBeLessThan((await speed.boundingBox())!.x);
  // 36 from the line over it to the line under it, both lines in, as the frame's.
  const transport = (await game.locator("xpath=..").boundingBox())!;
  expect(transport.y + transport.height - (await foot.boundingBox())!.y).toBe(36);
  // The dock line is 29 with the line over it.
  const dockLine = (await page.getByRole("list", { name: "Checks" }).locator("xpath=..").boundingBox())!;
  expect(dockLine.height).toBe(29);
  await expect(page.getByLabel("Step counter")).toContainText("0:00.0 of 0:10.0 · step 0");
  // The rows, by name, in the frame's order; the moment on screen is one red line across them.
  // (The Step cost row's name carries what the step on screen took, as the frame's does.)
  for (const name of ["Timeline", "Input", "Events", "Step cost"])
    await expect(foot.getByText(new RegExp(`^${name}`)).first()).toBeVisible();
  // The edits are diamonds on the ruler, not a row.
  await expect(foot.getByText("Edits", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("slider", { name: "Moment of the game" })).toBeVisible();

  // Held keys are bars on the Input row, from the step they were held to the step they were let go.
  await page.evaluate(() => {
    window.__ipc.handlers.engine_input = () => [{ player: 0, action: "jump", from: 0, to: 30, value: 1 }];
  });
  await game.getByRole("button", { name: "Step", exact: true }).click();
  const bar = foot.locator('[data-action="jump"]');
  await expect(bar).toHaveAttribute("title", "jump · 0:00.0 – 0:00.5");
  const rail = (await page.getByRole("slider", { name: "Moment of the game" }).boundingBox())!;
  const held = (await bar.boundingBox())!;
  expect(Math.abs(held.x - rail.x)).toBeLessThan(1.5);
  expect(Math.abs(held.width - (30 / 600) * rail.width)).toBeLessThan(1.5);

  // The dock line: what the game said, its checks.
  await expect(foot.getByRole("button", { name: "Output" })).toBeVisible();
  await expect(foot.getByRole("list", { name: "Checks" }).getByRole("button", { name: "No problems" })).toHaveText(
    "Problems",
  );
  // At its right, the engine's own line, then what the last step took, the draws and the things.
  await expect(page.getByTestId("studio-engine-line")).toHaveText(`engine ${PINNED_RELEASE} · same on every machine`);
  // Seven tabs and the counts beside it at 1442: the line is said whole, with room to spare.
  const room = await page.getByTestId("studio-engine-line").evaluate((line) => {
    const words = document.createRange();
    words.selectNodeContents(line);
    return {
      cut: line.scrollWidth > line.clientWidth,
      spare: line.getBoundingClientRect().left - line.parentElement!.getBoundingClientRect().left,
      words: words.getBoundingClientRect().width,
    };
  });
  expect(room.cut).toBe(false);
  // The release's number is in the line, and its digits are not all one width (r195 is half a pixel wider than r191).
  expect(room.spare).toBeGreaterThanOrEqual(14);
  // And in Chinese.
  const setLocale = (locale: string) =>
    page.evaluate(async (to) => {
      const path = "/src/platform/i18n.ts";
      await (await import(/* @vite-ignore */ path)).setLocale(to);
    }, locale);
  await setLocale("zh");
  const line = page.getByTestId("studio-engine-line");
  await expect(line).toHaveText(`引擎 ${PINNED_RELEASE} · 在每台机器上都一样`);
  expect(await line.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
  await setLocale("en");
  await expect(line).toHaveText(`engine ${PINNED_RELEASE} · same on every machine`);
  // The frame's measures at 1442 (frame.js `timeline`, frame.css `.vx-tp`, `.vx-dt`), so none drifts.
  const drawn = await page.evaluate(() => {
    const x = (el: Element) => Math.round(el.getBoundingClientRect().left * 10) / 10;
    const all = (query: string) => [...document.querySelectorAll(query)];
    const clock = document.querySelector('[aria-label="Step counter"]')!;
    const mark = all('[data-row="time"] [aria-hidden="true"] > span')[1]!;
    const lines = document.querySelector("[data-grid]")!.getBoundingClientRect();
    const rows = document.querySelector("[data-grid]")!.parentElement!.getBoundingClientRect();
    const output = [...document.querySelectorAll("button")].find((b) => b.textContent === "Output")!;
    const cost = document.querySelector('[data-row="cost"] svg')!;
    return {
      // A line down the lanes at each second but the first, where the ruler writes it.
      lines: all("[data-grid] > i").map(x),
      marks: all('[data-row="time"] [aria-hidden="true"] > span').map(x),
      linesBox: [lines.top - rows.top, rows.bottom - lines.bottom, getComputedStyle(all("[data-grid] > i")[0]!).width],
      // A short tick each half second, and the run's end.
      ticks: all("[data-grid-ticks] > i").length,
      tick: getComputedStyle(all("[data-grid-ticks] > i")[0]!).height,
      mark: [
        getComputedStyle(mark).fontSize,
        getComputedStyle(mark).paddingLeft,
        getComputedStyle(mark, "::before").height,
      ],
      // The clock: the moment in 48 from 440.6, the rest 2 after it; the speed 27.56 wide before it.
      clock: [x(clock.children[0]!), clock.children[0]!.getBoundingClientRect().width, x(clock.children[1]!)],
      speed: document.querySelector('[data-testid="studio-speed"]')!.getBoundingClientRect().width,
      // Output is the tab in use while no panel is open.
      output: [getComputedStyle(output).fontWeight, x(output)],
      // The step's cost: its 4 ms line 12.5 down the row, "4 ms" 24 from the right in the interface's face.
      // The moment on screen: a red line from the ruler's top to the timeline's foot (frame.css `.vx-ph2`).
      now: (() => {
        const line = document.querySelector("[data-now] > i")!.getBoundingClientRect();
        const box = document.querySelector("[data-timeline]")!.getBoundingClientRect();
        return [line.top - box.top, box.bottom - line.bottom, line.width];
      })(),
      cost: [
        cost.querySelector("path")!.getAttribute("d")!.split("H")[0],
        +cost.querySelector("text")!.getAttribute("x")! - cost.getBoundingClientRect().width,
        getComputedStyle(cost.querySelector("text")!).fontFamily === getComputedStyle(output).fontFamily,
      ],
    };
  });
  expect(drawn.lines).toEqual(drawn.marks.slice(1));
  expect(drawn.lines).toHaveLength(9);
  expect(drawn.linesBox).toEqual([22, 0, "1px"]);
  expect([drawn.ticks, drawn.tick]).toEqual([11, "5px"]);
  expect(drawn.mark).toEqual(["10.5px", "5px", "10px"]);
  // The frame's speed is its "1×" in the window's tabular figures, 27.56 wide, so its clock is at 440.56
  // (frame.css .vx-tp, measured in the app's own fonts).
  expect(drawn.clock).toEqual([440.6, 48, 490.6]);
  expect(drawn.speed).toBeCloseTo(27.56, 1);
  expect(drawn.output).toEqual(["500", 261]);
  expect(drawn.cost).toEqual(["M0 12.5", -24, true]);
  expect(drawn.now).toEqual([0, 0, 1]);
  // The pointer off the transport: no button of it is drawn as pointed at.
  await page.mouse.move(4, 4);
  await shots(page, "window-foot");

  // The Profiler opens over the lanes, under the ruler, which stays to drag; the picture is shorter.
  const picture = page.getByRole("img", { name: "The game", exact: true });
  const before = (await page.getByTestId("studio-surface").locator("[data-stage]").boundingBox())!;
  const tab = foot.getByRole("button", { name: "Profiler", exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-expanded", "true");
  const panel = foot.getByRole("region", { name: "Profiler" });
  await expect(panel.getByTestId("studio-profiler")).toBeVisible();
  await expect(page.getByRole("slider", { name: "Moment of the game" })).toBeVisible();
  const ruler = (await page.getByRole("slider", { name: "Moment of the game" }).boundingBox())!;
  expect((await panel.boundingBox())!.y).toBeGreaterThanOrEqual(ruler.y + ruler.height - 1);
  const after = (await page.getByTestId("studio-surface").locator("[data-stage]").boundingBox())!;
  expect(after.height).toBeLessThan(before.height);
  await expect(picture).toBeVisible();
  await shots(page, "window-profiler");
  await panel.getByRole("button", { name: "Close the Profiler" }).click();
  await expect(panel).toHaveCount(0);
  await expect(tab).toHaveAttribute("aria-expanded", "false");
});

test("the left column: the things of the game over its assets", async ({ workbench: page }) => {
  // The column is open as the game opens, 248 wide, with no window title over its panes.
  await openGame(page, { stack: true });
  const column = page.locator('[data-toolwindow="studio.scene"]');
  await expect(column).toBeVisible();
  expect(Math.round((await column.boundingBox())!.width)).toBeGreaterThanOrEqual(246);
  await expect(column.locator("header")).toHaveCount(0);
  // The tree opens on the scene being worked in; what is in it is one level under it, by its names.
  const sceneRow = column.locator("[data-scene]");
  await expect(sceneRow).toHaveText("demo");
  const ground = column.getByRole("option", { name: "ground", exact: true });
  const under = async (el: typeof ground) => (await el.locator("svg").last().boundingBox())!.x;
  expect((await under(ground)) - (await sceneRow.locator("svg").last().boundingBox())!.x).toBeCloseTo(14, 0);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  const box = (await picture.boundingBox())!;
  const at = (x: number, y: number) => ({ x: box.x + (x / 960) * box.width, y: box.y + (1 - y / 540) * box.height });
  const things = page.getByRole("region", { name: "Things" });
  await expect(things.getByRole("tab", { name: "Things" })).toHaveAttribute("aria-selected", "true");
  const list = things.getByRole("listbox", { name: "Things" });
  await expect(list.getByRole("searchbox", { name: "Find a thing" })).toBeVisible();
  // A row a thing, 22 high; picked in the picture, its row is picked too, and the other way.
  const player = at(120, 118);
  await page.mouse.click(player.x, player.y);
  const row = list.locator('[data-thing="e3.0"]');
  await expect(row).toHaveAttribute("aria-selected", "true");
  expect((await row.boundingBox())!.height).toBe(22);
  const lamp = list.locator('[data-thing="e9.0"]');
  await lamp.click();
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e9.0");
  await expect(lamp).toHaveAttribute("aria-selected", "true");

  // Layers: the things drawn, by the layer they are drawn on, the front one first.
  await things.getByRole("tab", { name: "Layers" }).click();
  const layers = things.getByRole("listbox", { name: "Layers" });
  await expect(layers.locator("[data-layer]").first()).toHaveAttribute("data-layer", "9");
  await expect(layers.getByRole("group", { name: "Layer 1" }).locator('[data-thing="e9.0"]')).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await layers.locator('[data-thing="e3.0"]').click();
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");
  await things.getByRole("tab", { name: "Things" }).click();

  // The assets: the pictures, sounds and fonts in the game's folder, a tile each.
  await things.getByRole("tab", { name: "Assets" }).click();
  const assets = page.getByRole("region", { name: "Assets" });
  const tiles = assets.getByRole("option");
  await expect(tiles).toHaveCount(2);
  await expect(assets.locator('[data-asset="walker.png"] canvas')).toBeVisible();
  await expect(assets.locator('[data-asset="jump.ogg"]')).toContainText("jump.ogg");
  await assets.locator('[data-asset="walker.png"]').click();
  await expect(assets.locator('[data-asset="walker.png"]')).toHaveAttribute("aria-selected", "true");
  await shots(page, "window-left");
});

test("the game's saves: listed under the game, a value changed and a slot emptied by the engine", async ({
  workbench: page,
}) => {
  await openGame(page);
  const tab = page.getByRole("button", { name: "Saves", exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-expanded", "true");
  const saves = page.getByRole("region", { name: "Saves" });
  // Where they are kept is the engine's answer: nowhere on disk, for as long as the game is open.
  await expect(saves).toContainText(
    "Kept while the game is open. Starting it again goes back to the saves its recording declares.",
  );
  // The dock line says what was read, and when.
  await expect(page.getByText("2 slots · read with save.list at step 0")).toBeVisible();
  const profile = saves.getByRole("region", { name: "Save profile" });
  const settings = saves.getByRole("region", { name: "Save settings" });
  await expect(profile).toContainText("2 values");
  await expect(settings).toContainText("3 values");
  await expect(profile.getByRole("textbox", { name: "profile best" })).toHaveValue("12");
  // A list counts from 1, as the game's script counts it.
  await expect(settings.getByRole("textbox", { name: "settings keys[2]" })).toHaveValue("M");
  await expect(settings.getByRole("checkbox", { name: "settings loud" })).toHaveAttribute("aria-checked", "false");
  await shots(page, "saves");

  // A value changed is the whole slot sent back, the rest as it was; the field shows the engine's answer, marked.
  const best = profile.getByRole("textbox", { name: "profile best" });
  await best.fill("many");
  await best.press("Enter");
  await expect(best).toHaveValue("12");
  await best.fill("20");
  await best.press("Enter");
  await expect
    .poll(() => ipcCalls(page, "engine_save_set").then((c) => c.at(-1)))
    .toEqual({ slot: "profile", data: '{"best":20,"launches":3}' });
  expect(await ipcCalls(page, "engine_save_set")).toHaveLength(1);
  await expect(best).toHaveValue("20");
  await expect(profile.locator("[data-changed]")).toHaveCount(1);
  await expect(page.getByText('save.set("profile") · best is 20 · written now; not in the recording')).toBeVisible();
  await settings.getByRole("checkbox", { name: "settings loud" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_save_set").then((c) => c.at(-1)))
    .toEqual({ slot: "settings", data: '{"keys":["Space","M"],"loud":true}' });
  await expect(settings.getByRole("checkbox", { name: "settings loud" })).toHaveAttribute("aria-checked", "true");
  await shots(page, "saves-changed");

  // Clear empties the slot in the engine; the card says what the game now reads, and Undo has the engine write it back.
  await settings.getByRole("button", { name: "Clear" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_save_set").then((c) => c.at(-1)))
    .toEqual({ slot: "settings", data: null });
  await expect(settings).toContainText('Empty. The game\'s save.get("settings") gets nil.');
  await expect(settings).toContainText("empty");
  await expect(page.getByText("settings emptied · Undo puts it back")).toBeVisible();
  await shots(page, "saves-cleared");
  await settings.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_save_set").then((c) => c.at(-1)))
    .toEqual({ slot: "settings", data: '{"keys":["Space","M"],"loud":true}' });
  await expect(settings.getByRole("textbox", { name: "settings keys[1]" })).toHaveValue("Space");

  await tab.click();
  await expect(saves).toHaveCount(0);
});

test("a new scene from the Things pane opens at its start; a new script opens in Code, and a taken name is said", async ({
  workbench: page,
}) => {
  await openGame(page);
  // A game of one scene has no scene menu yet; the Things pane's + adds one.
  await expect(page.getByTestId("studio-scene")).toHaveCount(0);
  await expect(page.getByTestId("studio-things")).not.toHaveText("0");
  const add = page.getByRole("button", { name: "Add a thing", exact: true });
  await add.click();
  // One menu: a new thing as Add a Thing offers it, then a scene and a script.
  const offered = page.getByRole("menu");
  await expect(offered.getByText("In demo", { exact: true })).toBeVisible();
  await expect(offered.getByText("In the game", { exact: true })).toBeVisible();
  await expect(offered.getByRole("menuitem", { name: /^An empty thing/ })).toBeVisible();
  await expect(offered.getByRole("menuitem", { name: "New script…" })).toBeVisible();
  // The frame's + menu: 3 px left of the + and 2 px under it, words 12 px, heads 11; the dock says
  // where + adds while it is open.
  const probe = await page.evaluate(() => {
    const menu = document.querySelector('[role="menu"]')!;
    const pop = menu.parentElement!;
    const plus = document.querySelector('[data-testid="studio-add"]')!.getBoundingClientRect();
    const box = pop.getBoundingClientRect();
    const item = menu.querySelector('[role="menuitem"]')!;
    return {
      // A key cap and the mark of a list that opens both end 8 inside the row.
      ends: [...menu.querySelectorAll('[role="menuitem"]')].slice(0, 3).map((row) => {
        const shown = [...row.children].filter((part) => part.getBoundingClientRect().width > 0);
        return box.right - shown.at(-1)!.getBoundingClientRect().right;
      }),
      dx: plus.left - box.left,
      w: box.width,
      font: getComputedStyle(item).fontSize,
    };
  });
  expect([probe.dx, probe.w, probe.font]).toEqual([3, 248, "12px"]);
  expect(probe.ends).toEqual([13, 13, 13]);
  await expect.poll(() => offered.evaluate((m) => m.parentElement!.getBoundingClientRect().top)).toBe(67);
  await expect(page.getByTestId("studio-add-say")).toHaveText("+ adds to demo, or to the game");
  await shots(page, "add-menu");
  await offered.getByRole("menuitem", { name: "New scene…" }).click();
  // The name card says, before anything is written, what a name makes, and waits while it will not do.
  const card = page.getByRole("dialog", { name: "A new scene" });
  const field = card.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  const make = card.getByRole("button", { name: /^Make / });
  await expect(card).toContainText("A name, please.");
  // Nothing to take back yet: the foot's hint waits for a name that will do.
  await expect(card).not.toContainText("takes it back");
  await expect(make).toBeDisabled();
  await field.fill("Level 2");
  await expect(card).toContainText("A name is lowercase letters, digits and _.");
  await expect(make).toBeDisabled();
  await field.fill("level_2");
  await expect(card).toContainText("Makes level_2.toml and adds it to the game's scenes.");
  // It starts as the engine's stub unless the other start is picked (newStarts.spec.ts), and the
  // foot says one undo takes it back.
  const starts = card.getByRole("group", { name: "How it starts" });
  await expect(starts.getByRole("button")).toHaveText(["Empty", "A copy of demo"]);
  await expect(starts.getByRole("button", { name: "Empty" })).toHaveAttribute("aria-pressed", "true");
  await expect(card).toContainText("⌘Ztakes it back");
  await expect(make).toHaveText("Make level_2.toml");
  await shots(page, "new-scene");
  await make.click();
  await expect(card).toHaveCount(0);
  await expect
    .poll(() => ipcCalls(page, "engine_add").then((c) => c.at(-1)))
    .toEqual({ adding: "scene", name: "level_2", from: null, empty: null });
  // The game is loaded again for the engine to take the file, and the new scene opened at its start.
  expect(await ipcCalls(page, "engine_reset")).toHaveLength(1);
  await expect.poll(() => ipcCalls(page, "engine_scene").then((c) => c.at(-1))).toEqual({ name: "level_2.toml" });
  const scene = page.getByTestId("studio-scene");
  await expect(scene).toHaveText("level_2");
  await expect(page.getByTestId("studio-things")).toHaveText("0");
  // The scene menu lists both, and ends with New scene.
  await scene.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitemcheckbox")).toHaveText([/^demo/, /^level_2/]);
  await expect(menu.getByRole("menuitem", { name: "New scene…" })).toBeVisible();
  await shots(page, "new-scene-menu");

  // A name the game has: the card says so and waits; Esc goes back, and nothing was asked of the door.
  await menu.getByRole("menuitem", { name: "New scene…" }).click();
  await field.fill("level_2");
  await expect(card).toContainText("level_2.toml is already in the game.");
  await expect(make).toBeDisabled();
  await shots(page, "new-scene-taken");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  expect(await ipcCalls(page, "engine_add")).toHaveLength(1);

  // A script: the card says where it runs; ↵ makes it, the game runs it from the step it stood
  // at, and the window stays in the Game layout the person was in.
  await add.click();
  await page.getByRole("menu").getByRole("menuitem", { name: "New script…" }).click();
  const named = page.getByRole("dialog", { name: "A new script" });
  await named.getByRole("textbox", { name: "Name" }).fill("enemy");
  await expect(named).toContainText(
    "Makes enemy.luau and adds it to the game's scripts. It runs every step, after demo.luau.",
  );
  await expect(named.getByRole("group", { name: "How it starts" }).getByRole("button")).toHaveText([
    "With step and on_scene",
    "Empty",
  ]);
  await shots(page, "new-script-card");
  await named.getByRole("textbox", { name: "Name" }).press("Enter");
  await expect
    .poll(() => ipcCalls(page, "engine_add").then((c) => c.at(-1)))
    .toEqual({ adding: "script", name: "enemy", from: null, empty: null });
  await expect(named).toHaveCount(0);
  await expect.poll(() => ipcCalls(page, "engine_switch").then((c) => c.length)).toBe(1);
  expect(await ipcCalls(page, "engine_reset")).toHaveLength(1);
  await expect(page.getByRole("tab", { name: "Game", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "enemy.luau" })).toHaveCount(0);
  await shots(page, "new-script");

  // One step each: undo has the engine take the script back, then the scene, and the rail says so.
  const step = (id: string) =>
    page.evaluate(async (id) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id);
    }, id);
  // ⌘Z takes the script back as one step (in Code it is held in walkBreaks.spec.ts).
  await step("studio.step.undo");
  await expect.poll(() => ipcCalls(page, "engine_trial_undo").then((c) => c.length)).toBe(1);
  await expect.poll(() => ipcCalls(page, "engine_reset").then((c) => c.length)).toBe(2);
  await shots(page, "new-script-undone");
  await step("studio.step.undo");
  await expect.poll(() => ipcCalls(page, "engine_trial_undo").then((c) => c.length)).toBe(2);
  const rail = page.getByRole("group", { name: "Time and changes" });
  await expect(rail).toContainText("Undone: Add level_2.toml to the game");
  // A game of one scene again: the scene beside its name goes.
  await step("studio.layout.studio");
  await expect(page.getByTestId("studio-scene")).toHaveCount(0);
  await expect(page.getByTestId("studio-things")).not.toHaveText("0");
  await shots(page, "new-scene-undone");
  // And redo adds it again.
  await step("studio.step.redo");
  await page.getByTestId("studio-scene").click();
  await expect(page.getByRole("menu").getByRole("menuitemcheckbox")).toHaveText([/^demo/, /^level_2/]);
  await page.keyboard.press("Escape");
});

test("once the person has typed in a new script, ⌘Z is the text's, not the game's", async ({ workbench: page }) => {
  await openGame(page);
  // Made from Code, the new script opens in front there.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.layout.code");
    await executeAction("studio.script.new", "wind");
  });
  await expect(page.getByRole("tab", { name: "wind.luau" })).toHaveAttribute("aria-selected", "true");
  const editor = page.locator(".cm-content").filter({ visible: true }).first();
  await expect(editor).toBeFocused();
  await page.keyboard.type("x");
  await trackInputActions(page, ["studio.step.undo"]);
  // The first undoes the typing; the second has the typing to redo, so it is still the text's.
  await page.keyboard.press("Meta+z");
  await page.keyboard.press("Meta+z");
  await expect(editor).not.toContainText("x--");
  await inputHandled(page);
  expect(await ipcCalls(page, "engine_trial_undo")).toHaveLength(0);
  await expect(page.getByRole("tab", { name: "wind.luau" })).toHaveCount(1);
});
