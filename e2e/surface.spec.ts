import { shots } from "./surfaceShots";
import { inputHandled, trackInputActions, studioPicturesReady } from "./steadyFixture";
/** The one surface of a game: the picture, the thread under it, and what opens over it on demand. */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import {
  changeOnTrial,
  detectStudioProject,
  PINNED_RELEASE,
  saveStudioFile,
  stubStudioEngine,
  type StudioEngineOptions,
} from "./studioFixture";

/** Set to a folder to save the screenshots of both themes there. */
const SHOTS = process.env.STUDIO_SHOTS;

const E0301 =
  "E0301 demo.luau line 15: the script is not valid Luau: Expected identifier when parsing expression, got '='. Fix that line and load it again.";

async function openGame(page: Page, options?: StudioEngineOptions, before?: () => Promise<void>) {
  await stubDesktop(page);
  await stubStudioEngine(page, options);
  await before?.();
  await detectStudioProject(page);
  // The card in the picture is the picked thing's while the column's Inspector is closed, as
  // here: these are the card's tests. The column is e2e/column.spec.ts's.
  const inspector = page.locator('[data-toolwindow="studio.inspector"]');
  await expect(inspector).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/workbench/contributions.ts";
    (await import(/* @vite-ignore */ path)).toolWindowService().hide("studio.inspector");
  });
  await expect(inspector).toBeHidden();
}

const display = (page: Page) => page.getByRole("img", { name: "The game", exact: true });
const surface = (page: Page) => page.getByTestId("studio-surface");
const things = (page: Page) => page.getByRole("listbox", { name: "In the game" });

/**
 * Where an outline in the picture says its thing is drawn, in the game's units (`scale` screen
 * pixels to one): left and top from the picture's corner, width, height. The line stands
 * clear of the thing by `RING` pixels all round, so that the thing's own edge is seen.
 */
const RING = 3;
async function outlineBox(pin: Locator, picture: { x: number; y: number }, scale: number) {
  const b = await pin.boundingBox();
  return (
    b &&
    [b.x + RING - picture.x, b.y + RING - picture.y, b.width - 2 * RING, b.height - 2 * RING].map((n) =>
      Math.round(n / scale),
    )
  );
}

test("the game fills the window over its thread, with no panels until asked", async ({ workbench: page }) => {
  await openGame(page, { keys: [{ action: "jump", player: 1, key: "Space" }] });
  await expect(display(page)).toHaveAttribute("data-step", "0");
  await expect(surface(page).getByRole("group", { name: "Time and changes" })).toBeVisible();
  // One place to write to an agent: the conversation beside the game, not a line under it.
  await expect(surface(page).getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Game", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(things(page)).toHaveCount(0);
  // The classic chrome is out of the way: no stripes, no status bar.
  await expect(page.locator("footer[data-statusbar], [data-testid='status-bar']")).toHaveCount(0);
  // The game lies between the left column (248) and the right one (340); with the right
  // column hidden (C over the game) the game reaches the window's right edge.
  const viewport = page.viewportSize()!;
  const beside = (await surface(page).boundingBox())!;
  expect(beside.width).toBeGreaterThan(viewport.width - 360 - 260);
  await display(page).hover();
  await page.keyboard.press("KeyC");
  await expect(page.getByRole("textbox", { name: "Message" })).toBeHidden();
  const alone = (await surface(page).boundingBox())!;
  expect(alone.x + alone.width).toBeGreaterThan(viewport.width - 16);
  await page.keyboard.press("KeyC");
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(120));
  await expect(display(page)).toHaveAttribute("data-step", "120");
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 260\n");
  await expect(surface(page).getByRole("group", { name: "Time and changes" })).toContainText("demo.luau changed");
  await page.evaluate(async () => {
    const path = "/src/workbench/notificationStore.ts";
    (await import(/* @vite-ignore */ path)).expireNotification("studio.reload");
  });
  await shots(page, "surface");
});

test("a game that will not start says so in plain words, opens the line and starts when a fix is saved", async ({
  workbench: page,
}) => {
  await openGame(page, {}, () =>
    page.evaluate((message) => {
      window.__studio.startProblem = `frost serve: ${message}`;
      window.__studio.problems = [{ file: "demo.luau", line: 14, message, code: "E0301", error: true }];
    }, E0301),
  );
  const stop = surface(page).getByRole("alert");
  // Under the transport, in the timeline's place (e2e/unopened.spec.ts has the whole window).
  await expect(stop.getByRole("heading")).toContainText(
    "demo.luau, line 15: the script is not valid Luau: Expected identifier when parsing expression, got '='.",
  );
  await expect(stop).not.toContainText("frost serve");
  // The engine's code is the tip of the line that says what was read, not drawn.
  await expect(stop).not.toContainText("E0301");
  await expect(stop.getByTestId("studio-stop-read")).toHaveAttribute("title", "E0301");
  await shots(page, "stop-start");
  // A saved fix starts the game without being asked.
  await page.evaluate(() => {
    window.__studio.startProblem = null;
    window.__studio.problems = [];
  });
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 200\n");
  await expect(stop).toHaveCount(0);
  await expect(display(page)).toHaveAttribute("data-step", "0");
});

test("a script that fails while running holds the game in view at its step, and says why under it", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await openGame(page);
  await page.evaluate(() => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    const lines = Array.from({ length: 24 }, (_, i) => `-- line ${i + 1}`);
    lines[18] = 'local move = input.get(0, "move_x")';
    lines[19] = "local vx = move * state.speed";
    lines[20] = 'set(find("player"), "Player", "vx", vx)';
    for (const path of Object.keys(files)) if (path.endsWith("/demo.luau")) files[path] = lines.join("\n");
  });
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(80));
  await page.evaluate(() =>
    window.__studio.stop("E0302 demo.luau line 20: attempt to perform arithmetic (mul) on nil and number", {
      file: "demo.luau",
      line: 19,
      message: "E0302 demo.luau line 20: attempt to perform arithmetic (mul) on nil and number",
      code: "E0302",
      error: true,
      entity: "player",
    }),
  );
  // The picture stays as the step left it: nothing over it but its scene, its step and the thing.
  await expect(surface(page).locator("[data-dimmed]")).toHaveCount(0);
  await expect(page.getByTestId("studio-held")).toHaveText("demoheld at step 80");
  await expect(page.getByTestId("studio-stop-thing")).toHaveText("player · demo.luau:20");
  // The transport says which script stopped, in the test's place; a step on waits for the fix.
  const transport = page.getByRole("toolbar", { name: "Game" }).locator("..");
  await expect(transport.getByRole("status")).toHaveText("demo.luau stopped at step 80");
  // A held game cannot be recorded or tested: the stop's words alone.
  await expect(transport.getByRole("button", { name: "Record this run" })).toHaveCount(0);
  await expect(transport.getByRole("group", { name: "The game's test" })).toHaveCount(0);
  await expect(
    page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true }),
  ).toBeDisabled();
  // Under it, in the timeline's place: the sentence, what happens next, the way to the line, the line.
  const stop = page.getByTestId("studio-stop");
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.luau, line 20: attempt to perform arithmetic (mul) on nil and number.",
  );
  await expect(stop).toContainText("The game holds step 80 and goes on when the script is saved without the mistake.");
  await expect(stop.locator("pre")).toHaveText(
    '19local move = input.get(0, "move_x")\n20local vx = move * state.speed\n21set(find("player"), "Player", "vx", vx)\n',
  );
  await expect(stop.locator("[data-at]")).toHaveText("20local vx = move * state.speed\n");
  // The dock line counts it as the problem, and the engine's line says the step it holds.
  await expect(page.getByRole("button", { name: "1 problem" })).toHaveAttribute("data-held", "true");
  await expect(page.getByTestId("studio-engine-line")).toHaveText(`engine ${PINNED_RELEASE} · holding step 80`);
  // Nothing the frame does not draw: no agent's button, no bare code where the blame line goes.
  await expect(stop.getByRole("button")).toHaveText(["Open demo.luau at line 20"]);
  await expect(stop).not.toContainText("E0302");
  await shots(page, "stop-held");
  await stop.getByRole("button", { name: "Open demo.luau at line 20" }).click();
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "demo.luau" })).toBeVisible();
  // In Code the game beside the text is held in view, not covered (the line says why: heldLine.test.ts).
  const docked = page.locator("[data-docked]");
  await expect(docked.getByTestId("studio-held")).toBeVisible();
  await expect(docked.locator("[data-dimmed]")).toHaveCount(0);
  await expect(docked.getByRole("alert")).toBeHidden();
  await shots(page, "stop-held-code");
});

test("a crowded game lists a handful of rows: named things, then groups with counts", async ({ workbench: page }) => {
  await openGame(page, { crowd: 172, camera: true });
  // The count is in the head of the Things pane, at the left of the game.
  await expect(page.getByTestId("studio-things")).toHaveText("181");
  const list = page.getByRole("region", { name: "Things" }).getByRole("listbox", { name: "Things" });
  // From twelve things on, they are grouped by kind under the scene, in the kinds' order; a kind of
  // one is that thing's row, and the kinds' counts add up to the game's.
  const kinds = list.locator("[data-kind]");
  await expect(kinds).toHaveText([/^Pictures\s*173$/, /^Shapes\s*5$/]);
  await expect(list.getByRole("option", { name: "score", exact: true })).toBeVisible();
  // A named camera is a Camera, as the engine lists the things with one; the one nameless thing
  // that draws nothing is called by its kind.
  await expect(list.getByRole("option", { name: "view", exact: true })).toBeVisible();
  await expect(list.getByRole("option", { name: "Unseen", exact: true })).toBeVisible();
  await expect(list.getByRole("option", { name: /^Other things/ })).toHaveCount(0);
  const pictures = list.locator('[data-kind="Sprite"]');
  await pictures.click();
  await expect(pictures).toHaveAttribute("aria-expanded", "true");
  await expect(list.getByRole("option", { name: "walker", exact: true })).toBeVisible();
  // The player is drawn as a rectangle: it is under Shapes.
  await expect(list.getByRole("option", { name: "player", exact: true })).toHaveCount(0);
  await list.locator('[data-kind="Rect"]').click();
  await expect(list.getByRole("option", { name: "player", exact: true })).toBeVisible();
  await expect(list).not.toContainText("unnamed");
  await expect(list).not.toContainText("Transform");
  const embers = list.getByRole("option", { name: /^Embers/ });
  await expect(embers).toContainText("57");
  expect(await list.getByRole("option").count()).toBeLessThan(16);
  await shots(page, "things");
  await embers.click();
  await expect(embers).toHaveAttribute("aria-expanded", "true");
  // Only the members in view are in the page.
  expect(await list.locator("[data-members] [data-thing]").count()).toBeLessThanOrEqual(10);
  await list.locator("[data-members] [data-thing]").nth(2).click();
  await expect(list.locator("[data-members] [aria-selected='true']")).toHaveCount(1);
  await shots(page, "things-open");
  // Shut, a kind says only whose hand is inside it, when an agent's is: no agent, its words and count.
  await pictures.click();
  await expect(pictures).toHaveAttribute("aria-expanded", "false");
  await expect(pictures).toHaveText(/^Pictures\s*173$/);
});

test("time goes both ways: step back, a press on the rail, and the speed the game plays at", async ({
  workbench: page,
}) => {
  await openGame(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  const counter = page.getByLabel("Step counter");
  const back = game.getByRole("button", { name: "Step back" });
  // Nothing has been played: there is nowhere to go back to.
  await expect(back).toBeDisabled();
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  expect((await ipcCalls(page, "engine_play"))[0]).toMatchObject({ rate: 1 });
  await page.evaluate(() => window.__studio.frame(120));
  await expect(counter).toHaveAttribute("data-step", "120");

  // The speed button goes through the speeds, and a playing game goes on at the new one.
  const speed = page.getByTestId("studio-speed");
  await expect(speed).toHaveText("1×");
  await speed.click();
  await expect(speed).toHaveText("2×");
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(2);
  expect((await ipcCalls(page, "engine_play"))[1]).toMatchObject({ rate: 2 });
  await game.getByRole("button", { name: "Pause", exact: true }).click();

  await back.click();
  await expect.poll(() => ipcCalls(page, "engine_seek")).toEqual([{ step: 119 }]);
  await expect(counter).toHaveAttribute("data-step", "119");
  await expect(counter).toContainText("0:01.9");

  // A press a quarter of the way along the played part goes to that moment. Gone back a
  // step, the step after it is still played, and the rail still reaches it.
  const rail = page.getByRole("slider", { name: "Moment of the game" });
  await expect(rail).toHaveAttribute("aria-valuemax", "120");
  const box = (await rail.boundingBox())!;
  // The rail is ten seconds long here: 600 steps across its width.
  const x = box.x + (30 / 600) * box.width;
  await page.mouse.move(x, box.y + box.height / 2);
  await page.mouse.down();
  await expect(rail).toHaveAttribute("aria-valuenow", "30");
  await shots(page, "scrub");
  await page.mouse.up();
  await expect.poll(() => ipcCalls(page, "engine_seek").then((c) => c.at(-1))).toEqual({ step: 30 });
  await expect(counter).toHaveAttribute("data-step", "30");
  // Beyond what has been played there is nothing: a press there goes to its end.
  await page.mouse.click(box.x + 0.9 * box.width, box.y + box.height / 2);
  await expect(counter).toHaveAttribute("data-step", "120");
  expect(await ipcCalls(page, "engine_seek")).toHaveLength(3);
});

test("a click on a thing opens its card beside it: its name, where it is written, its own values to drag", async ({
  workbench: page,
}) => {
  await openGame(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  // The player: centre (120, 118) in game units, y up, on a 960 by 540 picture.
  const at = { x: box.x + (120 / 960) * box.width, y: box.y + (1 - 118 / 540) * box.height };
  await page.mouse.click(at.x, at.y);
  const card = page.getByTestId("studio-card");
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("data-placed", "true");
  // Its name as the scene writes it, and its own part (Player) among its values.
  await expect(card).toContainText("player");
  await expect(card).toContainText("Player");
  await expect(card.getByTestId("studio-thing-source")).toHaveText("demo.toml:5");
  // It sits beside the thing, inside the stage, and not over the thing itself.
  const placed = (await card.boundingBox())!;
  expect(placed.x).toBeGreaterThan(at.x);
  expect(placed.x - at.x).toBeLessThan(80);
  const stage = (await page.getByTestId("studio-surface").boundingBox())!;
  expect(placed.y).toBeGreaterThanOrEqual(stage.y);

  // In brief: what the game itself declares, in plain words; the engine's parts on request.
  await expect(card.getByText("Vy", { exact: true })).toBeVisible();
  await expect(card.getByRole("checkbox", { name: "Player grounded" })).toBeChecked();
  await expect(card.getByRole("region", { name: "Transform" })).toHaveCount(0);
  await shots(page, "card");

  // A value has a slider only between ends the engine declares, a few whole values are
  // offered as themselves, and a number with nothing declared is a plain field.
  await expect(card.getByRole("slider")).toHaveCount(1);
  const lives = card.getByRole("radiogroup", { name: "Player lives" });
  await expect(lives.getByRole("radio")).toHaveText(["1", "2", "3"]);
  await expect(lives.getByRole("radio", { name: "3" })).toBeChecked();
  await lives.getByRole("radio", { name: "2" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({ component: "Player", field: "lives", value: { kind: "int", value: 2 } });
  // Moving the slider writes to the running game.
  const slider = card.getByRole("slider", { name: "Player vy slider" });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({
      entity: "e3.0",
      component: "Player",
      field: "vy",
      value: { kind: "number" },
    });

  // What was set while the game runs is kept: written to the scene and marked on the rail.
  await expect
    .poll(() => ipcCalls(page, "engine_keep_value").then((c) => c.at(-1)))
    .toMatchObject({ scene: "demo.toml", name: "player", component: "Player", field: "vy" });
  await expect(page.locator("[data-set]")).toHaveCount(2);
  await expect(page.locator("[data-set]").last()).toContainText("You set player Player.vy");

  // Where it is and how big are fields; an engine part is one line that says what it is and
  // opens in place for the rest.
  await expect(card.getByRole("textbox", { name: "Transform x" })).toHaveValue("120.0");
  await expect(card.getByRole("textbox", { name: "Rect w" })).toHaveValue("36");
  const rect = card.getByRole("button", { name: /^Rect · 36×36$/ });
  await expect(rect).toHaveAttribute("aria-expanded", "false");
  await expect(card.getByRole("textbox", { name: "Rect layer" })).toHaveCount(0);
  await rect.click();
  await expect(card.getByRole("textbox", { name: "Rect layer" })).toBeVisible();
  await rect.click();
  await expect(card.getByRole("textbox", { name: "Rect layer" })).toHaveCount(0);
  // Never taller than about half the view.
  const [cardBox, stageBox] = [
    (await card.boundingBox())!,
    (await surface(page).locator("[data-stage]").boundingBox())!,
  ];
  expect(cardBox.height).toBeLessThanOrEqual(stageBox.height / 2 + 1);

  // The card follows the game's values while it plays, and holds still.
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(40));
  await expect(card.getByRole("textbox", { name: "Transform x" })).toHaveValue("200.0");
  expect((await card.boundingBox())!.x).toBe(placed.x);
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Pause", exact: true }).click();

  // Where it is written opens that line among the files.
  await card.getByTestId("studio-thing-source").click();
  await expect(page.getByRole("tab", { name: "demo.toml" })).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tablist", { name: "Views of the game" }).getByRole("tab", { name: "Code" }),
  ).toHaveAttribute("aria-selected", "true");
});

test("empty sky closes the card, and a docked inspector takes its place", async ({ workbench: page }) => {
  await openGame(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  await page.mouse.click(box.x + (120 / 960) * box.width, box.y + (1 - 118 / 540) * box.height);
  const card = page.getByTestId("studio-card");
  await expect(card).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.showInspector");
  });
  await expect(card).toHaveCount(0);
  const docked = page.locator('section[aria-label="Inspector"]');
  await expect(docked.getByRole("textbox", { name: "Transform x" })).toHaveValue("120.0");
  await expect(docked.getByTestId("studio-thing-source")).toHaveText("demo.toml:5");
  await page.evaluate(async () => {
    const path = "/src/workbench/contributions.ts";
    (await import(/* @vite-ignore */ path)).toolWindowService().hide("studio.inspector");
  });
  await expect(card).toBeVisible();
  await page.mouse.click(box.x + 0.5 * box.width, box.y + 0.1 * box.height);
  await expect(card).toHaveCount(0);
});

test("over the game the player's keys work: Space plays, comma and period step, Escape lets go of the pick", async ({
  workbench: page,
}) => {
  await openGame(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  const counter = page.getByLabel("Step counter");
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  // The pointer is over the game; nothing in it has the focus.
  await page.mouse.move(box.x + 0.5 * box.width, box.y + 0.1 * box.height);
  await page.keyboard.press("Period");
  await page.keyboard.press("KeyL");
  await expect(counter).toHaveAttribute("data-step", "2");
  await page.keyboard.press("Comma");
  await expect(counter).toHaveAttribute("data-step", "1");
  await page.keyboard.press("Space");
  await expect(game.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.keyboard.press("KeyK");
  await expect(game.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  // On a button of the transport Space is one press, not the button's and the shortcut's both.
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect(game.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(game.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  expect(await ipcCalls(page, "engine_play")).toHaveLength(2);
  expect(await ipcCalls(page, "engine_pause")).toHaveLength(2);

  // Typed into the composer, the same keys are letters.
  const say = page.getByRole("textbox", { name: "Message" });
  await say.click();
  await page.keyboard.type("l, k. j");
  await expect(say).toContainText("l, k. j");
  await expect(counter).toHaveAttribute("data-step", "1");

  // Escape lets go of the picked thing; with nothing picked it is not this view's key.
  await page.mouse.click(box.x + (120 / 960) * box.width, box.y + (1 - 118 / 540) * box.height);
  await expect(page.getByTestId("studio-card")).toBeVisible();
  await page.mouse.move(box.x + 0.5 * box.width, box.y + 0.1 * box.height);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("studio-card")).toHaveCount(0);
  // The click also gave the game the keyboard; Escape once more gives it back.
  await expect(page.getByTestId("studio-hint")).toContainText("Keys go to the game");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("studio-hint")).toContainText("Click to play");

  // Away from the game the keys are not the game's.
  await page.mouse.move(box.x + 20, 10);
  await page.keyboard.press("Period");
  await expect(counter).toHaveAttribute("data-step", "1");
});

test("a change on trial: before and after under one divider, then Keep or Not this one", async ({
  workbench: page,
}) => {
  await openGame(page);
  await expect(display(page)).toHaveAttribute("data-step", "0");
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(120));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(display(page)).toHaveAttribute("data-step", "120");
  const trial = page.getByRole("group", { name: "A change on trial" });
  await expect(trial).toHaveCount(0);

  // Something other than the person changed a file of the game.
  await changeOnTrial(page, ["demo.luau"]);
  await expect(trial).toContainText("1 change on trial");
  // The change waits in the conversation, above the composer, and is marked on the rail.
  await expect(
    page.locator('[data-toolwindow="agents"]').getByRole("group", { name: "A change on trial" }),
  ).toBeVisible();
  await expect(page.locator("footer").getByRole("group", { name: "A change on trial" })).toHaveCount(0);
  await expect(page.locator("[data-trial]")).toBeVisible();
  // Once the files have been quiet for a moment the change shows itself, before and after.
  const compare = trial.getByRole("button", { name: "Compare" });
  await expect(compare).toHaveAttribute("aria-pressed", "true");
  const before = page.getByRole("img", { name: "The game before the change" });
  await expect(before).toHaveAttribute("data-step", "120");
  // The kept game is drawn left of the divider only, over the same picture box.
  const divider = page.getByRole("slider", { name: "Divider between before and after" });
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  const box = (await display(page).boundingBox())!;
  expect(await before.boundingBox()).toEqual(box);
  expect(await before.evaluate((el) => (el as HTMLElement).style.clipPath)).toBe("inset(0px 50% 0px 0px)");
  await shots(page, "trial");

  // The divider is dragged, and moved with the arrow keys.
  const grip = (await divider.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.25, grip.y + 120, { steps: 4 });
  await page.mouse.up();
  await expect(divider).toHaveAttribute("aria-valuenow", "25");
  await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "27");
  // A drag is not a click on the game: nothing was picked.
  await expect(page.getByTestId("studio-card")).toHaveCount(0);

  // A step of the game on disk takes the kept game along.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.step");
  });
  await expect(display(page)).toHaveAttribute("data-step", "121");
  await expect(before).toHaveAttribute("data-step", "121");

  await trial.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(trial).toHaveCount(0);
  await expect(before).toHaveCount(0);
  expect(await page.evaluate(() => window.__studio.trialEnded)).toBe("kept");

  // The other way: the kept files come back, with no question asked.
  await changeOnTrial(page, ["demo.luau", "scene.toml"]);
  await expect(trial).toContainText("2 changes on trial");
  await trial.getByRole("button", { name: "Not these" }).click();
  await expect(trial).toHaveCount(0);
  expect(await page.evaluate(() => window.__studio.trialEnded)).toBe("putBack");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // No question was asked because it can be taken back, here and with Cmd/Ctrl+Z over the game.
  const undo = page.getByRole("group", { name: "A change put back" });
  await expect(undo).toContainText("2 files put back");
  await expect(surface(page).locator('[data-decision="putBack"]')).toContainText("You put back 2 files");
  await display(page).hover();
  // The key never undoes a decision unannounced: the rail says which one first.
  await page.keyboard.press("ControlOrMeta+z");
  const asking = surface(page).locator('[data-asking="putBack"]');
  await expect(asking).toContainText("Undo: put back 2 files · press again");
  await expect(trial).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(asking).toHaveCount(0);
  await expect(trial).toContainText("2 changes on trial");
  await expect(surface(page).locator('[data-decision="broughtBack"]')).toHaveCount(1);
  // Redo is the same: the key says which decision it would make again first, and the second press makes it.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(asking).toContainText("Redo: put back 2 files · press again");
  await expect(trial).toContainText("2 changes on trial");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(asking).toHaveCount(0);
  await expect(trial).toHaveCount(0);
  await expect(surface(page).locator('[data-decision="putBack"]')).toHaveCount(2);
  // And taken back again, as before.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(asking).toContainText("Undo: put back 2 files · press again");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(trial).toContainText("2 changes on trial");
  await trial.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(surface(page).locator('[data-decision="kept"]')).toHaveCount(2);
  // What happened to the change is said on the thread, never in a message over the corner.
  await expect(page.getByRole("status").filter({ hasText: "reloaded" })).toHaveCount(0);
});

test("the arrow keys move the picked thing, and the new place is kept", async ({ workbench: page }) => {
  await openGame(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  // The player: centre (120, 118) in game units, y up, on a 960 by 540 picture.
  await page.mouse.click(box.x + (120 / 960) * box.width, box.y + (1 - 118 / 540) * box.height);
  await expect(page.getByTestId("studio-card")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({ entity: "e3.0", component: "Transform", field: "x", value: { value: 121 } });
  await page.keyboard.press("Shift+ArrowUp");
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({ component: "Transform", field: "y" });
  await expect
    .poll(() => ipcCalls(page, "engine_keep_value").then((c) => c.map((k) => k.field)))
    .toEqual(expect.arrayContaining(["x", "y"]));
  // In the line where a person writes, the arrows move the caret and nothing else.
  await trackInputActions(page, ["studio.nudge.left"]);
  const sets = (await ipcCalls(page, "engine_set")).length;
  const say = page.getByRole("textbox", { name: "Message" });
  await say.click();
  await page.keyboard.type("faster");
  await page.keyboard.press("ArrowLeft");
  await inputHandled(page);
  expect((await ipcCalls(page, "engine_set")).length).toBe(sets);
});

test("there is one composer: beside the game, and the same one beside the code", async ({ workbench: page }) => {
  await openGame(page);
  const composers = page.getByRole("textbox", { name: "Message" });
  await expect(composers).toHaveCount(1);
  // Under the game is time only: nothing to write in.
  await expect(page.locator("footer").getByRole("textbox")).toHaveCount(0);
  await expect(page.locator('[data-toolwindow="agents"]').getByRole("textbox", { name: "Message" })).toHaveCount(1);
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  expect(await composers.count()).toBeLessThanOrEqual(1);
});

test("the conversation takes the window when asked, as a column in the middle, and gives it back", async ({
  workbench: page,
}) => {
  await openGame(page);
  const column = page.locator('[data-toolwindow="agents"]');
  const text = column.getByRole("textbox", { name: "Message" });
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  const width = async (of: ReturnType<Page["locator"]>) => (await of.boundingBox())!.width;
  const only = () =>
    page.evaluate(async () => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction("studio.layout.focus");
    });
  const wide = page.viewportSize()!.width;
  await expect(text).toBeVisible();
  const beside = await width(column);

  // Conversation only: the same window and the same place to write, a column in the middle.
  await page.keyboard.press("Meta+Alt+KeyC");
  await expect(surface(page)).toBeHidden();
  await expect(tab("Game")).toHaveAttribute("aria-selected", "false");
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(1);
  await expect.poll(() => width(text)).toBeGreaterThan(400);
  const alone = (await text.boundingBox())!;
  expect(alone.width).toBeLessThanOrEqual(760);
  expect(Math.abs(alone.x + alone.width / 2 - wide / 2)).toBeLessThan(40);
  await shots(page, "conversation-only");

  // The same key gives the window back as it was.
  await page.keyboard.press("Meta+Alt+KeyC");
  await expect(tab("Game")).toHaveAttribute("aria-selected", "true");
  await expect(surface(page)).toBeVisible();
  expect(Math.abs((await width(column)) - beside)).toBeLessThanOrEqual(2);

  // From the files it goes back to the files, and a view's name leaves it too.
  await tab("Code").click();
  const docked = page.locator('[data-toolwindow="studio.game"]');
  await expect(docked.getByTestId("studio-surface")).toBeVisible();
  await only();
  await expect(docked).toBeHidden();
  await expect.poll(() => width(text)).toBeGreaterThan(400);
  await only();
  await expect(tab("Code")).toHaveAttribute("aria-selected", "true");
  await expect(docked.getByTestId("studio-surface")).toBeVisible();
  await only();
  await expect(docked).toBeHidden();
  await tab("Game").click();
  await expect(surface(page)).toBeVisible();
  await expect(text).toBeVisible();
  expect(Math.abs((await width(column)) - beside)).toBeLessThanOrEqual(2);
});

test("the paused game is looked at closer and moved about, and a thing is copied or taken out by hand", async ({
  workbench: page,
}) => {
  await openGame(page);
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const fitted = (await picture.boundingBox())!;
  const zoom = surface(page).getByRole("button", { name: /^\d+%$/ });
  await expect(zoom).toHaveCount(0);

  // The wheel looks closer about the pointer: what is under it stays under it.
  const at = { x: fitted.x + fitted.width * 0.25, y: fitted.y + fitted.height * 0.5 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, -400);
  await expect(zoom).toBeVisible();
  const close = (await picture.boundingBox())!;
  expect(close.width).toBeGreaterThan(fitted.width * 1.5);
  // The picture is whole in shape, and the quarter point is where the pointer is.
  expect(Math.abs(close.width / close.height - 960 / 540)).toBeLessThan(0.02);
  expect(Math.abs(close.x + close.width * 0.25 - at.x)).toBeLessThan(2);

  // Dragging with the middle button moves it, and is not a pick.
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(at.x + 60, at.y);
  await page.mouse.up({ button: "middle" });
  expect(Math.abs((await picture.boundingBox())!.x - (close.x + 60))).toBeLessThan(2);
  await expect(page.getByTestId("studio-card")).toHaveCount(0);

  // The whole game again, by its key and by the readout.
  await page.keyboard.press("ControlOrMeta+0");
  await expect(zoom).toHaveCount(0);
  expect(Math.abs((await picture.boundingBox())!.width - fitted.width)).toBeLessThan(1);

  // Right-click on a thing picks it and offers what can be done with it.
  // The player: centre (120, 118) in game units, y up, on a 960 by 540 picture.
  const player = { x: fitted.x + (120 / 960) * fitted.width, y: fitted.y + (1 - 118 / 540) * fitted.height };
  await page.mouse.click(player.x, player.y, { button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([/^Frame/, /^Show in Code/, /^Why\?/, /^Duplicate/, /^Delete/]);
  // It opens beside the thing, never over it.
  const [thingBox, menuBox] = [(await page.locator("[data-entity]").boundingBox())!, (await menu.boundingBox())!];
  expect(menuBox.x).toBeGreaterThanOrEqual(thingBox.x + thingBox.width);
  // The menu is the card in short: never both at once.
  await expect(page.getByTestId("studio-card")).toHaveCount(0);
  await menu.getByRole("menuitem", { name: /^Frame/ }).click();
  await expect(zoom).toBeVisible();
  // The thing is in the middle of the stage now.
  const stage = (await surface(page).locator("[data-stage]").boundingBox())!;
  const framedPicture = (await picture.boundingBox())!;
  const cx = framedPicture.x + (120 / 960) * framedPicture.width;
  expect(Math.abs(cx - (stage.x + stage.width / 2))).toBeLessThan(stage.width * 0.2);
  await zoom.click();
  await expect(zoom).toHaveCount(0);

  // A copy and a removal are edits of the scene file, each one step. The running game shows
  // them at once, where it stands: it is not started again.
  const things = page.getByTestId("studio-things");
  const count = Number((await things.textContent())!.match(/\d+/)![0]);
  const resets = (await ipcCalls(page, "engine_reset")).length;
  // Over the game, clear of the picked thing's card.
  await picture.hover({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+d");
  await expect
    .poll(() => ipcCalls(page, "engine_edit_thing").then((c) => c.at(-1)))
    .toMatchObject({ scene: "demo.toml", name: "player", copy: true, at: [136, 102], entity: "e3.0" });
  await expect(surface(page).locator('[data-decision="copied"]')).toContainText("Duplicated player");
  await expect(things).toHaveText(`${count + 1}`);
  // The copy is the picked thing now, at its own place.
  await expect(page.getByTestId("studio-card").getByRole("textbox", { name: "Transform x" })).toHaveValue("136.0");
  // Back to the first one, by a point of it the copy does not cover.
  await page.mouse.click(player.x - (15 / 960) * fitted.width, player.y + (14 / 540) * fitted.height);
  await expect(page.getByTestId("studio-card").getByRole("textbox", { name: "Transform x" })).toHaveValue("120.0");
  await expect(page.getByTestId("studio-card")).toBeVisible();
  await picture.hover({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Backspace");
  await expect
    .poll(() => ipcCalls(page, "engine_edit_thing").then((c) => c.at(-1)))
    .toMatchObject({ name: "player", copy: false, at: null });
  await expect(surface(page).locator('[data-decision="removed"]')).toContainText("Deleted player");
  await expect(page.getByTestId("studio-card")).toHaveCount(0);
  await expect(things).toHaveText(`${count}`);
  expect((await ipcCalls(page, "engine_reset")).length).toBe(resets);
});

type Setting = [value: string, name: string, description?: string][];
const setting = (id: string, name: string, category: string, current: string, values: Setting) => ({
  id,
  name,
  category,
  description: null,
  current,
  via: "option",
  values: values.map(([value, label, description]) => ({ value, name: label, description: description ?? null })),
});

/** The agent a new conversation starts with, with the settings it reports, in a column that wide. */
async function giveAgent(
  page: Page,
  id: string,
  name: string,
  config: unknown[],
  width: number,
  /** The effort each model has, by model: a new conversation reads it from here. */
  thoughtLevels: Record<string, unknown[]> = {},
) {
  await page.evaluate(
    async ({ id, name, config, width, thoughtLevels }) => {
      const provider = {
        id,
        name,
        command: id,
        program: id,
        args: [],
        defaultProgram: null,
        defaultArgs: [],
        loginHint: null,
        commandOverridden: false,
        commandEditable: true,
        commandReadOnlyReason: null,
        installed: true,
        env: {},
        commands: [],
        source: { kind: "custom" },
        config,
        thoughtLevels,
      };
      const agents = "/src/features/agents/store.ts";
      const windows = "/src/workbench/toolwindows/store.ts";
      window.__ipc.handlers.agent_providers = () => [provider];
      // The list of models is fresh and may next be asked for in ten seconds: the state that
      // used to be said under the models as "Refresh in 10s".
      window.__ipc.handlers.agent_refresh_models = () => ({
        provider: id,
        config,
        thoughtLevels,
        refreshing: false,
        refreshedAtMs: Date.now(),
        retryAtMs: Date.now() + 10_000,
        error: null,
      });
      const store = await import(/* @vite-ignore */ agents);
      store.useAgents.setState({ loaded: true, providers: [provider] });
      store.updateDraft({ provider: id, config: {}, routeId: null });
      (await import(/* @vite-ignore */ windows)).setToolWindowSize("right", width);
    },
    { id, name, config, width, thoughtLevels },
  );
}

test("in a narrow column the composer names its agent whole, on one line", async ({ workbench: page }) => {
  await openGame(page);
  // An agent with a model to choose: the two share the composer's row.
  await giveAgent(
    page,
    "opencode",
    "OpenCode",
    [
      setting("model", "Model", "model", "big", [["big", "OpenCode/Big Pickle"]]),
      setting("access", "Access", "approval", "ask", [
        ["ask", "Ask first"],
        ["bypass", "Full access"],
      ]),
    ],
    330,
  );
  const column = page.locator('[data-toolwindow="agents"]');
  await expect.poll(async () => Math.round((await column.boundingBox())!.width)).toBeLessThanOrEqual(332);
  const agent = column.getByRole("button", { name: "Agent" });
  await expect(agent).toContainText("OpenCode");
  // Whole: nothing of the name is cut, on one line, and in words only: no maker's mark.
  const fit = await agent.evaluate((el) => {
    const cut = [el, ...el.querySelectorAll("*")].some((e) => e.scrollWidth > e.clientWidth + 1);
    return { cut, height: el.getBoundingClientRect().height };
  });
  expect(fit.cut).toBe(false);
  expect(fit.height).toBeLessThan(30);
  await expect(agent.locator("svg:visible")).toHaveCount(0);
  const send = await column.getByRole("button", { name: "Start" }).boundingBox();
  // The agent's other setting is a control of the row, in plain words, not a row of the model's menu.
  await expect(column.getByRole("button", { name: "Agent settings" })).toHaveCount(0);
  await expect(column.getByRole("button", { name: "Mode", exact: true })).toHaveText("Asks first");
  await column.getByRole("button", { name: "Model" }).click();
  const popup = page.getByRole("dialog", { name: "Model" });
  await expect(popup.getByRole("option")).toHaveCount(1);
  await expect(popup).not.toContainText("Access");
  await page.keyboard.press("Escape");
  // And the row still ends in its send button, inside the column.
  const box = (await column.boundingBox())!;
  expect(send!.x + send!.width).toBeLessThanOrEqual(box.x + box.width);
});

test("the composer's row reads agent, model, effort, mode, and each opens a menu of its own", async ({
  workbench: page,
}) => {
  await openGame(page);
  // What Codex reports: a permission mode and a plan switch besides the model and its effort.
  const effort = setting("reasoning_effort", "Reasoning", "thought_level", "low", [
    ["low", "Low"],
    ["medium", "Medium"],
    ["high", "High"],
  ]);
  const efforts = { sol: [effort], luna: [effort], terra: [effort] };
  const codex = [
    setting("model", "Model", "model", "sol", [
      ["sol", "GPT-6.1-Sol"],
      ["luna", "GPT-6.1-Luna"],
      ["terra", "GPT-6.1-Terra"],
    ]),
    setting("mode", "Mode", "mode", "configured", [
      ["read-only", "Read Only", "Reads files; asks before editing or running anything that writes"],
      ["ask", "Ask", "Edits in the workspace; asks before running commands it doesn't trust"],
      ["auto", "Auto", "Edits and runs commands in the workspace; asks to go beyond it"],
      ["full-access", "Full Access", "Edits and runs anything, with network access, without asking"],
      ["configured", "Configured", "Uses the permissions configured by Codex"],
    ]),
    setting("collaboration_mode", "Collaboration mode", "collaboration_mode", "default", [
      ["default", "Default", "Execute changes directly"],
      ["plan", "Plan", "Plan before making changes"],
    ]),
  ];
  const column = page.locator('[data-toolwindow="agents"]');
  const control = (name: string) => column.getByRole("button", { name, exact: true });
  const say = column.getByRole("textbox", { name: "Message" });
  const row = ["Agent", "Model", "Effort", "Mode"];
  // 330 is the width the conversation has beside a game.
  for (const width of [420, 330, 280]) {
    await giveAgent(page, "codex", "Codex", codex, width, efforts);
    await expect.poll(async () => Math.round((await column.boundingBox())!.width)).toBeLessThanOrEqual(width + 2);
    // The row says the mode's short name; the whole one is in the menu and on hover.
    await expect(control("Mode")).toHaveText("Default");
    await expect(control("Mode")).toHaveAttribute("title", "Mode: As Codex is set up");
    // One sentence, left to right, on one line; only a column narrower than usual takes a second.
    const boxes = [];
    for (const name of row) boxes.push((await control(name).boundingBox())!);
    for (let i = 1; i < boxes.length; i++) {
      const [before, after] = [boxes[i - 1]!, boxes[i]!];
      const sameLine = Math.abs(after.y - before.y) < 4;
      if (width >= 330) expect(sameLine, `${row[i]} at ${width}`).toBe(true);
      expect(sameLine ? after.x >= before.x + before.width - 1 : after.y > before.y).toBe(true);
    }
    // Nothing is cut, at any width, and the row stays inside the column.
    const edge = (await column.boundingBox())!;
    for (const name of row) {
      const cut = await control(name).evaluate((el) =>
        [el, ...el.querySelectorAll("*")].some((e) => e.scrollWidth > e.clientWidth + 1),
      );
      expect(cut, `${name} at ${width}`).toBe(false);
    }
    expect(boxes.at(-1)!.x + boxes.at(-1)!.width).toBeLessThanOrEqual(edge.x + edge.width);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await column.screenshot({ path: `${SHOTS}/composer-row-${width}.png`, animations: "disabled" });
    }
  }
  await giveAgent(page, "codex", "Codex", codex, 330, efforts);
  await expect.poll(async () => Math.round((await column.boundingBox())!.width)).toBeGreaterThan(320);
  await shots(page, "composer-row");

  // A menu opens above the composer and inside the conversation's column: the text being
  // written stays in view, and the game beside it is not covered.
  const placed = async (menu: ReturnType<Page["locator"]>) => {
    // A menu that grew (the question in it) is put back above the text a frame later.
    await expect
      .poll(async () => {
        const [box, text] = [(await menu.boundingBox())!, (await say.boundingBox())!];
        return box.y + box.height - text.y;
      })
      .toBeLessThanOrEqual(0);
    const [box, text, edge] = [(await menu.boundingBox())!, (await say.boundingBox())!, (await column.boundingBox())!];
    expect(box.y + box.height).toBeLessThanOrEqual(text.y);
    expect(box.x).toBeGreaterThanOrEqual(edge.x);
    expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width);
    return box;
  };

  // The model's menu lists models: no settings above them, no search for three, no refresh under them.
  await control("Model").click();
  const models = page.getByRole("dialog", { name: "Model" });
  await expect(models.getByRole("option")).toHaveText(["GPT-6.1-Sol", "GPT-6.1-Luna", "GPT-6.1-Terra"]);
  await expect(models).not.toContainText(/Mode\b|Collaboration|Configured|Refresh/);
  await expect(models.getByRole("textbox")).toHaveCount(0);
  await expect(models.getByRole("button")).toHaveCount(0);
  // It starts at its control's left edge.
  expect(Math.abs((await placed(models)).x - (await control("Model").boundingBox())!.x)).toBeLessThan(2);
  await studioPicturesReady(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/composer-model-menu.png`, animations: "disabled" });
  // Arrows move through it, and a choice puts the caret back in the text.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(control("Model")).toHaveText("GPT-6.1-Luna");
  await expect(say).toBeFocused();

  // The mode is one list in plain words: the permissions and the plan switch together.
  await control("Mode").click();
  const modes = page.getByRole("listbox", { name: "Mode" });
  const menu = page.locator("[data-popup]").filter({ has: modes });
  await expect(modes.getByRole("option")).toHaveCount(6);
  await expect(modes.getByRole("option", { selected: true })).toContainText("As Codex is set up");
  await expect(modes.getByRole("option", { selected: true })).toBeFocused();
  for (const word of ["Asks first", "On trial", "Edits and runs freely", "Never asks", "Plans only"])
    await expect(modes.getByRole("option", { name: word })).toBeVisible();
  await expect(menu).toContainText("What its changes become");
  // Each row says what it does, whole; the menu is wider than what is left of its control, so
  // it ends at the composer's right edge instead of reaching over the game.
  expect(
    await modes.evaluate((el) => [...el.querySelectorAll("*")].some((e) => e.scrollWidth > e.clientWidth + 1)),
  ).toBe(false);
  await placed(menu);
  await studioPicturesReady(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/composer-mode-menu.png`, animations: "disabled" });
  // Typing finds a row, and Esc leaves the mode as it was, with the caret in the text.
  await page.keyboard.type("pl");
  await expect(modes.getByRole("option", { name: "Plans only" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(modes).toHaveCount(0);
  await expect(control("Mode")).toHaveText("Default");
  await expect(say).toBeFocused();

  // The mode that never asks says so, and asks once, in the menu, before it is chosen.
  await control("Mode").click();
  const never = modes.getByRole("option", { name: "Never asks" });
  await expect(never).toContainText(
    "Changes and runs anything without asking. Changes in the game still wait for your Keep.",
  );
  await never.click();
  await expect(modes).toContainText("Let it work this way in this game?");
  await expect(modes.getByRole("button", { name: "Keep asking" })).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await placed(menu);
  await studioPicturesReady(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/composer-mode-never-asks.png`, animations: "disabled" });
  await page.keyboard.press("Enter");
  await expect(modes).not.toContainText("Let it work this way");
  await expect(control("Mode")).toHaveText("Default");
  await never.click();
  await modes.getByRole("button", { name: "Allow it here" }).click();
  await expect(control("Mode")).toHaveText("Never asks");
  const config = () =>
    page.evaluate(async () => {
      const agents = "/src/features/agents/store.ts";
      return (await import(/* @vite-ignore */ agents)).useAgents.getState().draft.config;
    });
  expect(await config()).toMatchObject({ mode: "full-access" });

  // Shift+Tab in the text steps through the same list, in the frame's order: after the last
  // (Never asks), the first, the plan.
  await expect(say).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(control("Mode")).toHaveText("Plans only");
  expect(await config()).toMatchObject({ collaboration_mode: "plan" });
  await page.keyboard.press("Shift+Tab");
  // Choosing a permission ends the planning.
  await expect(control("Mode")).toHaveText("Asks first");
  expect(await config()).toMatchObject({ mode: "read-only", collaboration_mode: "default" });

  await control("Effort").click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(control("Effort")).toHaveText("High");
  await expect(say).toBeFocused();
});

test("a pinch looks closer, and Space held while dragging moves the view without playing", async ({
  workbench: page,
}) => {
  await openGame(page);
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const fitted = (await picture.boundingBox())!;
  const at = { x: fitted.x + fitted.width / 2, y: fitted.y + fitted.height / 2 };
  await page.mouse.move(at.x, at.y);

  // A pinch arrives as a wheel with Control held: finer steps than a wheel notch.
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  const zoom = surface(page).getByRole("button", { name: /^\d+%$/ });
  await expect(zoom).toBeVisible();
  // This game is larger than the stage, so fitted to it; the pinch lands on one to one.
  const close = (await picture.boundingBox())!;
  expect(close.width).toBeCloseTo(960, 0);
  await expect(zoom).toHaveText("100%");
  // About the pointer: the middle stays the middle.
  expect(Math.abs(close.x + close.width / 2 - at.x)).toBeLessThan(2);

  // Space held, a drag moves the view; the game does not start playing and nothing is picked.
  await page.keyboard.down("Space");
  await page.mouse.down();
  await page.mouse.move(at.x - 80, at.y + 30, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  // The view is where the drag left it once the picture has been drawn there.
  await expect
    .poll(async () => {
      const moved = (await picture.boundingBox())!;
      return Math.abs(moved.x - (close.x - 80)) + Math.abs(moved.y - (close.y + 30));
    })
    .toBeLessThan(3);
  expect(await ipcCalls(page, "engine_play")).toHaveLength(0);
  await expect(page.getByTestId("studio-card")).toHaveCount(0);

  // Pressed and let go without a drag, Space plays as it always did, and a playing game is whole.
  await page.keyboard.press("Space");
  await expect.poll(() => ipcCalls(page, "engine_play").then((c) => c.length)).toBe(1);
  await expect(zoom).toHaveCount(0);
});

test("the picked thing is moved, sized and turned by hand, and several are picked and moved as one", async ({
  workbench: page,
}) => {
  await openGame(page);
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  const scale = box.width / 960;
  // The player: centre (120, 118), 36 by 36, in game units, y up.
  const player = { x: box.x + 120 * scale, y: box.y + (540 - 118) * scale };
  await page.mouse.click(player.x, player.y);
  const pin = page.locator("[data-entity]");
  await expect(pin).toHaveAttribute("data-entity", "e3.0");
  const set = (field: string) =>
    ipcCalls(page, "engine_set").then((calls) => calls.filter((c) => c.field === field).at(-1));

  // Dragging its body moves it: 40 px right and 20 up, in the game's units.
  await page.mouse.move(player.x, player.y);
  await page.mouse.down();
  await page.mouse.move(player.x + 40, player.y - 20, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(() => set("x"))
    .toMatchObject({ entity: "e3.0", component: "Transform", value: { value: +(120 + 40 / scale).toFixed(4) } });
  await expect.poll(() => set("y")).toMatchObject({ value: { value: +(118 + 20 / scale).toFixed(4) } });
  // Kept like a value set by hand: written to the scene, a mark on the rail, and still picked.
  await expect.poll(() => ipcCalls(page, "engine_keep_value").then((c) => c.map((k) => k.field))).toEqual(["x", "y"]);
  await expect(pin).toHaveAttribute("data-entity", "e3.0");

  // Cmd/Ctrl held snaps nothing: the frame has no such key, and the place is the hand's own.
  const was = ((await set("x")) as { value: { value: number } }).value.value;
  const now = (await pin.boundingBox())!;
  const mid = { x: now.x + now.width / 2, y: now.y + now.height / 2 };
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.move(mid.x + 13, mid.y, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up("ControlOrMeta");
  await expect
    .poll(async () => ((await set("x")) as { value: { value: number } }).value.value)
    .toBeCloseTo(was + 13 / scale, 3);

  // S: corners to size it. The right-hand corner dragged out by half its half-width.
  await picture.hover({ position: { x: 5, y: 5 } });
  await page.keyboard.press("s");
  const corner = page.locator('[data-corner="es"]:not([data-mark])');
  await expect(corner).toBeVisible();
  const c = (await corner.boundingBox())!;
  const half = (await pin.boundingBox())!.width / 2;
  await page.mouse.move(c.x + 3, c.y + 3);
  await page.mouse.down();
  await page.mouse.move(c.x + 3 + half / 2, c.y + 3, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => ((await set("w")) as { value: { value: number } } | undefined)?.value.value)
    .toBeGreaterThan(48);
  expect(((await set("w")) as { component: string }).component).toBe("Rect");
  // M: back to moving; the corners stay marked and no longer size it.
  await picture.hover({ position: { x: 5, y: 5 } });
  await page.keyboard.press("m");
  await expect(corner).toHaveCount(0);

  // Shift-click adds a thing; a box drawn on the game picks what it touches.
  await page.mouse.click(box.x + 5, box.y + 5);
  await expect(pin).toHaveCount(0);
  await page.mouse.move(box.x + 2, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height - 2, { steps: 5 });
  await expect(surface(page).locator('[class*="band"]')).toBeVisible();
  await page.mouse.up();
  await expect(pin).toHaveCount(1);
  const picked = await page.locator("[data-also]").count();
  expect(picked).toBeGreaterThan(0);
  // The arrows move all of them, one write each.
  const before = (await ipcCalls(page, "engine_set")).length;
  await picture.hover({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await ipcCalls(page, "engine_set")).length - before).toBe(picked + 1);
});

test("G grabs the picked thing until a click, the physics are shown over the paused game, and a value has its own menu", async ({
  workbench: page,
}) => {
  await openGame(page);
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  const scale = box.width / 960;
  const player = { x: box.x + 120 * scale, y: box.y + (540 - 118) * scale };
  await page.mouse.click(player.x, player.y);
  const pin = page.locator("[data-entity]");
  await expect(pin).toHaveCount(1);
  const xs = () => ipcCalls(page, "engine_set").then((calls) => calls.filter((c) => c.field === "x"));

  // G: the thing follows the pointer with no button held; Escape puts it back.
  await page.keyboard.press("g");
  await page.mouse.move(player.x + 50, player.y, { steps: 3 });
  await expect
    .poll(async () => (await xs()).at(-1))
    .toMatchObject({ value: { value: +(120 + 50 / scale).toFixed(4) } });
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await xs()).at(-1)).toMatchObject({ value: { value: 120 } });
  expect(await ipcCalls(page, "engine_keep_value")).toHaveLength(0);
  // Still picked: the Escape ended the grab, it did not let go of the thing.
  await expect(pin).toHaveCount(1);
  // Again, and a click keeps it; the click is not a pick of what is under the pointer.
  await page.mouse.move(player.x, player.y);
  await page.keyboard.press("g");
  await page.mouse.move(player.x + 30, player.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(() => ipcCalls(page, "engine_keep_value").then((c) => c.map((k) => k.field))).toEqual(["x"]);
  await expect(pin).toHaveAttribute("data-entity", "e3.0");

  // A value's own menu: Reset takes it back to what the component declares.
  const card = page.getByTestId("studio-card");
  await card.getByText("Vy", { exact: true }).click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([/^Why\?/, /^Copy/, /^Paste/, /^Reset/]);
  await menu.getByRole("menuitem", { name: /^Reset/ }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({ component: "Player", field: "vy", value: { kind: "number", value: 0 } });

  // Cmd/Ctrl+Enter in a field: the value goes to the scene at once, not a moment later.
  const vy = card.getByRole("textbox", { name: "Player vy" });
  await vy.fill("5");
  await vy.press("ControlOrMeta+Enter");
  await expect
    .poll(() => ipcCalls(page, "engine_keep_value").then((c) => c.filter((k) => k.field === "vy").at(-1)), {
      timeout: 400,
    })
    .toMatchObject({ value: { value: 5 } });

  // Right-click on empty game: the view's menu, with the physics as a toggle.
  await page.mouse.click(box.x + 6, box.y + 6);
  await page.mouse.click(box.x + 6, box.y + 6, { button: "right" });
  await expect(menu.getByRole("menuitem")).toHaveText([/^Zoom to fit/, /^Actual size/]);
  const physics = menu.getByRole("menuitemcheckbox", { name: /^Physics/ });
  await expect(physics).toHaveAttribute("aria-checked", "false");
  await physics.click();
  await expect.poll(() => page.evaluate(() => window.__studio.overlay)).toBe(true);
  await page.mouse.click(box.x + 6, box.y + 6, { button: "right" });
  await expect(physics).toHaveAttribute("aria-checked", "true");
  await physics.click();
  await expect.poll(() => page.evaluate(() => window.__studio.overlay)).toBe(false);
});

test("a stop names the thing the script was running for, and a press picks it", async ({ workbench: page }) => {
  await openGame(page);
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() =>
    window.__studio.stop("E0302 demo.luau line 20: attempt to index nil with 'field'", {
      file: "demo.luau",
      line: 19,
      message: "E0302 demo.luau line 20: attempt to index nil with 'field'",
      code: "E0302",
      error: true,
      entity: "player",
    }),
  );
  const thing = page.getByTestId("studio-stop-thing");
  await expect(thing).toHaveText("player · demo.luau:20");
  await expect(page.locator("[data-entity]")).toHaveCount(0);
  await thing.click();
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");
});

test("over a paused game the tools' letters win, the keys' line keeps quiet over a pick, and a press reopens the card", async ({
  workbench: page,
}) => {
  await openGame(page, { keys: [{ action: "move", player: 0, negative: "S", positive: "W" }] });
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  const scale = box.width / 960;
  const player = { x: box.x + 120 * scale, y: box.y + (540 - 118) * scale };
  await page.mouse.click(player.x, player.y);
  await expect(page.locator("[data-entity]")).toHaveCount(1);
  await expect(page.locator("[data-keyboard]")).toHaveCount(1);
  // The game binds W and S, and is not reading them: S, then M, are the tools'.
  // Its corners are marked whatever the tool; with Size (S) they size it.
  const sizing = page.locator("[data-corner]:not([data-mark])");
  await page.keyboard.press("KeyS");
  await expect(sizing).toHaveCount(4);
  await page.keyboard.press("KeyM");
  await expect(sizing).toHaveCount(0);
  await expect(page.locator("[data-corner][data-mark]")).toHaveCount(4);
  expect(await ipcCalls(page, "engine_set_input")).toEqual([]);

  // Over a pick the keys line waits, even pointed at: the keys are with the editor.
  const hint = page.getByTestId("studio-hint");
  await page.mouse.move(player.x + 40, player.y);
  await expect.poll(() => hint.evaluate((e) => getComputedStyle(e).opacity), { timeout: 8000 }).toBe("0");

  // A right-click shuts the card for its menu; a plain press on the thing brings the card back.
  const card = page.getByTestId("studio-card");
  await page.mouse.click(player.x, player.y, { button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.mouse.click(player.x, player.y);
  await expect(card).toBeVisible();
});

test("beside the game there is always the conversation, never the list of tasks", async ({ workbench: page }) => {
  await openGame(page);
  await expect.poll(() => display(page).getAttribute("data-step")).toBe("0");
  const column = page.locator('[data-toolwindow="agents"]');
  await expect(column.getByRole("textbox")).toBeVisible();
  // A press in that window ends the looking that brings a place to write back for a while
  // after a game opens: from here on nothing but the layout itself keeps the list away.
  await column.getByRole("textbox").click();
  // What the window does when it remembers neither a conversation nor the page for a new one
  // (after a restart, a moment after the game opened): it goes back to its list.
  await page.evaluate(async () => {
    const agents = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ agents);
    store.useAgents.setState({ homeOpen: false, docked: null });
  });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const agents = "/src/features/agents/store.ts";
        const s = (await import(/* @vite-ignore */ agents)).useAgents.getState();
        return [s.homeOpen, s.docked];
      }),
    )
    .toEqual([false, null]);
  await expect(column.getByText("No agent tasks yet")).toHaveCount(0);
  await expect(column.getByText("Import Sessions…")).toHaveCount(0);
  await expect(column.getByRole("textbox")).toBeVisible();
});

test("the bar names the scene the game is in, when its own script loads another while it plays", async ({
  workbench: page,
}) => {
  await openGame(page, { scenes: true });
  const scene = page.getByTestId("studio-scene");
  await expect(scene).toHaveText("demo");
  // The game's script starts the other scene, as scene.load does, with no word to the editor.
  await page.evaluate(() => void window.__ipc.handlers.engine_scene!({ name: "bridge.toml" }));
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect(scene).toHaveText("bridge");
  await expect(page.getByTestId("studio-things")).toHaveText("2");
  await shots(page, "scene-playing");
});

test("another scene of the game opens from its name in the header, and a turned thing there is turned by its handle", async ({
  workbench: page,
}) => {
  await openGame(page, { scenes: true });
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  // The scene worked in is said quietly beside the game's name; it opens the list of the game's scenes.
  const scene = page.getByTestId("studio-scene");
  await expect(scene).toHaveText("demo");
  await scene.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitemcheckbox")).toHaveText([/^demo/, /^bridge/]);
  await expect(menu.getByRole("menuitemcheckbox", { name: "demo" })).toHaveAttribute("aria-checked", "true");
  await menu.getByRole("menuitemcheckbox", { name: "bridge" }).click();
  await expect(scene).toHaveText("bridge");
  await expect(page.getByTestId("studio-things")).toHaveText("2");

  // The board stands upright (90 degrees): it is picked where it is drawn, not where it would lie.
  const box = (await picture.boundingBox())!;
  const scale = box.width / 960;
  const at = (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + (540 - y) * scale });
  const beside = at(560, 270);
  await page.mouse.click(beside.x, beside.y);
  await expect(page.locator("[data-entity]")).toHaveCount(0);
  const above = at(480, 340);
  await page.mouse.click(above.x, above.y);
  const pin = page.locator("[data-entity]");
  await expect(pin).toHaveCount(1);
  // Its outline is the box the engine draws it in: a board 200 by 10 standing upright is 10 wide and 200 tall.
  const outlined = async () => (await outlineBox(pin, { x: 0, y: 0 }, scale))?.slice(2);
  await expect.poll(outlined).toEqual([10, 200]);
  // Its card: place and angle as fields, the rectangle as one line.
  const card = page.getByTestId("studio-card");
  await expect(card.getByRole("textbox", { name: "Rotation angle" })).toHaveValue("90");
  await expect(card.getByRole("button", { name: /^Rect · 200×10$/ })).toBeVisible();

  // T: the knob on its ring. Dragged a quarter turn clockwise about the thing's middle, it lies flat; kept, it is one step.
  await page.keyboard.press("KeyT");
  const knob = page.getByTitle("Turn", { exact: true });
  await expect(knob).toBeVisible();
  const k = (await knob.boundingBox())!;
  const middle = at(480, 270);
  const from = { x: k.x + k.width / 2, y: k.y + k.height / 2 };
  const [dx, dy] = [from.x - middle.x, from.y - middle.y];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // A quarter turn clockwise on the screen: (dx, dy) -> (-dy, dx).
  await page.mouse.move(middle.x - dy * 0.7 + dx * 0.7, middle.y + dx * 0.7 + dy * 0.7, { steps: 4 });
  await page.mouse.move(middle.x - dy, middle.y + dx, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(() => ipcCalls(page, "engine_keep_value").then((c) => c.at(-1)))
    .toMatchObject({ scene: "bridge.toml", name: "bridge", component: "Rotation", field: "angle" });
  const kept = (await ipcCalls(page, "engine_keep_value")).at(-1) as { value: { value: number } };
  expect(Math.abs(kept.value.value)).toBeLessThan(1.5);
  // The outline is asked of the engine again: the board lies flat, and so does its box.
  await expect.poll(async () => ((await outlined()) ?? [0, 0])[0]!).toBeGreaterThan(195);
  expect((await outlined())![1]).toBeLessThan(20);
});

test("Why? on a value answers in the card: the line that wrote it, the moment it began, and back to that moment", async ({
  workbench: page,
}) => {
  await openGame(page);
  const picture = display(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  const counter = page.getByLabel("Step counter");
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(120));
  await expect(counter).toHaveAttribute("data-step", "120");
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  const box = (await picture.boundingBox())!;
  const scale = box.width / 960;
  const at = (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + (540 - y) * scale });

  // The player, where it walked to. Its x is asked about from the value's own menu.
  await page.mouse.click(at(520, 118).x, at(520, 118).y);
  const card = page.getByTestId("studio-card");
  const x = card.getByRole("textbox", { name: "Transform x" });
  await expect(x).toHaveValue("520.0");
  await card.getByText("X", { exact: true }).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Why?" }).click();

  // The game was not watched until now: it is played again to where it stands, once, and then asked.
  const why = page.getByTestId("studio-why");
  await expect(why).toBeVisible();
  await expect.poll(() => ipcCalls(page, "engine_seek").then((c) => c.at(-1))).toEqual({ step: 120 });
  await expect(counter).toHaveAttribute("data-step", "120");
  // The answer stands where the values were, in three lines: the value, who wrote it, who made the thing.
  await expect(card.getByRole("textbox")).toHaveCount(0);
  // Rows like a stopped script's: a name, then what there is to say of it.
  const row = (kind: string) => why.locator(`[data-why="${kind}"] span`);
  await expect(row("value")).toHaveText(["Transform X", "520"]);
  const writer = row("script");
  await expect(writer).toHaveText(["walk", "demo.luau:2 · since 0:00.6 · 81 writes · was 120"]);
  await expect(row("caller")).toHaveText(["called by step", "demo.luau:9"]);
  await expect(row("made")).toHaveText(["made by", "demo.toml:5 · at 0:00.0"]);
  await expect(why.locator('[data-why="since"]')).toHaveCount(0);
  await shots(page, "why");

  // Ask puts the answer in the message, as a stopped script's Ask does, unsent.
  await why.getByRole("button", { name: "Ask", exact: true }).click();
  const composer = page.locator('[data-toolwindow="agents"]').getByRole("textbox");
  await expect(composer).toContainText("Why Transform.x is 520 on player, at step 120 of the running game.");
  await expect(composer).toContainText(
    "Written last by: demo.luau, line 2 (walk), steps 40 to 120, 81 writes, was 120",
  );
  expect(await ipcCalls(page, "agent_prompt")).toEqual([]);

  // The moment the writes began: the game goes back there, and the same line answers for that step.
  await why.getByRole("button", { name: "since 0:00.6" }).click();
  await expect.poll(() => ipcCalls(page, "engine_seek").then((c) => c.at(-1))).toEqual({ step: 40 });
  await expect(counter).toHaveAttribute("data-step", "40");
  await expect(row("value")).toHaveText(["Transform X", "200"]);
  await expect(writer).toHaveText(["walk", "demo.luau:2 · at 0:00.6 · was 120"]);
  // It is that moment now: there is nowhere further back to go for it.
  await expect(why.getByRole("button", { name: "at 0:00.6" })).toBeDisabled();
  // Asked a second time the game is not played again: it has been watched since its start.
  expect((await ipcCalls(page, "engine_seek")).filter((c) => (c as { step: number }).step === 120)).toHaveLength(1);

  // Values brings the fields back.
  await why.getByRole("button", { name: "Values", exact: true }).click();
  await expect(why).toHaveCount(0);
  await expect(card.getByRole("textbox", { name: "Transform x" })).toHaveValue("200.0");

  // The same question about a pixel: what is drawn there, in front of what, and why it is there.
  await page.mouse.click(at(200, 118).x, at(200, 118).y, { button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Why?" }).click();
  await expect(row("drawn")).toHaveText(["drawn by", "Rect, layer 2 · 1 behind"]);
  await expect(row("value")).toHaveText(["Transform X", "200"]);
  await expect(writer).toHaveText(["walk", /^demo\.luau:2/]);

  // The line opens in Code.
  await why.getByRole("button", { name: "demo.luau:2" }).click();
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");

  // Asked there, from the list of commands: the game comes forward with the answer in the card.
  await page.evaluate(async (path) => {
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.why.close");
    await executeAction("studio.why.thing");
  }, "/src/platform/actions.ts");
  await expect(page.getByRole("tab", { name: "Game", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(card).toBeVisible();
  await expect(row("made")).toHaveText(["made by", "demo.toml:5 · at 0:00.0"]);
  await expect(row("value")).toHaveCount(0);

  // The quiet word at a row's end asks the same, by pointer and by keyboard.
  await why.getByRole("button", { name: "Values", exact: true }).click();
  const word = card.getByRole("button", { name: "Why is Transform y so?" });
  await expect(word).toHaveCSS("opacity", "0");
  await card.getByText("Y", { exact: true }).hover();
  await expect(word).toHaveCSS("opacity", "1");
  await word.click();
  await expect(row("value")).toHaveText(["Transform Y", "118"]);
  await why.getByRole("button", { name: "Values", exact: true }).click();
  await card.getByRole("textbox", { name: "Transform x" }).focus();
  await page.keyboard.press("Tab");
  await expect(card.getByRole("button", { name: "Why is Transform x so?" })).toBeFocused();
  await expect(card.getByRole("button", { name: "Why is Transform x so?" })).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(row("value")).toHaveText(["Transform X", "200"]);
});

test("a second press at one spot picks the thing under, round to the front; what fills the frame comes last", async ({
  workbench: page,
}) => {
  await openGame(page, { stack: true });
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  const at = (x: number, y: number) => ({ x: box.x + (x / 960) * box.width, y: box.y + (1 - y / 540) * box.height });
  const picked = page.locator("[data-entity]");
  const hover = page.locator("[data-hover]");
  // Where the player stands there are three things drawn: the shade over the whole frame in
  // front (layer 9), the player (2) and a lamp behind it (1).
  const spot = at(120, 118);

  // The pointer over it: what a press would pick is outlined, and it is the player, not the shade.
  await page.mouse.move(spot.x, spot.y);
  await expect(hover).toHaveAttribute("data-hover", "e3.0");
  await page.mouse.click(spot.x, spot.y);
  await expect(picked).toHaveAttribute("data-entity", "e3.0");
  // The picked thing is not outlined twice: with the pointer still there, the lighter outline
  // is already on what the next press takes.
  await expect(hover).toHaveAttribute("data-hover", "e9.0");

  await page.mouse.click(spot.x + 1, spot.y);
  await expect(picked).toHaveAttribute("data-entity", "e9.0");
  // The shade is last, whatever its layer; then the press is at the front again.
  await page.mouse.click(spot.x, spot.y);
  await expect(picked).toHaveAttribute("data-entity", "e10.0");
  await page.mouse.click(spot.x, spot.y);
  await expect(picked).toHaveAttribute("data-entity", "e3.0");

  // A press elsewhere starts from the front there, and coming back starts from the front here.
  const lampOnly = at(145, 118);
  await page.mouse.click(lampOnly.x, lampOnly.y);
  await expect(picked).toHaveAttribute("data-entity", "e9.0");
  await page.mouse.click(spot.x, spot.y);
  await expect(picked).toHaveAttribute("data-entity", "e3.0");
  await shots(page, "pick-second-press");
});

test("Unseen outlines the things that draw nothing, and only then does a press reach them", async ({
  workbench: page,
}) => {
  await openGame(page);
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  const unseen = page.locator("[data-unseen]");
  const card = page.getByTestId("studio-card");
  // A thing with a place and no picture stands at the frame's corner.
  const corner = { x: box.x + 3, y: box.y + box.height - 3 };
  const player = { x: box.x + (120 / 960) * box.width, y: box.y + (1 - 118 / 540) * box.height };

  // Unseen is off: nothing marks it, and a press there lets go of what was picked.
  await page.mouse.click(player.x, player.y);
  await expect(card).toBeVisible();
  await page.mouse.click(corner.x, corner.y);
  await expect(card).toHaveCount(0);
  await expect(unseen).toHaveCount(0);

  // It is one word in the picture's menu.
  const menu = page.getByRole("menu");
  await page.mouse.click(box.x + 6, box.y + 6, { button: "right" });
  const item = menu.getByRole("menuitemcheckbox", { name: /^Unseen/ });
  await expect(item).toHaveAttribute("aria-checked", "false");
  await item.click();
  await expect(unseen).toHaveCount(1);
  await expect(unseen).toHaveAttribute("data-unseen", "e6.0");
  // The pointer over it says a press would take it, and a press does.
  await page.mouse.move(corner.x, corner.y);
  await expect(page.locator("[data-hover]")).toHaveAttribute("data-hover", "e6.0");
  await page.mouse.click(corner.x, corner.y);
  await expect(card).toBeVisible();
  // Its card says where it stands; it has nothing else to say.
  await expect(card).toContainText("0, 0");
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e6.0");
  // The card is whole inside the stage, though the thing stands at the frame's corner.
  const [whole, stage] = [(await card.boundingBox())!, (await surface(page).boundingBox())!];
  await expect(card.getByText("Talk about it")).toBeInViewport({ ratio: 1 });
  expect(whole.y + whole.height).toBeLessThanOrEqual(stage.y + stage.height);
  await shots(page, "pick-unseen");
  // What is drawn is still the first press where it is drawn (the card is let go first: it is over the player).
  await page.mouse.click(box.x + 6, box.y + 6);
  await expect(card).toHaveCount(0);
  await page.mouse.click(player.x, player.y);
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");

  // Off again: the outline goes, and so does the way to it.
  await page.mouse.click(box.x + 6, box.y + 6);
  await page.mouse.click(box.x + 6, box.y + 6, { button: "right" });
  await expect(item).toHaveAttribute("aria-checked", "true");
  await item.click();
  await expect(unseen).toHaveCount(0);
  await page.mouse.click(corner.x, corner.y);
  await expect(card).toHaveCount(0);
});

test("a thing picked from the list that has no size to outline is marked where it stands, with its card", async ({
  workbench: page,
}) => {
  await openGame(page);
  await expect.poll(() => display(page).getAttribute("data-step")).toBe("0");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.selectEntity", "e6.0");
  });
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e6.0");
  await expect(page.getByTestId("studio-card")).toContainText("0, 0");
  // Nothing to pull at: it has no size.
  await expect(page.locator("[data-unseen]")).toHaveCount(0);
});

test("a field that names a thing is filled by pressing a thing in the picture", async ({ workbench: page }) => {
  await openGame(page, { stack: true });
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  const at = (x: number, y: number) => ({ x: box.x + (x / 960) * box.width, y: box.y + (1 - y / 540) * box.height });
  // The lamp, beside the player it stands behind: its `Opens.target` names the player.
  const lamp = at(145, 118);
  await page.mouse.click(lamp.x, lamp.y);
  const card = page.getByTestId("studio-card");
  const target = card.getByRole("textbox", { name: "Opens target" });
  await expect(target).toHaveValue("player");
  // A text that names nothing in the game (the player's own fields, a size) has no such word;
  // an empty one the engine says names a thing has it.
  const pick = card.getByRole("button", { name: "Fill Opens target by pressing a thing in the game" });
  await expect(card.getByRole("button", { name: /^Fill / })).toHaveCount(2);
  await expect(card.getByRole("button", { name: "Fill Opens then by pressing a thing in the game" })).toHaveText(
    "Pick",
  );
  await expect(pick).toHaveText("Pick");

  // Pressed, it waits; Escape lets it go and nothing is written.
  await pick.click();
  await expect(pick).toHaveText("Cancel");
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(pick).toHaveText("Pick");
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e9.0");

  // Waiting again: the pointer over a thing outlines what the press would name, and the press
  // writes its name. The lamp stays the picked thing.
  await pick.click();
  const there = at(640, 172);
  await page.mouse.move(there.x, there.y);
  await expect(page.locator("[data-hover]")).toHaveAttribute("data-hover", "e2.0");
  await shots(page, "link-waiting");
  await page.mouse.click(there.x, there.y);
  await expect(target).toHaveValue("platform");
  await expect(pick).toHaveText("Pick");
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e9.0");
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((c) => c.at(-1)))
    .toMatchObject({ entity: "e9.0", component: "Opens", field: "target", value: { kind: "text", value: "platform" } });
  // Written to the scene at once, as one kept value.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __studioKept: string[] }).__studioKept.at(-1)))
    .toBe("lamp Opens.target=platform");

  // Where only the shade over the whole frame is drawn, the shade is what is pressed.
  await pick.click();
  const sky = at(700, 400);
  await page.mouse.click(sky.x, sky.y);
  await expect(target).toHaveValue("shade");
});

test("outlines are where the engine draws: a line of words, the things in a band, and never what fills the frame", async ({
  workbench: page,
}) => {
  await openGame(page, { stack: true });
  const picture = display(page);
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const box = (await picture.boundingBox())!;
  const scale = box.width / 960;
  const at = (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + (540 - y) * scale });
  // An outline in the game's units: left, top (from the frame's top), width, height.
  const placed = (pin: Locator) => outlineBox(pin, box, scale);

  // The counter is a line of words: no part of it says how wide its letters come to. The engine does.
  const words = at(480, 500);
  await page.mouse.move(words.x, words.y);
  const hover = page.locator("[data-hover]");
  await expect(hover).toHaveAttribute("data-hover", "e7.0");
  await expect.poll(() => placed(hover)).toEqual([438, 32, 84, 16]);
  await page.mouse.click(words.x, words.y);
  const pin = page.locator("[data-entity]");
  await expect(pin).toHaveAttribute("data-entity", "e7.0");
  // The picked outline is the same box the pointer showed: nothing jumps on the press.
  await expect.poll(() => placed(pin)).toEqual([438, 32, 84, 16]);
  await shots(page, "outline-words");

  // A band round the player and the lamp behind it. The shade over the whole frame is drawn
  // there too and is not taken; nor is the mark that draws nothing, with Unseen off.
  // Escape lets go of the words first: a drag that begins on a picked thing moves it.
  await page.keyboard.press("Escape");
  await expect(pin).toHaveCount(0);
  const [from, to] = [at(86, 152), at(160, 104)];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await expect(pin).toHaveAttribute("data-entity", "e3.0");
  const also = page.locator("[data-also]");
  await expect(also).toHaveCount(1);
  await expect(also).toHaveAttribute("data-also", "e9.0");
  await expect.poll(() => placed(also)).toEqual([90, 392, 60, 60]);
  // The engine was asked for that band, from the frame's top-left corner.
  const asked = (await ipcCalls(page, "engine_boxes")).filter((c) => (c.width as number) < 960).at(-1)!;
  // Whole pixels round the band: within one of each edge, as the picture's scale falls.
  const want = [86, 388, 74, 48];
  [asked.x, asked.y, asked.width, asked.height].forEach((n, i) =>
    expect(Math.abs((n as number) - want[i]!)).toBeLessThanOrEqual(1),
  );
  await shots(page, "outline-band");

  // Moved by hand, the outline goes where the engine draws the thing now.
  const player = at(120, 118);
  await page.mouse.move(player.x, player.y);
  await page.mouse.down();
  await page.mouse.move(player.x + 40 * scale, player.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => placed(pin)).toEqual([142, 404, 36, 36]);
  await expect.poll(() => placed(also)).toEqual([130, 392, 60, 60]);
});
