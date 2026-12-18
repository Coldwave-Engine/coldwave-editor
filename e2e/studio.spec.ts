import { inputHandled, trackInputActions } from "./steadyFixture";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test, visibleToolWindows } from "./fixtures";
import {
  detectStudioProject,
  saveStudioFile,
  stubStudioEngine,
  type StudioEngineOptions,
  testLineSettled,
} from "./studioFixture";

test.setTimeout(60_000);

/** `panels: false` leaves the surface as it opens: the game, and the column beside it, nothing else docked. */
async function openGame(page: Page, options?: StudioEngineOptions & { panels?: boolean }) {
  await stubDesktop(page);
  await stubStudioEngine(page, options);
  await detectStudioProject(page);
  if (options?.panels === false || options?.game === false) return;
  // The classic panels, docked the way their actions (and a person's shortcut) dock them.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.showScene");
    await executeAction("studio.showInspector");
  });
}

const display = (page: Page) => page.getByRole("img", { name: "The game" });
const scene = (page: Page) => page.getByRole("listbox", { name: "Things" });
const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
/** Opens a part of the docked Inspector that is folded: at rest only the place and the game's own parts are open. */
async function openPart(page: Page, part: string) {
  const head = inspector(page).getByRole("button", { name: part, exact: true });
  if ((await head.getAttribute("aria-expanded")) === "false") await head.click();
}
const layout = (page: Page, name: string) =>
  page.getByRole("tablist", { name: "Views of the game" }).getByRole("tab", { name, exact: true });
/** Tool windows showing; the editor area's own section is not one. */
const toolWindows = async (page: Page) => (await visibleToolWindows(page)).filter((w) => w !== "Editor");
const mainToolbar = (page: Page) =>
  page
    .locator("header")
    .first()
    .getByRole("button")
    .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent));

async function pictureDrawn(page: Page, step: number) {
  await expect(display(page)).toHaveAttribute("data-step", String(step));
  await expect
    .poll(() =>
      display(page).evaluate((canvas: HTMLCanvasElement) => {
        // Drawn, not only sized: the middle of the real picture is not empty.
        const pixel = canvas.getContext("2d")!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
        return pixel[3] === 255 ? canvas.width : 0;
      }),
    )
    .toBe(960);
}

test("a Coldwave project opens as one surface with the game started", async ({ workbench: page }) => {
  await openGame(page, { panels: false });
  await expect(layout(page, "Game")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("studio-surface")).toBeVisible();
  // At the game's left its things over its assets; at its right one column, the Inspector
  // over the conversation; nothing else until it is asked for; the game is not a tab among editors.
  await expect.poll(() => toolWindows(page)).toEqual(["Scene", "Inspector", "Conversation"]);
  await expect(page.getByRole("tab", { name: "Display", exact: true })).toHaveCount(0);
  await pictureDrawn(page, 0);
  expect(await ipcCalls(page, "engine_start")).toHaveLength(1);
  expect(await ipcCalls(page, "engine_capture")).not.toHaveLength(0);
  // The run, build and version control widgets of the language tools are out of the game's header.
  await expect(page.getByRole("button", { name: /Run Widget|Edit Configurations|Current File/ })).toHaveCount(0);
  await expect(
    page
      .locator("header")
      .first()
      .getByRole("button", { name: /Version Control/ }),
  ).toHaveCount(0);

  // The classic panels dock when asked: the list of things at the left, in plain names.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.showScene");
  });
  await expect
    .poll(() => toolWindows(page).then((names) => [...names].sort()))
    .toEqual(["Conversation", "Inspector", "Scene"]);
  // The header is the game's: no settings gear stands alone at its right (Settings is in the menus and the action search).
  await expect(page.getByRole("button", { name: "IDE and Project Settings" })).toHaveCount(0);
  // Under twelve things, one list in the kinds' order (pictures, texts, shapes, then what draws
  // nothing), each thing the scene names by that name as it is written.
  await expect(scene(page).getByRole("option")).toHaveText([
    "walker",
    "score",
    "ground",
    "platform",
    "player",
    "note_1",
    "note_2",
    // A nameless thing that draws nothing, all of its kind, is called by its kind.
    "Unseen",
  ]);
  // Engine ids and part names are not shown.
  await expect(scene(page)).not.toContainText("e3.0");
  await expect(scene(page)).not.toContainText("Transform");
});

test("selecting an entity fills the Inspector and an edit is sent with its type", async ({ workbench: page }) => {
  await openGame(page);
  await scene(page)
    .getByRole("option", { name: /player/i })
    .click();
  const panel = inspector(page);
  await expect(panel.getByRole("region", { name: "Transform" })).toBeVisible();
  await expect(panel.getByRole("textbox", { name: "Transform x" })).toHaveValue("120.0");
  await expect(panel.getByRole("textbox", { name: "Player vy" })).toHaveValue("-0.5");
  await expect(panel.getByRole("checkbox", { name: "Player grounded" })).toBeChecked();
  // A colour the game declares in its own component gets the swatch, by the engine's role.
  await expect(panel.getByRole("textbox", { name: "Player trail", exact: true })).toHaveValue("#ff8800");
  await expect(panel.getByLabel("Player trail colour")).toHaveValue("#ff8800");
  // The outline in the Display sits on the selected entity.
  await expect(page.locator('[data-entity="e3.0"]')).toBeVisible();

  const captures = (await ipcCalls(page, "engine_capture")).length;
  const x = panel.getByRole("textbox", { name: "Transform x" });
  await x.fill("260.5");
  await x.press("Enter");
  await expect
    .poll(() => ipcCalls(page, "engine_set"))
    .toEqual([{ entity: "e3.0", component: "Transform", field: "x", value: { kind: "number", value: 260.5 } }]);
  await expect(x).toHaveValue("260.5");
  // A paused game is drawn again after the write.
  await expect.poll(async () => (await ipcCalls(page, "engine_capture")).length).toBeGreaterThan(captures);

  await openPart(page, "Rect");
  const layer = panel.getByRole("textbox", { name: "Rect layer" });
  await layer.fill("3");
  await layer.press("Enter");
  await expect
    .poll(async () => (await ipcCalls(page, "engine_set")).at(-1))
    .toEqual({
      entity: "e3.0",
      component: "Rect",
      field: "layer",
      value: { kind: "int", value: 3 },
    });
  // A fraction in a whole-number field is refused here, before the engine sees it.
  await layer.fill("1.5");
  await layer.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText("Enter a whole number");
  expect(await ipcCalls(page, "engine_set")).toHaveLength(2);
  await layer.fill("3");
  await layer.press("Enter");
  await expect(panel.getByRole("alert")).toHaveCount(0);

  await panel.getByRole("checkbox", { name: "Player grounded" }).click();
  await expect
    .poll(async () => (await ipcCalls(page, "engine_set")).at(-1))
    .toEqual({
      entity: "e3.0",
      component: "Player",
      field: "grounded",
      value: { kind: "bool", value: false },
    });

  // The engine's own refusal stays next to the field, with its code.
  const width = panel.getByRole("textbox", { name: "Rect w" });
  await width.fill("-4");
  await width.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText("E0416: Rect.w must not be negative");
});

test("one edit is one write: Enter and the blur that follows it in the same moment send the value once", async ({
  workbench: page,
}) => {
  await openGame(page);
  await scene(page)
    .getByRole("option", { name: /player/i })
    .click();
  const x = inspector(page).getByRole("textbox", { name: "Transform x" });
  await expect(x).toHaveValue("120.0");
  await x.fill("260.5");
  await trackInputActions(page, ["studio.setField"]);
  // The race, played on purpose: Enter commits, and the field is left in the same task,
  // before the field is drawn again (as a busy machine can deliver them).
  await x.evaluate((input: HTMLInputElement) => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    input.blur();
  });
  await expect
    .poll(() => ipcCalls(page, "engine_set"))
    .toEqual([{ entity: "e3.0", component: "Transform", field: "x", value: { kind: "number", value: 260.5 } }]);
  await inputHandled(page);
  // And the other order: left, then Enter on it again.
  await x.fill("270");
  await x.evaluate((input: HTMLInputElement) => {
    input.blur();
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await expect.poll(async () => (await ipcCalls(page, "engine_set")).length).toBe(2);
  await inputHandled(page);
  expect((await ipcCalls(page, "engine_set")).map((c) => (c as { value: { value: number } }).value.value)).toEqual([
    260.5, 270,
  ]);
});

test("colours edit as hex, text as text, and a number is dragged by its label", async ({ workbench: page }) => {
  await openGame(page);
  await scene(page).getByRole("option", { name: /score/i }).click();
  const panel = inspector(page);
  // No engine type names in the default view.
  await expect(panel.getByRole("region", { name: "Text" })).toBeVisible();
  await openPart(page, "Text");
  await expect(panel).not.toContainText(/\b(f32|i32|str|bool)\b/);

  const colour = panel.getByRole("textbox", { name: "Text color", exact: true });
  await expect(colour).toHaveValue("#d9b98a");
  await colour.fill("#f2364b");
  await colour.press("Enter");
  await expect
    .poll(async () => (await ipcCalls(page, "engine_set")).at(-1))
    .toEqual({ entity: "e7.0", component: "Text", field: "color", value: { kind: "int", value: 15873611 } });
  await colour.fill("crimson");
  await colour.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText("Enter a colour like #f2364b");
  await colour.press("Escape");

  const text = panel.getByRole("textbox", { name: "Text text" });
  await expect(text).toHaveValue("Notes 0");
  await text.fill("Notes 3");
  await text.press("Enter");
  await expect
    .poll(async () => (await ipcCalls(page, "engine_set")).at(-1))
    .toEqual({ entity: "e7.0", component: "Text", field: "text", value: { kind: "text", value: "Notes 3" } });

  // Dragging the label of a whole-number field moves it one every four pixels.
  const label = panel.getByRole("region", { name: "Text" }).getByText("Size", { exact: true });
  const at = (await label.boundingBox())!;
  await page.mouse.move(at.x + 4, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + 4 + 12, at.y + at.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect(panel.getByRole("textbox", { name: "Text size" })).toHaveValue("5");
  expect((await ipcCalls(page, "engine_set")).at(-1)).toEqual({
    entity: "e7.0",
    component: "Text",
    field: "size",
    value: { kind: "int", value: 5 },
  });
});

test("clicking the picture selects the entity drawn there", async ({ workbench: page }) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  const box = (await display(page).boundingBox())!;
  // The player: centre (120, 118) in game units, y up, on a 960 by 540 picture.
  await page.mouse.click(box.x + (120 / 960) * box.width, box.y + (1 - 118 / 540) * box.height);
  await expect(scene(page).getByRole("option", { name: /player/i })).toHaveAttribute("aria-selected", "true");
  await expect(inspector(page).getByRole("textbox", { name: "Transform y" })).toHaveValue("118.0");
  // Empty sky clears the selection.
  await page.mouse.click(box.x + 0.5 * box.width, box.y + 0.1 * box.height);
  await expect(scene(page).getByRole("option", { selected: true })).toHaveCount(0);
});

test("play, pause, step and reset drive the engine and its pictures are drawn", async ({ workbench: page }) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Step", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_step")).toEqual([{ steps: 1 }]);
  await pictureDrawn(page, 1);
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "1");

  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  expect((await ipcCalls(page, "engine_play"))[0]).toMatchObject({ fps: 60 });
  await expect(game.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(game.getByRole("button", { name: "Step", exact: true })).toBeDisabled();
  for (const step of [40, 80, 120]) {
    await page.evaluate((step) => window.__studio.frame(step), step);
    await pictureDrawn(page, step);
  }
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "120");
  await expect(page.getByLabel("Step counter")).toContainText("0:02.0");

  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_pause")).toHaveLength(1);
  await expect(game.getByRole("button", { name: "Play", exact: true })).toBeVisible();

  // Resetting is in the command search (the transport is the frame's, with no Reset button).
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.reset");
  });
  await expect.poll(() => ipcCalls(page, "engine_reset")).toHaveLength(1);
  await pictureDrawn(page, 0);
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "0");

  // A game that stops by itself says why and is paused again.
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect(game.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.evaluate(() => window.__studio.stop("E0302 demo.luau line 9: attempt to index nil"));
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  await expect(stop.getByRole("heading")).toHaveText("The game stopped");
  await expect(stop).toContainText("E0302 demo.luau line 9: attempt to index nil");
  await expect(game.getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("the Inspector and the outline follow the playing game, but not over text being typed", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await scene(page)
    .getByRole("option", { name: /player/i })
    .click();
  const x = inspector(page).getByRole("textbox", { name: "Transform x" });
  const y = inspector(page).getByRole("textbox", { name: "Transform y" });
  await expect(x).toHaveValue("120.0");
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  // No rate is claimed before a second of pictures has been counted.
  await expect(page.locator('[data-check="rate"]')).toHaveCount(0);
  const outline = page.locator('[data-entity="e3.0"]');
  const left = () => outline.evaluate((el: HTMLElement) => el.style.left);

  await page.evaluate(() => window.__studio.frame(40));
  await expect(x).toHaveValue("200.0");
  await expect(outline).toBeVisible();
  const at40 = await left();

  // A field being typed into keeps its text; the others go on following the game. The next
  // picture is sent once the field holds the typing, not after a while.
  await x.fill("777");
  await expect(x).toBeFocused();
  await expect(x).toHaveAttribute("data-studio-keys", "true");
  // The conversation coming up beside the game by itself (late, on a busy machine) leaves the
  // field being typed in alone: it keeps the keyboard and its text.
  await page.evaluate(async () => {
    const path = "/src/features/studio/focus.ts";
    (await import(/* @vite-ignore */ path)).keepKeysWithGame();
  });
  await expect(x).toBeFocused();
  await page.evaluate(() => window.__studio.frame(80));
  await expect(y).toHaveValue("162.0");
  await expect(x).toHaveValue("777");
  await expect.poll(left).not.toBe(at40);
  await x.press("Escape");
  await expect(x).toHaveValue("360.0");

  // With nothing showing the thing's values (among the files, the Inspector closed) nothing
  // is read, and the outline does not pretend to follow.
  await layout(page, "Code").click();
  await page.evaluate(async () => {
    const path = "/src/workbench/contributions.ts";
    (await import(/* @vite-ignore */ path)).toolWindowService().hide("studio.inspector");
  });
  await expect(outline).toHaveCount(0);
  const reads = (await ipcCalls(page, "engine_entity")).filter((c) => c.entity === "e3.0").length;
  await page.evaluate(() => window.__studio.frame(120));
  await pictureDrawn(page, 120);
  await expect.poll(() => ipcCalls(page, "engine_entities_paged").then((c) => c.length)).toBeGreaterThan(2);
  expect((await ipcCalls(page, "engine_entity")).filter((c) => c.entity === "e3.0")).toHaveLength(reads);
});

test("keyboard play sends the game's inputs while the picture has the keyboard", async ({ workbench: page }) => {
  await openGame(page, {
    keys: [
      { action: "move", player: 0, negative: "S", positive: "W" },
      { action: "jump", player: 0, key: "Space" },
    ],
  });
  await pictureDrawn(page, 0);
  const inputs = () => ipcCalls(page, "engine_set_input");
  // Keys typed anywhere else are not the game's.
  await scene(page)
    .getByRole("option", { name: /player/i })
    .click();
  const x = inspector(page).getByRole("textbox", { name: "Transform x" });
  await x.focus();
  await page.keyboard.press("KeyW");
  await x.press("Escape");
  expect(await inputs()).toEqual([]);

  const hint = page.getByTestId("studio-hint");
  await expect(hint).toContainText("Click to play · Esc gives the keys back");
  // Under it, which key does what: the action, then its keys as the project names them.
  const map = hint.getByTestId("studio-keys");
  await expect(map).toHaveText(["move", "S / W", "jump", "Space"].join(""));
  const shots = process.env.STUDIO_SHOTS;
  if (shots) await testLineSettled(page);
  for (const theme of shots ? (["dark", "light"] as const) : []) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await page.getByLabel("The game: focus it to play with the keyboard").hover();
    await page.screenshot({ path: `${shots}/key-map-${theme}.png`, animations: "disabled" });
  }
  // A paused game is not reading keys (its tools' letters are the tools'): it plays.
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.getByLabel("The game: focus it to play with the keyboard").focus();
  await expect(page.locator("[data-keyboard]")).toHaveCount(1);
  await expect(hint).toHaveText("Keys go to the game · Esc gives them back");
  await expect(map).toHaveCount(0);
  await page.keyboard.down("KeyW");
  await expect.poll(inputs).toEqual([{ player: 0, action: "move", value: 1 }]);
  await page.keyboard.down("KeyS");
  await expect.poll(inputs).toHaveLength(2);
  expect((await inputs())[1]).toEqual({ player: 0, action: "move", value: 0 });
  await page.keyboard.up("KeyS");
  await page.keyboard.down("Space");
  await expect.poll(inputs).toHaveLength(4);
  // The click that gave the game the keyboard also picked what was under it: Escape lets go
  // of the pick first, and then gives the keyboard back, with every held key let go.
  // (The player is still picked, though a playing game draws no outline for it.)
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-keyboard]")).toHaveCount(0);
  await expect.poll(inputs).toHaveLength(6);
  expect((await inputs()).slice(4)).toEqual([
    { player: 0, action: "move", value: 0 },
    { player: 0, action: "jump", value: 0 },
  ]);
  await page.keyboard.up("KeyW");
  await page.keyboard.up("Space");
  await page.keyboard.press("KeyW");
  expect(await inputs()).toHaveLength(6);

  // Clicking the picture gives it the keyboard too; leaving it lets go.
  await display(page).click();
  await expect(page.locator("[data-keyboard]")).toHaveCount(1);
  await page.keyboard.down("KeyW");
  await expect.poll(inputs).toHaveLength(7);
  await scene(page)
    .getByRole("option", { name: /ground/i })
    .click();
  await expect.poll(inputs).toHaveLength(8);
  expect((await inputs())[7]).toEqual({ player: 0, action: "move", value: 0 });
  await page.keyboard.up("KeyW");
});

test("two people play on one keyboard, and leaving the picture lets go of both", async ({ workbench: page }) => {
  await openGame(page, {
    keys: [
      { action: "move", player: 0, negative: "S", positive: "W" },
      { action: "move", player: 1, negative: "Down", positive: "Up" },
    ],
  });
  await pictureDrawn(page, 0);
  const inputs = () => ipcCalls(page, "engine_set_input");
  // A paused game is not reading keys (its tools' letters are the tools'): it plays.
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await display(page).click();
  await expect(page.locator("[data-keyboard]")).toHaveCount(1);
  await page.keyboard.down("KeyW");
  await page.keyboard.down("ArrowDown");
  await expect.poll(inputs).toEqual([
    { player: 0, action: "move", value: 1 },
    { player: 1, action: "move", value: -1 },
  ]);
  // The conversation coming up beside the game by itself (late, on a busy machine) reaches
  // for the focus and is given none: the keys stay held, and the game hears nothing.
  await page.evaluate(async () => {
    const path = "/src/features/studio/focus.ts";
    (await import(/* @vite-ignore */ path)).keepKeysWithGame();
  });
  const composer = page.locator('[data-toolwindow] textarea, [data-toolwindow] [contenteditable="true"]').first();
  await composer.evaluate((el: HTMLElement) => el.focus());
  await expect(page.getByLabel("The game: focus it to play with the keyboard")).toBeFocused();
  await expect(page.locator("[data-keyboard]")).toHaveCount(1);
  // One player changes direction while the other still holds.
  await page.keyboard.up("ArrowDown");
  await expect.poll(inputs).toEqual([
    { player: 0, action: "move", value: 1 },
    { player: 1, action: "move", value: -1 },
    { player: 1, action: "move", value: 0 },
  ]);
  await page.keyboard.down("ArrowUp");
  await expect.poll(inputs).toEqual([
    { player: 0, action: "move", value: 1 },
    { player: 1, action: "move", value: -1 },
    { player: 1, action: "move", value: 0 },
    { player: 1, action: "move", value: 1 },
  ]);
  // The picture loses the focus with a key of each player down: both paddles rest.
  await scene(page)
    .getByRole("option", { name: /ground/i })
    .click();
  await expect.poll(inputs).toHaveLength(6);
  expect((await inputs()).slice(4)).toEqual([
    { player: 0, action: "move", value: 0 },
    { player: 1, action: "move", value: 0 },
  ]);
  await page.keyboard.up("KeyW");
  await page.keyboard.up("ArrowUp");
  expect(await inputs()).toHaveLength(6);
});

test("the timeline's ruler row holds only time, change marks and kept moments: the sounds asked for are not drawn on it", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    window.__studio.sounds = [
      { step: 30, request: "play", name: "sounds/hit.wav" },
      { step: 100, request: "play", name: "sounds/point.wav" },
    ];
  });
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(120));
  // The sounds are still read as the game asks for them (for the sound they make, and a lane to come)…
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/features/studio/store.ts";
        return (await import(/* @vite-ignore */ path)).useStudio.getState().sounds.length;
      }),
    )
    .toBe(2);
  // …and the ruler row draws none of them: only the seconds, the change marks and the kept moments.
  const ruler = page.locator('[data-row="time"]');
  await expect(ruler.locator("[data-sound]")).toHaveCount(0);
  await expect(
    ruler
      .getByRole("group", { name: "Time and changes" })
      .locator("i:not([data-who]):not([data-trial]):not([data-stop])"),
  ).toHaveCount(0);
});

test("the playing game is heard from its own sound files, and Sound off keeps it quiet", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    const w = window as unknown as { __heard: string[] };
    w.__heard = [];
    // A sound file is a short WAV of silence; what is started is told apart by its length.
    window.__ipc.handlers.engine_sound = ({ name }) => {
      const samples = String(name).includes("hit") ? 800 : 1600;
      const bytes = new DataView(new ArrayBuffer(44 + samples * 2));
      const text = (at: number, word: string) => [...word].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)));
      text(0, "RIFF");
      bytes.setUint32(4, 36 + samples * 2, true);
      text(8, "WAVEfmt ");
      bytes.setUint32(16, 16, true);
      bytes.setUint16(20, 1, true);
      bytes.setUint16(22, 1, true);
      bytes.setUint32(24, 8000, true);
      bytes.setUint32(28, 16000, true);
      bytes.setUint16(32, 2, true);
      bytes.setUint16(34, 16, true);
      text(36, "data");
      bytes.setUint32(40, samples * 2, true);
      const raw = String.fromCharCode(...new Uint8Array(bytes.buffer));
      return `data:audio/wav;base64,${btoa(raw)}`;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      w.__heard.push((this.buffer?.duration ?? 0) < 0.15 ? "hit" : "point");
      return start.apply(this, args);
    };
    window.__studio.sounds = [
      { step: 30, request: "play", name: "sounds/hit.wav" },
      { step: 100, request: "play", name: "sounds/point.wav" },
    ];
  });
  const heard = () => page.evaluate(() => (window as unknown as { __heard: string[] }).__heard);
  // Hearing the game is an action (Hear the game, in the command search): the bar draws no speaker.
  await expect(page.getByRole("button", { name: "Mute", exact: true })).toHaveCount(0);
  const hearing = () =>
    page.evaluate(async () => {
      const path = "/src/features/studio/sound.ts";
      return (await import(/* @vite-ignore */ path)).useHearing.getState().on as boolean;
    });
  const toggle = () =>
    page.evaluate(async () => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction("studio.sound.toggle");
    });
  expect(await hearing()).toBe(true);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(40));
  await expect.poll(heard).toEqual(["hit"]);
  expect(await ipcCalls(page, "engine_sound")).toEqual([{ name: "sounds/hit.wav" }]);
  // Off: the next request is not heard.
  await toggle();
  expect(await hearing()).toBe(false);
  const shots = process.env.STUDIO_SHOTS;
  if (shots) await testLineSettled(page);
  for (const theme of shots ? (["dark", "light"] as const) : []) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await page.screenshot({ path: `${shots}/sound-off-${theme}.png`, animations: "disabled" });
  }
  await page.evaluate(() => window.__studio.frame(120));
  await expect.poll(() => ipcCalls(page, "engine_audio").then((c) => c.length)).toBeGreaterThan(3);
  expect(await heard()).toEqual(["hit"]);
  await toggle();
  expect(await hearing()).toBe(true);
});

test("the playing game has the pointer while it has the keys: where it is, and its button", async ({
  workbench: page,
}) => {
  await openGame(page, {
    keys: [{ action: "fire", player: 0, key: "MouseLeft" }],
    pointer: { player: 0, x: "aim_x", y: "aim_y" },
  });
  await pictureDrawn(page, 0);
  const inputs = () => ipcCalls(page, "engine_set_input");
  const picture = page.getByLabel("The game: focus it to play with the keyboard");
  // The key map says where the pointer goes.
  await picture.hover();
  await expect(page.getByTestId("studio-keys")).toHaveText(
    ["fire", "MouseLeft", "aim_x aim_y", "where the pointer is"].join(""),
  );
  // A paused game: a press picks, and nothing goes to the game.
  const box = (await picture.boundingBox())!;
  await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
  expect(await inputs()).toEqual([]);
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await picture.focus();
  await expect(page.locator("[data-keyboard]")).toHaveCount(1);
  // The middle of the picture is 0 on both; three quarters across is 0.5, and a quarter down 0.5 up.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(inputs).toEqual([
    { player: 0, action: "aim_x", value: 0 },
    { player: 0, action: "aim_y", value: 0 },
  ]);
  await page.mouse.move(box.x + (box.width * 3) / 4, box.y + box.height / 4);
  await expect
    .poll(() => inputs().then((all) => all.slice(-2).map((i) => Math.round(Number(i.value) * 10) / 10)))
    .toEqual([0.5, 0.5]);
  const before = (await inputs()).length;
  await page.mouse.down();
  await expect
    .poll(() => inputs().then((all) => all.slice(before)))
    .toContainEqual({ player: 0, action: "fire", value: 1 });
  await page.mouse.up();
  await expect
    .poll(() => inputs().then((all) => all.slice(before)))
    .toContainEqual({ player: 0, action: "fire", value: 0 });
  // No thing was picked by those presses: the game had them.
  await expect(page.getByTestId("studio-card")).toHaveCount(0);
});

test("a gamepad plays the game while it has the keys: buttons and sticks by the engine's names", async ({
  workbench: page,
}) => {
  await openGame(page, {
    keys: [
      { action: "jump", player: 0, key: "PadA" },
      { action: "steer", player: 0, key: "PadLeftX" },
    ],
  });
  await pictureDrawn(page, 0);
  // The webview's pad: the standard layout, set by the test.
  await page.evaluate(() => {
    const w = window as unknown as { __pad: { buttons: { pressed: boolean }[]; axes: number[] } };
    w.__pad = { buttons: Array.from({ length: 17 }, () => ({ pressed: false })), axes: [0, 0, 0, 0] };
    Object.defineProperty(navigator, "getGamepads", {
      value: () => [{ ...w.__pad, connected: true, mapping: "standard" }],
    });
  });
  const pad = (button: boolean, stick: number) =>
    page.evaluate(
      ([button, stick]) => {
        const w = window as unknown as { __pad: { buttons: { pressed: boolean }[]; axes: number[] } };
        w.__pad.buttons[0]!.pressed = button as boolean;
        w.__pad.axes[0] = stick as number;
      },
      [button, stick],
    );
  const inputs = () => ipcCalls(page, "engine_set_input");
  await pad(true, 1);
  // The pad loop is installed only while the game owns the keyboard.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = "/src/features/studio/store.ts";
        return (await import(/* @vite-ignore */ path)).useStudio.getState().keyboard;
      }),
    )
    .toBe(false);
  expect(await inputs()).toEqual([]);
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await page.getByLabel("The game: focus it to play with the keyboard").focus();
  await expect.poll(inputs).toEqual(
    expect.arrayContaining([
      { player: 0, action: "jump", value: 1 },
      { player: 0, action: "steer", value: 1 },
    ]),
  );
  // A stick inside the engine's dead centre is at rest; past it, the rest of its travel.
  await pad(false, -0.1);
  await expect
    .poll(() => inputs().then((all) => all.slice(-2)))
    .toEqual(
      expect.arrayContaining([
        { player: 0, action: "jump", value: 0 },
        { player: 0, action: "steer", value: 0 },
      ]),
    );
  await pad(false, -0.6);
  await expect.poll(() => inputs().then((all) => Math.round(Number(all.at(-1)!.value) * 100) / 100)).toBe(-0.5);
});

test("a game asked to open at a step of its recorded run is put there once it runs", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  // As the start screen asks it, for the folder of the game about to open.
  await page.evaluate(async () => {
    const projectPath = "/src/platform/project.ts";
    const root: string = (await import(/* @vite-ignore */ projectPath)).useProject.getState().project.root;
    const path = "/src/platform/actions.ts";
    await (
      await import(/* @vite-ignore */ path)
    ).executeAction("studio.game.openAtRecordedStep", { folder: root, step: 120 });
  });
  expect(await ipcCalls(page, "engine_seek_recorded")).toEqual([]);
  await detectStudioProject(page);
  await expect.poll(() => ipcCalls(page, "engine_seek_recorded")).toEqual([{ step: 120 }]);
  await pictureDrawn(page, 120);
});

test("an engine without a key map says keyboard play needs a newer one", async ({ workbench: page }) => {
  await openGame(page, { keys: null });
  await pictureDrawn(page, 0);
  const note = page.getByTestId("studio-keyboard-unavailable");
  await expect(note).toHaveText("Keyboard play needs a newer engine");
  await expect(note).toHaveAttribute("title", /^E0412/);
  await expect(page.getByTestId("studio-hint")).toHaveCount(0);
  await display(page).click();
  await page.keyboard.press("KeyW");
  expect(await ipcCalls(page, "engine_set_input")).toEqual([]);
});

test("a sprite's picture is a path with a preview, and a text is edited without quotes", async ({
  workbench: page,
}) => {
  await openGame(page);
  await scene(page)
    .getByRole("option", { name: /walker/i })
    .click();
  await openPart(page, "Sprite");
  await expect(inspector(page).getByTestId("studio-image-link")).toHaveText("walker.png");
  const preview = inspector(page).getByTestId("studio-image");
  await expect(preview).toHaveAttribute("data-sheet", "960 × 540");
  expect((await ipcCalls(page, "fs_read_image")).at(-1)).toMatchObject({
    path: expect.stringMatching(/\/walker\.png$/),
  });
  await expect(inspector(page).getByLabel("Sprite tint colour")).toHaveValue("#ffffff");
  await expect(inspector(page).getByRole("checkbox", { name: "Sprite flip_x" })).not.toBeChecked();
  // A file that is not there shows no picture, and no error either.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const value = { kind: "text", value: "missing.png" };
    await (
      await import(/* @vite-ignore */ path)
    ).executeAction("studio.setField", { component: "Sprite", field: "image", value });
  });
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({
      component: "Sprite",
      field: "image",
      value: { kind: "text", value: "missing.png" },
    });
  await expect(preview).toHaveCount(0);
  await expect(inspector(page).getByRole("alert")).toHaveCount(0);

  await scene(page).getByRole("option", { name: /score/i }).click();
  await openPart(page, "Text");
  const text = inspector(page).getByRole("textbox", { name: "Text text" });
  await expect(text).toHaveValue("Notes 0");
  await text.fill('He said "go"');
  await text.blur();
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({
      component: "Text",
      field: "text",
      value: { kind: "text", value: 'He said "go"' },
    });
  await expect(text).toHaveValue('He said "go"');
});

test("what the engine's check finds is listed in Problems and opens the file at its line", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await expect.poll(() => ipcCalls(page, "engine_check").then((c) => c.length)).toBe(1);
  const message = "E0301 demo.luau line 2: the script is not valid Luau: Expected identifier. Fix that line.";
  await page.evaluate((message) => {
    window.__studio.problems = [{ file: "demo.luau", line: 1, code: "E0301", error: true, message }];
  }, message);
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = = 3\n");
  await expect.poll(() => ipcCalls(page, "engine_check").then((c) => c.length)).toBe(2);
  // In the Game layout the dock's Problems opens the dock's own panel over the lanes, as the
  // frame has it: the engine's sentence, then where it is as a link that opens the line, then its code.
  await layout(page, "Game").click();
  await page.getByRole("list", { name: "Checks" }).getByRole("button", { name: "1 problem" }).click();
  const panel = page.getByTestId("studio-problems");
  await expect(panel.getByRole("listitem")).toHaveText(
    "the script is not valid Luau: Expected identifier. Fix that line. demo.luau:2 E0301",
  );
  await expect(page.locator('section[aria-label="Problems"]')).toHaveCount(0);
  const shots = process.env.STUDIO_SHOTS;
  if (shots) await testLineSettled(page);
  for (const theme of shots ? (["dark", "light"] as const) : []) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await page.screenshot({ path: `${shots}/problems-panel-${theme}.png`, animations: "disabled" });
  }
  await panel.getByRole("button", { name: "demo.luau:2" }).click();
  await expect(page.getByRole("tab", { name: "demo.luau", exact: true })).toHaveAttribute("aria-selected", "true");
  // Among the files upstream's Problems window does not open: Code's dock opens its Problems tab
  // under the code, the error in it, counted on the tab (code frame 1).
  await page.evaluate(async () => {
    const path = "/src/workbench/contributions.ts";
    (await import(/* @vite-ignore */ path)).toolWindowService().show("problems", true);
  });
  await expect(page.locator('section[aria-label="Problems"]')).toHaveCount(0);
  const dock = page.getByTestId("studio-code-dock");
  await expect(dock.getByRole("region", { name: "Problems" })).toContainText("demo.luau:2");
  const count = dock.getByRole("button", { name: "1 problem" });
  await expect(count).toHaveAttribute("aria-expanded", "true");

  // Fixed on disk: the count says so.
  await page.evaluate(() => (window.__studio.problems = []));
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 3\n");
  await expect(count).toHaveCount(0);
});

test("the dock's Tests panel opens over the lanes with each recorded run", async ({ workbench: page }) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  const checks = page.getByRole("list", { name: "Checks" });
  await expect(checks.getByRole("button", { name: "No problems" })).toBeVisible();

  // Tests: one row a recorded run.
  await page.evaluate(() => {
    window.__studio.test = {
      ...window.__studio.test,
      runs: 2,
      each: [
        { run: "demo.toml", passed: true, line: "120 steps" },
        { run: "demo-pad.toml", passed: true, line: "300 steps" },
      ],
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  const tests = page.getByRole("region", { name: "Tests" });
  await page.getByRole("button", { name: /^Tests\s*2\/2$/ }).click();
  await expect(tests.getByText("2 of 2 pass on this run")).toBeVisible();
  await expect(tests.getByText("demo-pad.toml replays the same")).toBeVisible();
  await expect(tests.getByText("300 steps", { exact: true })).toBeVisible();
  await tests.getByRole("button", { name: "Close Tests" }).click();
  await expect(tests).toHaveCount(0);
});

test("the run is tested by itself: it passes, or it differs from a step, with the card that goes there", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  // Tested once the game is up, with nothing pressed.
  const test = page.getByRole("group", { name: "The game's test" });
  await expect(test.getByText("The run is the test, and it passes", { exact: true })).toBeVisible();
  expect((await ipcCalls(page, "engine_test")).at(-1)).toMatchObject({ accept: null });
  const tested = (await ipcCalls(page, "engine_test")).length;

  // The script was changed: as the engine says it of a game that differs from the one committed.
  const said =
    "the game first goes another way between step 0 and step 256: the run checksum there is f9c9de22780b7cc2, and `checkpoints` says 3bc3443af7e4ed70. Beside the game as committed (git HEAD), the run first differs at step 80: player.Transform.x is 131.5 and was 131.0; last written by script demo.luau:2 in step.";
  const problem = {
    file: "demo.luau",
    line: 1,
    code: null,
    error: true,
    message: "The test fails at step 80: player.Transform.x is 131.5 and was 131.0",
  };
  await page.evaluate(
    ({ said, problem }) => {
      const failing = { passed: false, runs: 1, failed: 1, run: "demo.toml", own: true, said, problem };
      // As an engine that writes its test as JSON says it: the run's length, and that it differs to the end.
      window.__studio.test = {
        ...failing,
        line: "player.Transform.x is 131.5 and was 131.0",
        step: 80,
        steps: 600,
        until: null,
        against: "accepted",
      };
      // The accepted game took its coin at step 200; the game now takes it nowhere.
      window.__studio.acceptedEvents = [{ step: 200, name: "coin_taken", entity: "player", other: null }];
    },
    { said, problem },
  );
  // A change to the game's files: tested again once they are quiet.
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 4\n");
  const fails = test.getByRole("button", { name: "The run differs from step 80" });
  await expect(fails).toHaveAttribute("title", /^The run differs from step 80\nThe test fails at step 80: .* 131\.0$/m);
  expect((await ipcCalls(page, "engine_test")).length).toBe(tested + 1);

  // What differs is on the card over the picture, not in the transport.
  const card = page.getByTestId("studio-test-card");
  // (Its words are spaced by the card's gap, not by spaces.)
  await expect(card).toContainText(
    /the run\s*differs at step 80:\s*player\.x\s*is\s*131\.5\s*where the recording has\s*131\.0/,
  );
  await expect(test.getByRole("button", { name: "Accept" })).toHaveCount(0);
  // Both runs on one timeline: the value that differs as accepted and as now, and the run in
  // red from the step they part at.
  await expect(page.getByRole("group", { name: "player.x" })).toContainText("both runs");
  await expect(page.getByTestId("studio-test-runs").locator("text").filter({ hasText: "recorded" })).toHaveCount(1);
  const accepted = (await ipcCalls(page, "engine_read")).filter(
    (c) => c.method === "world.series" && JSON.parse(c.params as string).against === "accepted",
  );
  expect(accepted.length).toBeGreaterThan(0);
  await expect(page.getByRole("group", { name: "Differs" })).toContainText("from step 80");
  // Each run's events: the accepted one's in Recorded, the game's now in Now.
  await expect(page.getByRole("group", { name: "Recorded" }).getByRole("button")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Recorded" }).getByRole("button")).toHaveAttribute("data-step", "200");
  await expect(page.getByRole("group", { name: "Now" })).toBeVisible();
  await expect(page.getByTestId("studio-test-differs")).toContainText("step 80");
  await expect(page.getByTestId("studio-test-differs")).toContainText("player.x, to the end");
  // The dock says the run's length beside the step it first differs at, once what just
  // happened has stood its moment.
  await expect(page.getByTestId("studio-test-line")).toHaveText(
    "demo.toml · 600 steps · differs from step 80 to the end",
    { timeout: 8000 },
  );
  // To that step of the recorded run, with the player picked and Why? open on its x.
  await card.getByRole("button", { name: "Go there" }).click();
  await pictureDrawn(page, 80);
  await expect(page.getByTestId("studio-why")).toBeVisible();
  expect((await ipcCalls(page, "engine_seek_recorded")).at(-1)).toMatchObject({ step: 80 });

  // The same failure is one row in the dock's Problems, the game's only Problems (no upstream window).
  await page.getByRole("list", { name: "Checks" }).getByRole("button", { name: "1 problem" }).click();
  const row = page.getByTestId("studio-problems").getByRole("listitem");
  await expect(row).toHaveText("player.Transform.x is 131.5 and was 131.0 demo.luau:2");

  // To the line that wrote it.
  await card.getByRole("button", { name: "demo.luau:2" }).click();
  await expect(page.getByRole("tab", { name: "demo.luau" })).toHaveAttribute("aria-selected", "true");

  // Another recording fails: the run on screen passes, and the transport says so of the tests as a whole.
  await layout(page, "Game").click();
  await page.evaluate(
    async ({ said, problem }) => {
      const message = "The test of demo-pad.toml fails at step 131: player.Transform.x is 131.5 and was 131.0";
      const other = { passed: false, runs: 4, failed: 1, run: "demo-pad.toml", own: false, said, step: 131 };
      window.__studio.test = { ...other, line: "", problem: { ...problem, message } };
      const path = "/src/platform/actions.ts";
      const { executeAction } = await import(/* @vite-ignore */ path);
      await executeAction("studio.game.test");
      await executeAction("studio.test.goToStep");
    },
    { said, problem },
  );
  await expect(test).toHaveText("3 of 4 tests pass");
  await expect(page.getByRole("button", { name: /^Tests\s*3\/4$/ })).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(await ipcCalls(page, "engine_seek_recorded")).toHaveLength(1);

  // The change is meant: Accept, from the palette when the card is not shown, of the run told of.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.test.accept");
  });
  await expect(test.getByText("The run is the test, and it passes", { exact: true })).toBeVisible();
  expect((await ipcCalls(page, "engine_test")).at(-1)).toMatchObject({ accept: "demo-pad.toml" });
});

test("the Step cost row shows what each step took as the engine says, and a spike opens the Profiler on it", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  // An engine that says what each step took: step 150 took long.
  await page.evaluate(() => {
    const costs: Record<number, number> = {};
    for (let step = 1; step <= 400; step++) costs[step] = step === 150 ? 6.2 : 0.4;
    window.__studio.costs = costs;
  });
  await detectStudioProject(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => (window.__studio.step = 199));
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true }).click();
  await pictureDrawn(page, 200);
  const cost = page.getByRole("group", { name: "Step cost" });
  await expect(cost.getByText("0.40 ms", { exact: true })).toBeVisible();
  const spike = cost.getByRole("button", { name: "Step 150 took 6.20 ms: where the time went" });
  await expect(spike).toHaveCount(1);
  // The line a spike crosses, and the slowest step's words beside it.
  await expect(cost.getByText("4 ms", { exact: true })).toBeVisible();
  await expect(cost.getByText("6.2 ms · step 150 · demo.luau", { exact: true })).toBeVisible();
  await expect(cost.locator("path").last()).toHaveAttribute("d", /^M\d/);

  // The spike moves the rail there, and the Profiler shows that step.
  await spike.click();
  await pictureDrawn(page, 150);
  const profiler = page.getByTestId("studio-profiler");
  await expect(profiler.getByText("Step 150", { exact: true })).toBeVisible();
  await expect(profiler.getByText("6.20 ms", { exact: true }).first()).toBeVisible();
  await expect(profiler.getByRole("img", { name: "Where the step's time went" })).toBeVisible();
  // Down to the call that took the time, at its line; and each script's share of the run.
  await expect(
    profiler.getByText("physics.ray at demo.luau:2 takes 3.10 ms here. That is in scripts, of this step's 6.20 ms."),
  ).toBeVisible();
  await expect(profiler.locator('[data-line="demo.luau:2"]')).toHaveCount(1);
  // What the engine answered goes to the conversation as a question.
  await profiler.getByRole("button", { name: "Ask Claude about it" }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toContainText(
    "At step 150, physics.ray at demo.luau:2 takes 3.10 ms, in scripts, of the step's 6.20 ms. Why?",
  );
  await expect(profiler.getByText("demo.luau 70% · kit.luau 30%")).toBeVisible();
  await expect(profiler.getByText("After it, and no part of its time: drawing its picture 0.30 ms")).toBeVisible();
  // The picture's draws are said once, on the dock line, not again in the Profiler's head.
  await expect(page.getByTestId("studio-stats")).toContainText("12 draws");
  await expect(profiler.getByTestId("studio-profiler-counts")).toBeHidden();
  const reads = (await ipcCalls(page, "engine_read"))
    .filter((c) => c.method === "profile.steps")
    .map((c) => JSON.parse(c.params as string));
  // One stretch a column of the row, and the step on the rail with where its time went.
  expect(reads).toContainEqual({ buckets: expect.any(Number), worst: 16, totals: true });
  expect(reads).toContainEqual({ from: 150, to: 150, worst: 0, spans: true });

  // The worst steps: a press moves the rail, and the Profiler follows.
  const worst = profiler.getByRole("table", { name: "The worst steps" });
  await expect(worst.getByRole("button", { name: /^Go to step / })).toHaveCount(4);
  // Each row is solved the other way too: one "Ask the agent" a row, by the editor's one way to ask.
  await expect(worst.getByRole("button", { name: /^Ask the agent about step / })).toHaveCount(4);
  // Asked again once the engine has played the step again on the way to it (on this machine
  // it hiccupped as it ran): the time as it ran stands first, the replay's apart, and the row
  // pressed is still there with the time it took as it ran.
  await page.evaluate(async () => {
    window.__studio.replays = [150];
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.profiler.showStep", 150);
  });
  await expect(profiler.getByText("played again now")).toBeVisible();
  await expect(profiler.getByText("6.20 ms", { exact: true }).first()).toBeVisible();
  await expect(worst.getByRole("button", { name: /^Go to step / }).first()).toHaveAccessibleName(
    "Go to step 150, which took 6.20 ms",
  );
  await expect(profiler.getByText("The worst steps", { exact: true })).toBeVisible();
  // Even when the engine's list of the last minute has the replay's time for the step too, the
  // head says the time it took as it ran, which the worst step keeps.
  await page.evaluate(async () => {
    window.__studio.costs![150] = 0.14;
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.profiler.showStep", 150);
  });
  await expect(profiler.getByTestId("studio-profiler-took")).toHaveText("6.20 ms");
  // And the bars, which are the step played again, say so, though the engine did not mark it.
  await page.evaluate(async () => {
    window.__studio.replays = [];
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.profiler.showStep", 150);
  });
  await expect(profiler.getByTestId("studio-profiler-took")).toHaveText("6.20 ms");
  await expect(profiler.getByText("played again now")).toBeVisible();
  await worst.getByRole("button", { name: "Go to step 5, which took 0.40 ms" }).click();
  await pictureDrawn(page, 5);
  await expect(profiler.getByText("Step 5", { exact: true })).toBeVisible();
  // Back before the spike: the steps after where the game stands are of a run it left.
  await expect(spike).toHaveCount(0);
});

test("an older engine, which does not say what a step took, is said to be older; the Events row goes to a step", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    // On purpose: an engine older than the pinned one, which has no profile.steps.
    window.__studio.costs = null;
    window.__studio.events = [
      { step: 30, name: "serve", entity: "ball", other: null },
      { step: 90, name: "collected", entity: "player", other: "coin_1" },
      { step: 90, name: "collected", entity: "player", other: "coin_2" },
      { step: 300, name: "win", entity: null, other: null },
      // The engine's own: two bodies touching, a bunch of three a step apart.
      { step: 200, name: "contact", entity: "player", other: "ground" },
      { step: 200, name: "contact", entity: "player", other: "note_1" },
      { step: 201, name: "contact", entity: "player", other: "ground" },
    ];
  });
  await detectStudioProject(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => (window.__studio.step = 249));
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true }).click();
  await pictureDrawn(page, 250);
  await expect(
    page.getByRole("group", { name: "Step cost" }).getByText("The engine is older: it does not say what a step took"),
  ).toBeVisible();

  // One mark a step that sent events, none past where the game stands.
  const events = page.getByRole("group", { name: "Events" });
  await expect(events.getByRole("button")).toHaveCount(3);
  await expect(events.getByText("collected ×2", { exact: true })).toBeVisible();
  // Contacts are ticks, and a bunch of them says how many in words.
  await expect(events.locator("[data-touch]")).toHaveCount(1);
  await expect(events.getByText("3 contacts", { exact: true })).toBeVisible();
  const collected = events.getByRole("button", { name: "0:01.5 · step 90: collected ×2: player, coin_1, coin_2" });
  await expect(collected).toHaveAttribute("title", "0:01.5 · step 90\ncollected ×2: player, coin_1, coin_2");
  await collected.click();
  await pictureDrawn(page, 90);
  expect((await ipcCalls(page, "engine_seek")).at(-1)).toEqual({ step: 90 });
  // Gone back in the run kept to 250: its marks past the moment stay (the same run's, ahead.ts),
  // still none past its end (the win at 300).
  await expect(events.getByRole("button")).toHaveCount(3);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.seek", 50);
  });
  await pictureDrawn(page, 50);
  await expect(events.getByRole("button")).toHaveCount(3);
  await expect(events.getByRole("button", { name: /step 300/ })).toHaveCount(0);
});

test("a value Why? answers about can be watched on the timeline: its row over the recorded run, and × takes it off", async ({
  workbench: page,
}) => {
  await openGame(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(120));
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "120");
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  const box = (await display(page).boundingBox())!;
  const scale = box.width / 960;
  await page.mouse.click(box.x + 520 * scale, box.y + (540 - 118) * scale);
  await expect(inspector(page).getByRole("textbox", { name: "Transform x" })).toHaveValue("520.0");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (
      await import(/* @vite-ignore */ path)
    ).executeAction("studio.why.value", { component: "Transform", field: "x" });
  });
  const why = page.getByTestId("studio-why");
  // The head and "Before" give a place with one decimal; who wrote it is the engine's answer
  // alone: the line, the step and the function it is in.
  await expect(why).toContainText("player · Position x is 520.0");
  await expect(why.locator('[data-why="script"]')).toHaveText(/demo\.luau:2\s+at step 120:\s*walk$/);
  await expect(why.locator('[data-why="before"]')).toContainText(/\d+\.\d at step \d+\./);
  await expect(why.locator('[data-why="watch"]')).toContainText("x over the whole run");
  await why.getByRole("button", { name: "Watch x", exact: true }).click();

  // Its own row, between Events and Step cost, named as the thing and the field, with the value where the game stands.
  const row = page.getByRole("group", { name: "player.x" });
  await expect(row).toBeVisible();
  const rows = await page.locator("[data-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-row")));
  expect(rows.indexOf("watch")).toBe(rows.indexOf("events") + 1);
  expect(rows.indexOf("cost")).toBe(rows.indexOf("watch") + 1);
  // The value and its step while the game is the recorded run, a number to one place (time frame 2's "331.0 at 14,184").
  await expect(row.getByText("520.0 at 120", { exact: true })).toBeVisible();
  // The dock says the lane's line, and keeps the counts beside it as time frame 2 does.
  const lane = page.locator("footer").getByText(/^player\.x over \d+ steps/);
  await expect(lane).toBeVisible();
  // Through its first second, not only as it is first drawn.
  for (let look = 0; look < 4; look++) {
    await expect(page.getByTestId("studio-stats")).toBeVisible({ timeout: 100 });
    await page.waitForTimeout(250);
  }
  await expect(lane).toBeVisible();
  // Time frame 2 draws Step cost by its name alone under the watched lane.
  await expect(page.getByRole("group", { name: "Step cost" }).getByText(/^\d+\.\d+ ms$/)).toHaveCount(0);
  // The row is the whole run's (time frame 2): 124 high, its stop 18 square, 4 from the label's top and right.
  const watchRow = await row.evaluate((el) => {
    const [name, stop] = [
      el.firstElementChild!.getBoundingClientRect(),
      el.querySelector("button")!.getBoundingClientRect(),
    ];
    return [name.height, stop.width, stop.height, stop.top - name.top, name.right - stop.right];
  });
  expect(watchRow).toEqual([124, 18, 18, 4, 5]);
  // With STUDIO_SHOTS set, the watched lane at the frame's size, dark and light.
  const shots = process.env.STUDIO_SHOTS;
  if (shots) {
    const was = page.viewportSize()!;
    await page.setViewportSize({ width: 1442, height: 862 });
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, theme);
      await page.screenshot({ path: `${shots}/T2-watch-${theme}.png`, animations: "disabled" });
    }
    await page.setViewportSize(was);
  }
  // The run's top and bottom at the left, a line through it, and the value where the game stands.
  await expect(row.locator("svg text")).toHaveText(["520", "120", "520.0"]);
  await expect(row.locator("svg path").nth(1)).toHaveAttribute("d", /^M\d/);
  const reads = (await ipcCalls(page, "engine_read"))
    .filter((c) => c.method === "world.series")
    .map((c) => JSON.parse(c.params as string));
  expect(reads[0]).toMatchObject({ entity: "player", component: "Transform", field: "x", from: 0, to: 120 });
  expect(reads[0].buckets).toBeGreaterThan(0);
  await expect(why.getByRole("button", { name: "Stop watching" })).toBeVisible();
  await expect(why.locator('[data-why="watch"]')).toContainText("x has its own lane");

  // Back to step 80: the value where the game stands follows.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.seek", 80);
  });
  await pictureDrawn(page, 80);
  await expect(row.getByText("360.0 at 80", { exact: true })).toBeVisible();
  // The game changed by hand has left the recording: the row says both, which run is which.
  await page.evaluate(async () => {
    await window.__ipc.handlers.engine_set!({
      entity: "e3.0",
      component: "Transform",
      field: "x",
      value: { kind: "float", value: 300 },
    });
    const path = "/src/features/studio/watch.ts";
    await (await import(/* @vite-ignore */ path)).refreshWatch();
  });
  await expect(row.getByText("300 now", { exact: true })).toBeVisible();
  await expect(row.getByText("360 recorded", { exact: true })).toBeVisible();

  await row.getByRole("button", { name: "Stop watching player.x" }).click();
  await expect(row).toHaveCount(0);
});

test("a script stopped beside the code is the dock's Stopped panel under the code, its values in view", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(async () => {
    const h = window.__ipc.handlers;
    h.engine_debug_state = () => ({
      attached: true,
      named: true,
      paused: true,
      step: 30,
      reason: "breakpoint",
      file: "/dev/acme-api/demo.luau",
      name: "demo.luau",
      line: 2,
      error: null,
      entity: null,
      stops: 1,
      waiting: [],
    });
    h.engine_debug_stack = () => [
      { name: "demo.luau", file: "/dev/acme-api/demo.luau", function: "walk", line: 2 },
      { name: "demo.luau", file: "/dev/acme-api/demo.luau", function: "step", line: 9 },
    ];
    h.engine_debug_scope = () => ({
      locals: ["hero", "speed", "dt", "vx", "vy", "grounded"].map((name) => ({
        name,
        kind: "number",
        value: "1",
        reference: null,
      })),
      upvalues: [],
    });
    const pause = "/src/features/studio/pause.ts";
    await (await import(/* @vite-ignore */ pause)).readPause();
  });
  // Beside the code, at 1442 × 862, the stop is the dock's Stopped panel under the code (code
  // frame 2), as it is over the lanes in the Game layout: no card over the narrow game.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.layout.code");
  });
  const dock = page.getByTestId("studio-code-dock");
  await expect(dock.getByRole("button", { name: "Stopped", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("studio-pause")).toHaveCount(0);
  // Its values and its watches in view, the first value whole, inside the panel's 170.
  const name = dock.getByText("hero", { exact: true }).first();
  await expect(name).toBeVisible();
  await expect(dock.getByRole("group", { name: "Watches" })).toBeVisible();
  const [hero, panel] = [(await name.boundingBox())!, (await dock.boundingBox())!];
  expect(hero.y + hero.height).toBeLessThanOrEqual(panel.y + panel.height);
  expect(Math.round(panel.height)).toBe(29 + 170);
});

test("a stopped script's watches: Luau run where it stands, at each stop, the engine's words when one fails", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  // The script stops at line 2 of demo.luau, in walk(), where dt is 1/60.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    let stops = 1;
    h.engine_debug_state = () => ({
      attached: true,
      named: true,
      paused: true,
      step: 30,
      reason: "breakpoint",
      file: "/dev/acme-api/demo.luau",
      name: "demo.luau",
      line: 2 + stops - 1,
      error: null,
      entity: null,
      stops,
      waiting: [],
    });
    h.engine_debug_stack = () => [
      { name: "demo.luau", file: "/dev/acme-api/demo.luau", function: "walk", line: 1 + stops },
    ];
    h.engine_debug_scope = () => ({
      locals: [{ name: "dt", kind: "number", value: "0.0166667", reference: null }],
      upvalues: [],
    });
    h.engine_debug_step = () => {
      stops++;
      return (h.engine_debug_state as () => unknown)();
    };
    h.engine_debug_evaluate = (args) => {
      const text = args.text as string;
      if (text === "dt * 60")
        return {
          value: { name: text, kind: "number", value: String(stops), reference: null },
          thing: null,
          note: null,
        };
      if (text === 'find("player")')
        return { value: { name: text, kind: "userdata", value: "e3.0", reference: null }, thing: "player", note: null };
      throw { kind: "invalid", message: "E0444: attempt to perform arithmetic on a nil value" };
    };
  });
  await page.evaluate(async () => {
    const path = "/src/features/studio/pause.ts";
    await (await import(/* @vite-ignore */ path)).readPause();
  });
  // In the Game layout the stop is the dock's Stopped panel, the watches its third column.
  const card = page.getByRole("region", { name: "Stopped" });
  await expect(card).toBeVisible();
  const watches = card.getByRole("group", { name: "Watches" });
  const field = watches.getByRole("textbox", { name: "Watch a value: Luau where the script stands" });
  for (const text of ["dt * 60", 'find("player")', "nope + 1"]) {
    await field.fill(text);
    await field.press("Enter");
  }
  const row = (text: string) => watches.locator(`[data-watch='${text}'] span`).nth(1);
  // Each value at the row's right edge.
  await expect(row("dt * 60")).toHaveText("1");
  await expect(row('find("player")')).toHaveText("e3.0 · player");
  await expect(row("nope + 1")).toHaveText("E0444: attempt to perform arithmetic on a nil value");
  expect((await ipcCalls(page, "engine_debug_evaluate")).at(0)).toEqual({ text: "dt * 60", frame: 0 });

  // At the next stop every watch is asked again.
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Next line" }).click();
  await expect(row("dt * 60")).toHaveText("2");
  // A row edited in place: emptied and Enter, it goes; Delete on a row lets it go too.
  await watches.locator("[data-watch='nope + 1']").click();
  const editing = watches.getByRole("textbox", { name: "Edit the watch nope + 1: empty, it goes" });
  await editing.fill("");
  await editing.press("Enter");
  await expect(watches.locator("[data-watch]")).toHaveCount(2);
  await watches.locator(`[data-watch='find("player")']`).focus();
  await page.keyboard.press("Delete");
  await expect(watches.locator("[data-watch]")).toHaveCount(1);
  // + puts the cursor in the field.
  await watches.getByRole("button", { name: "Watch a value" }).click();
  await expect(field).toBeFocused();
});

test("the Profiler opened over the lanes is the open tab of Code's dock under the code, and back over the lanes", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  const open = () =>
    page.evaluate(async () => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction("studio.profiler.show");
    });
  await open();
  const panel = page.locator("footer").getByRole("region", { name: "Profiler" });
  await expect(panel).toBeVisible();
  await layout(page, "Code").click();
  // Not over the narrow docked game: Code's dock has the same tab open under the code; no window.
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId("studio-code-dock").getByRole("region", { name: "Profiler" })).toBeVisible();
  await expect(page.locator('[data-toolwindow="studio.profiler"]')).toBeHidden();
  await layout(page, "Game").click();
  await expect(panel).toBeVisible();
  await expect(page.locator('[data-toolwindow="studio.profiler"]')).toBeHidden();
});

test("a saved script is reloaded into the game and a scene change resets it", async ({ workbench: page }) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 260\n");
  await expect
    .poll(() => ipcCalls(page, "engine_reload"))
    .toEqual([{ name: "demo.luau", source: "-- the player\nlocal speed = 260\n" }]);
  const timeline = page.getByRole("group", { name: "Time and changes" });
  await expect(timeline).toContainText("demo.luau changed");
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = syntax error here\n");
  await expect(timeline).toContainText("demo.luau did not load");
  await expect(timeline.locator('[data-ok="false"]')).toHaveAttribute(
    "title",
    /E0301 demo\.luau line 2: expected an expression/,
  );
  // The one error surface says it too, over the game that still runs the version before.
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  await expect(stop.getByRole("heading")).toHaveText("demo.luau did not load");
  await expect(stop).toContainText("expected an expression");
  // The same text reported again (the editor's save, then the watcher) is not sent twice.
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = syntax error here\n");
  await saveStudioFile(page, "demo.toml", "[player]\n");
  await expect.poll(() => ipcCalls(page, "engine_reset")).toHaveLength(1);
  expect(await ipcCalls(page, "engine_reload")).toHaveLength(2);
  // A file that is not part of the game changes nothing.
  await saveStudioFile(page, "README.md", "# notes\n");
  await saveStudioFile(page, "game.toml", 'scene = "demo.toml"\n');
  await expect.poll(() => ipcCalls(page, "engine_reset")).toHaveLength(2);
});

test("Code shows the files with the game docked beside them, Game returns, and the choice is remembered", async ({
  workbench: page,
}) => {
  const before = await toolWindows(page);
  const toolbar = await mainToolbar(page);
  await openGame(page, { panels: false });
  await expect(layout(page, "Game")).toHaveAttribute("aria-selected", "true");
  await layout(page, "Code").click();
  await expect(layout(page, "Code")).toHaveAttribute("aria-selected", "true");
  // Among the files the game is docked at the right with the conversation under it,
  // never a tab called Display.
  await expect
    .poll(() => toolWindows(page))
    .toEqual([
      ...before.filter((name) => name !== "Game").map((n) => (n === "Project" ? "Files" : n)),
      "Game",
      "Conversation",
    ]);
  await expect(page.getByRole("tab", { name: "Display", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-toolwindow="studio.game"]').getByTestId("studio-surface")).toBeVisible();
  // The header stays the game's: its two views, how much is in it, where the game goes and
  // Export, the column's two switches, and nothing of an IDE's toolbar.
  expect(toolbar.length).toBeGreaterThan(2);
  expect(await mainToolbar(page)).toEqual([
    "The game acme-api",
    "Search things, assets and actions",
    "Undo",
    "Redo",
    "Desktop",
    "Export",
    "The game and the conversation",
    "Only the conversation",
  ]);
  await expect(page.getByRole("button", { name: "IDE and Project Settings" })).toHaveCount(0);

  await page.keyboard.press("Control+Alt+Shift+0");
  await expect(layout(page, "Game")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("studio-surface")).toBeVisible();
  expect(await toolWindows(page)).toEqual(["Scene", "Inspector", "Conversation"]);

  await layout(page, "Code").click();
  await detectStudioProject(page);
  await expect(layout(page, "Code")).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() => toolWindows(page))
    .toEqual([
      ...before.filter((name) => name !== "Game").map((n) => (n === "Project" ? "Files" : n)),
      "Game",
      "Conversation",
    ]);
});

// The crop this guards against showed only in the desktop app's WebKit (the stage's own
// shape rule with a height cap); it was found and its fix checked there by hand. Chromium
// never cropped, so this holds the rule, not that bug.
test("the docked game is whole at its own shape whatever the column's size", async ({ workbench: page }) => {
  await openGame(page, { panels: false });
  await layout(page, "Code").click();
  const dock = page.locator('[data-toolwindow="studio.game"]');
  await expect(dock.getByTestId("studio-surface")).toBeVisible();
  for (const [width, height] of [
    [2056, 1231],
    [1440, 900],
    [1280, 520],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(async () => {
        const m = await dock.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
          const box = canvas.getBoundingClientRect();
          const stage = canvas.closest("[data-stage]")!.getBoundingClientRect();
          const window = canvas.closest("[data-toolwindow]")!.getBoundingClientRect();
          return {
            off: Math.abs(box.width / box.height - canvas.width / canvas.height),
            inside:
              box.left >= stage.left - 1 &&
              box.right <= stage.right + 1 &&
              box.top >= stage.top - 1 &&
              box.bottom <= stage.bottom + 1 &&
              stage.bottom <= window.bottom + 1,
            size: [Math.round(box.width), Math.round(box.height), Math.round(stage.width), Math.round(stage.height)],
          };
        });
        return m.off < 0.02 && m.inside;
      })
      .toBe(true);
  }
});

test("a folder that is not a game is left as it was", async ({ workbench: page }) => {
  const before = await toolWindows(page);
  const toolbar = await mainToolbar(page);
  await openGame(page, { game: false });
  await expect.poll(() => ipcCalls(page, "engine_status")).toHaveLength(1);
  await expect(page.getByRole("tablist", { name: "Views of the game" })).toHaveCount(0);
  await expect(page.getByTestId("studio-surface")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Display", exact: true })).toHaveCount(0);
  expect(await toolWindows(page)).toEqual(before);
  expect(await mainToolbar(page)).toEqual(toolbar);
  expect(await ipcCalls(page, "engine_start")).toHaveLength(0);
});

test("a missing engine tool is reported in the Display with its reason", async ({ workbench: page }) => {
  await openGame(page, { frostProblem: "The engine set in Settings is not there: /opt/frost" });
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  await expect(stop.getByRole("heading")).toHaveText("The engine is not ready");
  await expect(stop).toContainText("The engine set in Settings is not there: /opt/frost");
  await expect(stop.getByRole("button", { name: "Choose the engine…" })).toBeVisible();
  expect(await ipcCalls(page, "engine_start")).toHaveLength(0);
});
