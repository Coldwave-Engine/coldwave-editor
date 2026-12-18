/**
 * The docked Inspector gives the picked thing a part and takes one off. The engine's side
 * answers as the real engine did (`fixtures/studio/parts.json`, recorded by
 * `crates/ide-engine/tests/real_parts.rs` with `RECORD_PARTS`): its parts, its things and the
 * player's values at each turn, the new id of a thing made again, and its refusal in its words.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, picturesReady, stubDesktop, test } from "./fixtures";
import { detectStudioProject, saveStudioFile, stubStudioEngine } from "./studioFixture";

type Box = { x: number; y: number; width: number; height: number };
test.setTimeout(60_000);

const here = dirname(fileURLToPath(import.meta.url));

/** Set to a folder to save a picture of the docked Inspector there. */
const SHOTS = process.env.STUDIO_SHOTS;

interface Turn {
  entities: { id: string; name: string | null }[];
  player: unknown[];
}

interface Recorded {
  engine: string;
  partsInPlace: boolean;
  components: { name: string; about?: string | null }[];
  before: Turn;
  added: Turn;
  refused: string;
  removed: Turn;
  undone: Turn;
}

const read = (name: string) => JSON.parse(readFileSync(join(here, "fixtures", "studio", name), "utf8")) as Recorded;
/** An engine that puts a part on a living thing (the thing keeps its id). */
const recorded = read("parts.json");
/** An older one, which makes the thing again under its name to change its parts. */
const remade = read("parts-remade.json");
const playerIn = (turn: Turn) => turn.entities.find((e) => e.name === "player")!.id;

async function openGame(page: Page, said: Recorded = recorded) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((said) => {
    const h = window.__ipc.handlers;
    let turn = said.before;
    // The turn each undoable step leaves behind, newest last.
    const done: { step: number; before: typeof turn }[] = [];
    let step = 2;
    const refuse = (message: string) => ({ kind: "invalidInput", message, detail: null, data: null });
    h.engine_components = () => said.components;
    h.engine_entities = () => turn.entities;
    h.engine_entity = ({ entity }) =>
      entity === turn.entities.find((e) => e.name === "player")!.id ? turn.player : [];
    // As the host does it: the running game first, the scene's line after; a refusal writes nothing.
    h.engine_edit_part = ({ scene, name, component, add }) => {
      if (scene !== "demo.toml" || name !== "player") return 0;
      const next = add && component === "Opacity" ? said.added : !add && component === "Rect" ? said.removed : null;
      if (add && component === "Joint") throw refuse(said.refused);
      if (!next) throw refuse(`not recorded: ${String(component)}`);
      done.push({ step: ++step, before: turn });
      turn = next;
      return step;
    };
    h.engine_steps = () => ({
      kind: done.length ? "thing" : null,
      step: done.at(-1)?.step ?? 0,
      files: done.length ? ["demo.toml"] : [],
      undo: done.length,
      redo: 0,
    });
    h.engine_trial_undo = () => {
      const last = done.pop()!;
      // Undone, the thing is made again once more: the turn the engine gave for it.
      turn = last.before === said.added ? said.undone : last.before;
      return { kind: "thing", step: last.step, files: ["demo.toml"], undo: done.length, redo: 1, live: true };
    };
  }, said);
  await detectStudioProject(page);
  await page.evaluate(async (player) => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.showInspector");
    await executeAction("studio.selectEntity", player);
  }, playerIn(said.before));
}

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const rail = (page: Page) => page.getByRole("group", { name: "Time and changes" });

for (const [engine, said] of [
  ["in place", recorded],
  ["made again", remade],
] as const)
  test(`a part is put on the picked thing from the Inspector, and the engine's no is said in its words (${engine})`, async ({
    workbench: page,
  }) => {
    await openGame(page, said);
    const panel = inspector(page);
    await expect(panel.getByRole("region", { name: "Rect" })).toBeVisible();
    await expect(panel.getByRole("region", { name: "Opacity" })).toHaveCount(0);

    // The parts it lacks, the game's own first, each with what it is when the engine says;
    // never a Tween. Typing narrows them, Enter gives the one shown first.
    await panel.getByTestId("studio-add-part").click();
    const picker = page.getByRole("dialog", { name: "Add a part" });
    await expect(picker.getByRole("option", { name: "Note", exact: true })).toBeVisible();
    const opacity = picker.getByRole("option", { name: "Opacity", exact: true });
    await expect(opacity).toBeVisible();
    const about = said.components.find((c) => c.name === "Opacity")?.about;
    if (about) await expect(opacity).toContainText(about.replace("the entity", "the thing"));
    await expect(picker).not.toContainText(/entit/i);
    await expect(picker.getByRole("option", { name: "Rect", exact: true })).toHaveCount(0);
    await expect(picker.getByRole("option", { name: "Tween", exact: true })).toHaveCount(0);
    const find = picker.getByRole("textbox", { name: "Find a part" });
    await expect(find).toBeFocused();
    await find.pressSequentially("opac");
    await expect(picker.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(picker).toHaveCount(0);

    await expect
      .poll(() => ipcCalls(page, "engine_edit_part"))
      .toEqual([{ scene: "demo.toml", name: "player", component: "Opacity", add: true }]);
    // The engine's default, read from the thing as it now is.
    await expect(panel.getByRole("textbox", { name: "Opacity alpha" })).toHaveValue("1");
    await expect(rail(page)).toContainText("Added Opacity to player");
    if (playerIn(said.added) !== playerIn(said.before)) {
      // Made again: said once, where the part appeared, never silently.
      await expect(panel.getByTestId("studio-part-note")).toHaveText(
        "Made again to take Opacity: scripts that kept player must find it again",
      );
    }

    // A joint with nothing to join: the engine's words, and the thing as it was.
    await panel.getByTestId("studio-add-part").click();
    await page.getByRole("dialog", { name: "Add a part" }).getByRole("option", { name: "Joint", exact: true }).click();
    // The sentence as the engine says it, the names it quotes in the code face, its code apart.
    const problem = panel.getByTestId("studio-part-problem");
    // It starts with a capital, as every sentence on the screen does, and says "thing" where
    // the engine says "entity": the player by its name, its like with none.
    await expect(problem).toContainText(/^The Joint of (player|a thing with no name) is on a thing with no Collider/);
    await expect(problem).not.toContainText(/entit/i);
    await expect(problem.locator("code").first()).toHaveText("Joint");
    await expect(problem).toContainText(said.refused.slice(0, 5));
    await expect(panel.getByRole("region", { name: "Joint" })).toHaveCount(0);
    await expect(panel.getByRole("textbox", { name: "Opacity alpha" })).toHaveValue("1");
  });

test("a part is taken off by its name, and undo puts it back with what it held", async ({ workbench: page }) => {
  await openGame(page);
  const panel = inspector(page);
  await panel.getByTestId("studio-add-part").click();
  await page.getByRole("dialog", { name: "Add a part" }).getByRole("option", { name: "Opacity", exact: true }).click();
  await expect(panel.getByRole("region", { name: "Opacity" })).toBeVisible();

  // Remove shows on the part pointed at.
  const rect = panel.getByRole("region", { name: "Rect" });
  await rect.hover();
  await rect.getByRole("button", { name: "Remove Rect" }).click();
  await expect(panel.getByRole("region", { name: "Rect" })).toHaveCount(0);
  await expect(rail(page)).toContainText("Removed Rect from player");
  expect((await ipcCalls(page, "engine_edit_part")).at(-1)).toEqual({
    scene: "demo.toml",
    name: "player",
    component: "Rect",
    add: false,
  });

  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.step.undo");
  });
  // At rest an engine part other than the place is folded: opened, it holds what it held.
  await panel.getByRole("button", { name: "Rect", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "Rect w" })).toHaveValue("36");
  await expect(rail(page)).toContainText("Undone: Remove Rect from player");
});

test("the docked Inspector reads as the frame: name and line at the head, parts that fold, numbers that drag", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  // The game declares Player in its project file, on its eleventh line.
  await page.evaluate(async () => {
    const projectPath = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ projectPath);
    const root: string = useProject.getState().project.root;
    const h = window.__ipc.handlers;
    const listed = h.engine_components!;
    h.engine_components = (args) =>
      (listed(args) as { name: string }[]).map((c) =>
        c.name === "Player" ? { ...c, declared: { file: `${root}/game.toml`, line: 10 } } : c,
      );
  });
  await detectStudioProject(page);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.showInspector");
    await executeAction("studio.selectEntity", "e3.0");
  });
  const panel = inspector(page);
  // The thing's name as its scene writes it ("player", as the frame's "hero"), and where it is
  // written as a file and line that opens it.
  await expect(panel.locator("header")).toContainText(/^player/);
  await expect(panel.getByTestId("studio-thing-source")).toHaveText("demo.toml:5");

  // A place's two numbers share a row under one name; each keeps its own name for a reader.
  const transform = panel.getByRole("region", { name: "Transform" });
  await expect(transform.getByText("Position", { exact: true })).toBeVisible();
  const [x, y] = [
    transform.getByRole("textbox", { name: "Transform x" }),
    transform.getByRole("textbox", { name: "Transform y" }),
  ];
  const [xBox, yBox] = [(await x.boundingBox())!, (await y.boundingBox())!];
  expect(Math.abs(xBox.y - yBox.y)).toBeLessThan(2);
  expect(yBox.x).toBeGreaterThan(xBox.x + xBox.width);

  // The letter in the box drags the number: a tenth a pixel.
  const mark = transform.getByText("X", { exact: true });
  const at = (await mark.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 20, at.y + at.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(x).toHaveValue("122.0");
  expect((await ipcCalls(page, "engine_set")).at(-1)).toEqual({
    entity: "e3.0",
    component: "Transform",
    field: "x",
    value: { kind: "number", value: 122 },
  });

  // "Why?" stands at the row's end, quiet at rest and seen where a value was set by hand (the
  // place, just dragged) or on the row pointed at; on a pair it asks of the one last typed in.
  await page.mouse.move(0, 0);
  const why = transform.getByRole("button", { name: "Why is Transform x so?" });
  await expect(why).toHaveCSS("opacity", "1");
  const grounded = panel
    .getByRole("region", { name: "Player" })
    .getByRole("button", { name: "Why is Player grounded so?" });
  await expect(grounded).toHaveCSS("opacity", "0");
  await panel.getByRole("checkbox", { name: "Player grounded" }).hover();
  await expect(grounded).toHaveCSS("opacity", "1");
  await y.focus();
  await expect(transform.getByRole("button", { name: "Why is Transform y so?" })).toBeVisible();

  // Asked, the answer hangs under the row that asked, over none of the rows below, and the values stay.
  await transform.getByRole("button", { name: "Why is Transform y so?" }).click();
  const answer = panel.getByTestId("studio-why");
  await expect(answer).toBeVisible();
  // The head names the thing and the row asked of ("Position", and which of its two), and the value.
  await expect(answer).toContainText("player · Position y is 118.0");
  await expect(answer).toContainText("step 0");
  // Its place is the frame's to the pixel (x 1111 to 1433, its top line at y 138 of the frame's
  // window): 8 in from the pane on each side, its line 3 under the row's box; and its close is
  // the frame's small sign in a 20 px button.
  const [pane, asked, hung] = (await Promise.all(
    [panel, transform.getByText("Position", { exact: true }).locator("xpath=.."), answer].map(
      async (l) => (await l.boundingBox())!,
    ),
  )) as [Box, Box, Box];
  expect(hung.x - pane.x).toBeCloseTo(9, 0);
  expect(pane.x + pane.width - (hung.x + hung.width)).toBeCloseTo(8, 0);
  expect(hung.y - (asked.y + asked.height)).toBeCloseTo(3, 0);
  const close = answer.getByRole("button", { name: "Close" });
  expect(await close.evaluate((b) => [b.clientWidth, b.clientHeight])).toEqual([20, 20]);
  expect(await close.locator("svg").evaluate((i) => [i.clientWidth, i.clientHeight])).toEqual([14, 14]);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    // "dusk" is the dark theme, whatever the machine's own is.
    await page.evaluate(async () => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme: "dark" });
    });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await picturesReady(answer, "the Why? card");
    await answer.screenshot({ path: `${SHOTS}/why-card-dusk.png`, animations: "disabled" });
    await page.screenshot({ path: `${SHOTS}/why-open-dark.png`, animations: "disabled" });
    await page.evaluate(async () => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme: null });
    });
  }
  await expect(answer.locator('[data-why="before"]')).toBeVisible();
  await expect(y).toBeVisible();
  const [row, card] = [(await y.boundingBox())!, (await answer.boundingBox())!];
  expect(card.y).toBeGreaterThan(row.y + row.height - 1);
  expect(card.y - (row.y + row.height)).toBeLessThan(12);
  // The next thing in the pane (a row, a part's head) starts under the card's bottom.
  const next = (await answer.locator("xpath=following::*[@data-row or @aria-expanded][1]").boundingBox())!;
  expect(next.y).toBeGreaterThanOrEqual(card.y + card.height);
  await answer.getByRole("button", { name: "Close" }).click();
  await expect(answer).toHaveCount(0);
  // At rest the place and the game's own parts are open, the engine's others folded.
  await expect(panel.getByRole("button", { name: "Rect", exact: true })).toHaveAttribute("aria-expanded", "false");
  await expect(panel.getByRole("button", { name: "Player", exact: true })).toHaveAttribute("aria-expanded", "true");

  // A part the game declares says where, in the game's folder, from line 1: at the head's end
  // with Remove, both there only while the part is pointed at or one has the keyboard, so the
  // head at rest is the frame's.
  const declaredAt = panel.getByRole("region", { name: "Player" }).getByRole("button", { name: "game.toml:11" });
  const headEnd = declaredAt.locator("xpath=..");
  await page.mouse.move(0, 0);
  await expect(headEnd).toHaveCSS("opacity", "0");
  await expect(headEnd).toHaveCSS("position", "absolute");
  await panel.getByRole("button", { name: "Player", exact: true }).hover();
  await expect(headEnd).toHaveCSS("opacity", "1");
  await page.mouse.move(0, 0);
  await expect(headEnd).toHaveCSS("opacity", "0");
  await declaredAt.focus();
  await expect(headEnd).toHaveCSS("opacity", "1");

  // A part folds to its head, which then says itself in words; the fold holds for the next thing.
  const head = transform.getByRole("button", { name: "Transform", exact: true });
  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(x).toHaveCount(0);
  await expect(transform).toContainText("position");
  await expect(transform).not.toContainText("122");
  // A part of the game's own says each value by its name, never the values in a row.
  await panel.getByRole("button", { name: "Player", exact: true }).click();
  await expect(panel.getByRole("region", { name: "Player" })).toContainText("Grounded yes · Vy -0.5 · Lives 3");
  await panel.getByRole("button", { name: "Player", exact: true }).click();
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.selectEntity", "e4.0");
  });
  await expect(panel.getByRole("button", { name: "Transform", exact: true })).toHaveAttribute("aria-expanded", "false");
  await panel.getByRole("button", { name: "Transform", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "Transform x" })).toHaveValue("260.0");

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await picturesReady(panel, "the inspector");
    await panel.screenshot({ path: `${SHOTS}/inspector-dusk.png`, animations: "disabled" });
  }
});

/** A kit token's colour as the Inspector's pane resolves it. */
const token = (page: Page, name: string) =>
  page.evaluate((name) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${name})`;
    document.querySelector('section[aria-label="Inspector"]')!.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id as string, arg);
    },
    [id, arg] as const,
  );

/**
 * The walker picked: a character as the engine holds one (a Sprite cut from a sheet, a
 * Collider, a Mover, every field of each). Its sheet here is eight cells of 16 by 24, each
 * its own colour, so a picture of it says which part of the sheet was drawn.
 */
async function openWalker(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(async () => {
    const projectPath = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ projectPath);
    const root: string = useProject.getState().project.root;
    const sheet = document.createElement("canvas");
    [sheet.width, sheet.height] = [128, 24];
    const pen = sheet.getContext("2d")!;
    for (let cell = 0; cell < 8; cell++) {
      pen.fillStyle = `rgb(${20 + cell * 30}, 100, ${200 - cell * 20})`;
      pen.fillRect(cell * 16, 0, 16, 24);
    }
    const h = window.__ipc.handlers;
    const read = h.fs_read_image!;
    h.fs_read_image = (args) => (args.path === `${root}/walker.png` ? sheet.toDataURL("image/png") : read(args));
  });
  await detectStudioProject(page);
  await run(page, "studio.showInspector");
  await run(page, "studio.selectEntity", "e8.0");
}

test("a character reads as the frame: its own frame of the sheet, folded parts in words that end at the edge", async ({
  workbench: page,
}) => {
  await openWalker(page);
  const panel = inspector(page);

  // The head's picture is the thing's own cut of the sheet (8 by 24 from its corner), not the
  // strip squeezed: every pixel drawn is the first cell's colour, with room left around it.
  const head = panel.getByTestId("studio-thing-picture");
  await expect(head).toHaveAttribute("data-cut", "0,0,8,24");
  await expect(head).toHaveAttribute("data-drawn", "true");
  const drawn = await head.evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    const colours = new Set<string>();
    let clear = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) clear++;
      else colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    }
    return { colours: [...colours], clear };
  });
  expect(drawn.colours).toEqual(["20,100,200"]);
  expect(drawn.clear).toBeGreaterThan(0);

  // Folded, a part says itself in words made of what its fields mean, never its values in a row.
  const sum = (part: string) => panel.getByRole("region", { name: part }).locator("div > span").first();
  await panel.getByRole("button", { name: "Transform", exact: true }).click();
  await expect(sum("Transform")).toHaveText("position, size, turn, scale, pivot, layer");
  await panel.getByRole("button", { name: "Body", exact: true }).click();
  await expect(sum("Sprite")).toHaveText("walker.png · 16 frames · 8 × 24");
  await expect(sum("Collider")).toHaveText("capsule 12 × 24");
  // A walker says what it is made of. Where it stands is the engine's to work out: said only
  // once the game has stepped, never from the flag an engine that has not stepped still holds.
  await expect(sum("Mover")).toHaveText("walks slopes to 50° · pushes at 2");

  // The words end at the head's edge, 8 px in: what shows on pointing keeps no room there.
  await page.mouse.move(0, 0);
  for (const part of ["Transform", "Sprite", "Collider", "Mover"]) {
    const [words, section] = [
      (await sum(part).boundingBox())!,
      (await panel.getByRole("region", { name: part }).boundingBox())!,
    ];
    expect(Math.abs(section.x + section.width - 8 - (words.x + words.width))).toBeLessThan(0.6);
  }
  const remove = panel.getByRole("button", { name: "Remove Mover" });
  await expect(remove.locator("xpath=..")).toHaveCSS("opacity", "0");
  await panel.getByRole("button", { name: "Walking", exact: true }).hover();
  await expect(remove.locator("xpath=..")).toHaveCSS("opacity", "1");

  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true }).click();
  await expect(sum("Mover")).toHaveText("walks slopes to 50° · pushes at 2 · in the air");
});

test("a picture's rows are the frame's: the Image row with its link and frames, Flip and Tint on one row, a select for a short list", async ({
  workbench: page,
}) => {
  await openWalker(page);
  const panel = inspector(page);
  await panel.getByRole("button", { name: "Sprite", exact: true }).click();
  const sprite = panel.getByRole("region", { name: "Sprite" });

  // Image: a row of 44 with the thing's frame at 36, the file as a link in the code face,
  // underlined, and under it what the picture holds. No field to type a path into.
  const picture = sprite.getByTestId("studio-image");
  await expect(picture).toHaveAttribute("data-cut", "0,0,8,24");
  expect((await picture.boundingBox())!.width).toBe(36);
  const link = sprite.getByTestId("studio-image-link");
  await expect(link).toHaveText("walker.png");
  await expect(link).toHaveCSS("text-decoration-line", "underline");
  await expect(link).toHaveCSS("font-size", "11px");
  expect(await link.evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Mono");
  await expect(sprite.getByTestId("studio-image-holds")).toHaveText("16 frames · 8 × 24");
  await expect(sprite.getByRole("textbox", { name: "Sprite image" })).toHaveCount(0);
  const row = link.locator("xpath=ancestor::div[1]");
  expect((await row.boundingBox())!.height).toBe(44);

  // The engine's Sprite flips each way, so Flip has a box for each; Tint is on the same row,
  // a swatch of 22 by 14 with no field beside it.
  const [flipX, flipY, tint] = [
    sprite.getByRole("checkbox", { name: "Sprite flip_x" }),
    sprite.getByRole("checkbox", { name: "Sprite flip_y" }),
    sprite.getByLabel("Sprite tint colour"),
  ];
  const [a, b, c] = [(await flipX.boundingBox())!, (await flipY.boundingBox())!, (await tint.boundingBox())!];
  const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
  expect(Math.abs(middle(a) - middle(b))).toBeLessThan(1);
  expect(Math.abs(middle(a) - middle(c))).toBeLessThan(1);
  expect(b.x).toBeGreaterThan(a.x);
  expect(c.x).toBeGreaterThan(b.x);
  expect([c.width, c.height]).toEqual([22, 14]);
  await expect(sprite.getByText("Tint", { exact: true })).toBeVisible();
  await expect(sprite.getByRole("textbox", { name: "Sprite tint", exact: true })).toHaveCount(0);
  await flipY.click();
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((calls) => calls.at(-1)))
    .toMatchObject({ component: "Sprite", field: "flip_y", value: { kind: "bool", value: true } });

  // A value from a short list the engine fixes is the kit's select, never free text.
  await panel.getByRole("button", { name: "Body", exact: true }).click();
  await panel.getByRole("button", { name: "Shape", exact: true }).click();
  const collider = panel.getByRole("region", { name: "Collider" });
  const shape = collider.getByRole("button", { name: "Collider shape", exact: true });
  await expect(shape).toHaveText("capsule");
  await expect(shape).toHaveAttribute("aria-haspopup", "menu");
  await expect(shape).toHaveCSS("background-color", await token(page, "--s3"));
  await expect(shape).toHaveCSS("border-top-color", await token(page, "--ln"));
  await expect(collider.getByRole("textbox", { name: "Collider shape" })).toHaveCount(0);
  await expect(collider.getByRole("button", { name: "Collider senses", exact: true })).toHaveText("moving");
  // A text that takes any words stays a field.
  await expect(collider.getByRole("textbox", { name: "Collider points" })).toBeVisible();
  await shape.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitemcheckbox")).toHaveText(["box", "circle", "capsule", "polygon"]);
  await menu.getByRole("menuitemcheckbox", { name: "circle" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((calls) => calls.at(-1)))
    .toMatchObject({ component: "Collider", field: "shape", value: { kind: "text", value: "circle" } });
  await expect(shape).toHaveText("circle");

  // The link shows the file among the game's files.
  await link.click();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const [dock, library] = ["/src/features/studio/dock.ts", "/src/features/studio/library.ts"];
        const { useDock } = await import(/* @vite-ignore */ dock);
        const { useLibrary } = await import(/* @vite-ignore */ library);
        return [useDock.getState().panel, useLibrary.getState().picked];
      }),
    )
    .toEqual(["assets", "walker.png"]);
});

test("the Inspector's sizes and inks are the kit's, in light too", async ({ workbench: page }) => {
  await openWalker(page);
  const panel = inspector(page);
  await page.evaluate(async () => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme: "light" });
  });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // The head: the picture's ground is the kit's deepest surface in light too, the "..." has the kit's corner.
  const ground = panel.getByTestId("studio-thing-picture").locator("xpath=..");
  expect(await token(page, "--s0")).toBe("rgb(215, 223, 228)");
  await expect(ground).toHaveCSS("background-color", "rgb(215, 223, 228)");
  await expect(panel.getByRole("button", { name: "More" })).toHaveCSS("border-radius", "5px");

  // A row: 76 for the name, the value, 34 for "Why?"; the type 12 on 16; a box's letter 11.5 in the code face.
  const transform = panel.getByRole("region", { name: "Transform" });
  const row = transform.getByText("Position", { exact: true }).locator("xpath=..");
  expect(await row.evaluate((el) => getComputedStyle(el).gridTemplateColumns)).toMatch(/^76px \S+ 34px$/);
  await expect(row).toHaveCSS("line-height", "16px");
  await expect(transform.getByText("X", { exact: true })).toHaveCSS("font-size", "11.5px");

  // "Add a part" is written in a kit ink.
  await expect(panel.getByTestId("studio-add-part")).toHaveCSS("color", await token(page, "--ink2"));
});

test("a value set by hand is marked, its box and its Why?, until it is the file's again", async ({
  workbench: page,
}) => {
  await openWalker(page);
  // A value kept in the scene is a step that Undo takes back, as the host answers.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const kept = () => (window as unknown as { __studioKept: string[] }).__studioKept.length;
    let undone = 0;
    const stack = () => ({ files: ["demo.toml"], undo: kept() - undone, redo: undone });
    h.engine_steps = () => ({ kind: kept() > undone ? "value" : null, step: kept() - undone, ...stack() });
    h.engine_trial_undo = () => {
      const step = kept() - undone++;
      return { kind: "value", step, ...stack(), live: true };
    };
  });
  const panel = inspector(page);
  const transform = panel.getByRole("region", { name: "Transform" });
  const x = transform.getByRole("textbox", { name: "Transform x" });

  // A value set by hand: its box takes the stronger line and the kit's diamond, "Why?" stays seen.
  const box = x.locator("xpath=..");
  const why = transform.getByRole("button", { name: "Why is Transform x so?" });
  const diamond = () => box.evaluate((el) => getComputedStyle(el, "::after").width);
  await expect(box).not.toHaveAttribute("data-changed", "true");
  expect(await diamond()).toBe("auto");
  await x.fill("140");
  await x.press("Enter");
  await panel.getByRole("button", { name: "More" }).focus();
  await page.mouse.move(0, 0);
  await expect(box).toHaveAttribute("data-changed", "true");
  await expect(box).toHaveCSS("border-top-color", await token(page, "--ln3"));
  expect(await diamond()).toBe("5px");
  await expect(why).toHaveCSS("opacity", "1");

  // Undone, the value is the file's again and the marks go.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __studioKept: string[] }).__studioKept))
    .toEqual(["walker Transform.x=140"]);
  await run(page, "studio.step.undo");
  await expect(x).toHaveValue("40.0");
  await expect(box).not.toHaveAttribute("data-changed", "true");
  await expect(box).toHaveCSS("border-top-color", await token(page, "--ln2"));
  expect(await diamond()).toBe("auto");
  await expect(why).toHaveCSS("opacity", "0");
});

type Value = { kind: "number" | "int" | "bool" | "text"; value: number | boolean | string };
const n = (value: number): Value => ({ kind: "number", value });
const i = (value: number): Value => ({ kind: "int", value });
const b = (value: boolean): Value => ({ kind: "bool", value });
const t = (value: string): Value => ({ kind: "text", value });

/**
 * A thing picked that holds these parts, each field as the real engine (r182) answers
 * `world.get` for one of Ballast's things, and the game's pictures at their real sizes
 * (`sheets`, by path in the game's folder). The stub's walker stands in for the thing.
 */
async function openThing(
  page: Page,
  parts: Record<string, Record<string, Value>>,
  sheets: Record<string, [number, number]> = {},
) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    async ([parts, sheets]) => {
      const projectPath = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ projectPath);
      const root: string = useProject.getState().project.root;
      const h = window.__ipc.handlers;
      const ty = { number: "f32", int: "i32", bool: "bool", text: "str" };
      const listed = h.engine_components!;
      h.engine_components = (args) => [
        ...(listed(args) as { name: string }[]).filter((c) => !(c.name in parts)),
        // As r182 does, the engine says which parts the game declares: Ballast's Dart, at game.toml:83.
        { name: "Dart", declared: { file: `${root}/game.toml`, line: 82 }, fields: [] },
        ...Object.entries(parts).map(([name, fields]) => ({
          name,
          declared: null,
          fields: Object.entries(fields).map(([field, value]) => ({
            name: field,
            ty: ty[value.kind],
            default: value,
            role: field === "tint" || field === "color" ? "color" : null,
            range: null,
          })),
        })),
      ];
      const entity = h.engine_entity!;
      h.engine_entity = (args) =>
        args.entity === "e8.0"
          ? Object.entries(parts).map(([component, fields]) => ({
              component,
              fields: Object.entries(fields).map(([name, value]) => ({ name, value })),
            }))
          : entity(args);
      const image = h.fs_read_image!;
      h.fs_read_image = (args) => {
        const size = Object.entries(sheets).find(([path]) => args.path === `${root}/${path}`)?.[1];
        if (!size) return image(args);
        const sheet = document.createElement("canvas");
        [sheet.width, sheet.height] = size;
        const pen = sheet.getContext("2d")!;
        // Cells of 2 by 2, each its own colour: a picture of it shows how its pixels were drawn.
        for (let y = 0; y < size[1]; y += 2)
          for (let x = 0; x < size[0]; x += 2) {
            pen.fillStyle = `rgb(${x % 256}, ${y % 256}, ${(x + y) % 2 ? 40 : 200})`;
            pen.fillRect(x, y, 2, 2);
          }
        return sheet.toDataURL("image/png");
      };
    },
    [parts, sheets] as const,
  );
  await detectStudioProject(page);
  await run(page, "studio.showInspector");
  await run(page, "studio.selectEntity", "e8.0");
}

/** A folded part's words, at its head's end. */
const said = (page: Page, part: string) =>
  inspector(page).getByRole("region", { name: part }).locator("div > span").first();

/** Ballast's `ballast`, a weight cut 14 by 14 out of art/things.png (256 by 128, cuts of many sizes). */
const BALLAST_SPRITE = {
  image: t("art/things.png"),
  frame: t(""),
  w: n(0),
  h: n(0),
  src_x: i(16),
  src_y: i(0),
  src_w: i(14),
  src_h: i(14),
  tint: i(16777215),
  flip_x: b(false),
  flip_y: b(false),
  layer: i(2),
};

test("a thing cut from a sheet of many sizes says its cut, never frames counted by dividing the sheet", async ({
  workbench: page,
}) => {
  await openThing(
    page,
    { Transform: { x: n(88), y: n(23) }, Sprite: BALLAST_SPRITE },
    { "art/things.png": [256, 128] },
  );
  const panel = inspector(page);
  await expect(panel.getByTestId("studio-thing-picture")).toHaveAttribute("data-sheet", "256 × 128");
  await expect(said(page, "Sprite")).toHaveText("things.png · 14 × 14");
  await panel.getByRole("button", { name: "Sprite", exact: true }).click();
  await expect(panel.getByTestId("studio-image-holds")).toHaveText("14 × 14");
  await expect(panel).not.toContainText("frames");
});

test("a folded part of the engine's says itself in words, an empty text too, and drops whole clauses where they do not fit", async ({
  workbench: page,
}) => {
  // hud_room and again of Ballast's common.toml, as r182 answers, and a joint with much to say.
  await openThing(page, {
    Transform: { x: n(44), y: n(498) },
    Text: { text: t(""), size: i(2), color: i(9149364), align: n(0), layer: i(20) },
    Opacity: { alpha: n(1) },
    Inherit: { alpha: n(0), x: n(1), y: n(1) },
    Button: { event: t("again"), off: b(false) },
    Blend: { add: n(1) },
    Screen: {},
    Joint: {
      kind: t("distance"),
      from: t("counterweight_left"),
      to: t("counterweight_right"),
      limit: b(true),
      min: n(0),
      max: n(120),
      power: n(40),
      spring: n(2),
      collide: b(true),
    },
  });
  const panel = inspector(page);
  await panel.getByRole("button", { name: "Transform", exact: true }).click();
  await expect(said(page, "Text")).toHaveText("no text yet · size 2");
  await expect(said(page, "Opacity")).toHaveText("shown in full");
  await expect(said(page, "Inherit")).toHaveText("written by the interface");
  await expect(said(page, "Button")).toHaveText("sends again");
  await expect(said(page, "Blend")).toHaveText("adds as light");
  // Never a field by its raw name and value.
  await expect(panel).not.toContainText(/Alpha \d|Event again|Off no|Add 1|Size 2|Color #/);
  // A part with no fields is a tag: one Tags line names it, as the frame's does.
  await expect(panel.getByRole("region", { name: "Tags" })).toContainText("screen");
  await expect(panel.getByRole("region", { name: "Screen" })).toHaveCount(0);

  // More clauses than the head has room for: the last are left out whole, and nothing is cut by "…".
  const whole =
    "distance · to counterweight_right · holds counterweight_left · 0 to 120 · with a motor · sprung · the two collide";
  const joint = said(page, "Joint");
  await expect(joint.locator("span")).toHaveAttribute("title", whole);
  const shown = (await joint.textContent())!;
  expect(whole.startsWith(`${shown} · `)).toBe(true);
  expect(shown.split(" · ").length).toBeGreaterThan(1);
  expect(await joint.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // One more clause would not have fitted.
  const next = whole
    .split(" · ")
    .slice(0, shown.split(" · ").length + 1)
    .join(" · ");
  expect(
    await joint.evaluate((el, next) => {
      const inner = el.firstElementChild!;
      const was = inner.textContent;
      inner.textContent = next;
      const over = el.scrollWidth > el.clientWidth;
      inner.textContent = was;
      return over;
    }, next),
  ).toBe(true);

  // Stepped, what the interface writes is the engine's own, and is said.
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true }).click();
  await expect(said(page, "Inherit")).toHaveText("hidden");
});

test("a check box in the Inspector is the frame's: 14 by 14 on the kit's deepest ground, in both themes", async ({
  workbench: page,
}) => {
  await openWalker(page);
  const panel = inspector(page);
  await panel.getByRole("button", { name: "Sprite", exact: true }).click();
  const flip = panel.getByRole("checkbox", { name: "Sprite flip_x" });
  // What is drawn of it: the box beside the control itself, which lies unseen over it.
  const box = flip.locator("xpath=following-sibling::*[1]");
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const [ground, line, ink] = [await token(page, "--s0"), await token(page, "--ln3"), await token(page, "--ink")];
    for (const checked of [false, true]) {
      if ((await flip.isChecked()) !== checked) await flip.click();
      await expect(flip).toBeChecked({ checked });
      await page.mouse.move(0, 0);
      const drawn = (await box.boundingBox())!;
      expect([drawn.width, drawn.height]).toEqual([14, 14]);
      const control = (await flip.boundingBox())!;
      expect([control.width, control.height]).toEqual([14, 14]);
      await expect(box).toHaveCSS("border-top-width", "1px");
      await expect(box).toHaveCSS("border-top-color", line);
      await expect(box).toHaveCSS("border-radius", "3px");
      await expect(box).toHaveCSS("background-color", ground);
      await expect(box).toHaveCSS("box-shadow", "none");
      // Checked, it holds a tick in the kit's ink on the same ground.
      await expect(box).toHaveCSS("color", ink);
      await expect(box.locator("svg")).toHaveCount(checked ? 1 : 0);
    }
  }
});

test("the head's picture draws the thing's frame at a whole scale, centred, its pixels square", async ({
  workbench: page,
}) => {
  // Ballast's hero: 16 by 24 of a strip of 128 by 24, in the head's box of 26.
  const sprite = { ...BALLAST_SPRITE, image: t("art/hero.png"), src_x: i(0), src_w: i(16), src_h: i(24) };
  await openThing(page, { Transform: { x: n(120), y: n(28) }, Sprite: sprite }, { "art/hero.png": [128, 24] });
  const head = inspector(page).getByTestId("studio-thing-picture");
  await expect(head).toHaveAttribute("data-drawn", "true");
  // Where the canvas holds ink, and how long each run of one colour is along a row and down a column.
  const drawn = () =>
    head.evaluate((canvas: HTMLCanvasElement) => {
      const { data, width, height } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      const at = (x: number, y: number) => {
        const p = (y * width + x) * 4;
        return data[p + 3] === 0 ? "" : `${data[p]},${data[p + 1]},${data[p + 2]},${data[p + 3]}`;
      };
      let [left, top, right, bottom] = [width, height, -1, -1];
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          if (at(x, y))
            [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
      const runs = (line: string[]) => {
        const out: number[] = [];
        for (let k = 0, from = 0; k <= line.length; k++)
          if (k === line.length || line[k] !== line[from]) {
            out.push(k - from);
            from = k;
          }
        return [...new Set(out)];
      };
      const row = Array.from({ length: right - left + 1 }, (_, k) => at(left + k, top));
      const column = Array.from({ length: bottom - top + 1 }, (_, k) => at(left, top + k));
      return {
        size: [width, height],
        box: [left, top, right - left + 1, bottom - top + 1],
        across: runs(row),
        down: runs(column),
      };
    });
  // The canvas is twice the box (a sharp edge on a dense screen): the frame once is 32 by 48 of its
  // 52, centred, and every cell of the sheet (2 art pixels) is 4 wide and 4 tall, none 3 or 5.
  expect(await drawn()).toEqual({ size: [52, 52], box: [10, 2, 32, 48], across: [4], down: [4] });
  expect((await head.boundingBox())!.width).toBe(26);
});

test("a select's list hangs under its button, as wide, named for its field; a value picked by hand is marked on the button", async ({
  workbench: page,
}) => {
  await openWalker(page);
  const panel = inspector(page);
  await panel.getByRole("button", { name: "Body", exact: true }).click();
  await panel.getByRole("button", { name: "Shape", exact: true }).click();
  const shape = panel.getByRole("button", { name: "Collider shape", exact: true });
  await expect(shape).not.toHaveAttribute("data-changed", "true");
  await expect(shape).toHaveCSS("border-top-color", await token(page, "--ln"));
  await shape.click();
  await expect(shape).toHaveAttribute("aria-expanded", "true");

  // The list is the field's, by name; never "Context menu".
  const menu = page.getByRole("menu", { name: "Collider shape", exact: true });
  await expect(menu).toBeVisible();
  await expect(page.getByRole("menu", { name: "Context menu" })).toHaveCount(0);
  // Its box: the button's width, its left edge on the button's, the kit's gap of 4 under it.
  const list = menu.locator("xpath=ancestor::*[@data-popup][1]");
  // Once it has come in: it eases into place.
  await list.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const [at, under] = [(await shape.boundingBox())!, (await list.boundingBox())!];
  expect(Math.abs(under.width - at.width)).toBeLessThan(0.6);
  expect(Math.abs(under.x - at.x)).toBeLessThan(0.6);
  expect(Math.abs(under.y - (at.y + at.height + 4))).toBeLessThan(0.6);

  await menu.getByRole("menuitemcheckbox", { name: "circle" }).click();
  await expect(shape).toHaveText("circle");
  await expect(menu).toHaveCount(0);
  await page.mouse.move(0, 0);
  // Set by hand: the button's line a step stronger and the kit's diamond before its chevron, as a number's box.
  await expect(shape).toHaveAttribute("data-changed", "true");
  await expect(shape).toHaveCSS("border-top-color", await token(page, "--ln3"));
  const diamond = shape.locator("[data-set-mark]");
  await expect(diamond).toHaveCSS("width", "5px");
  await expect(diamond).toHaveCSS("background-color", await token(page, "--ink"));
  const [mark, chevron] = [(await diamond.boundingBox())!, (await shape.locator("svg").boundingBox())!];
  expect(mark.x + mark.width).toBeLessThanOrEqual(chevron.x);
});

test("the Image row's link brings the picked file into view among the game's files", async ({ workbench: page }) => {
  await openWalker(page);
  // A game with many files: the walker's sheet is the last of them, far under the fold.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const dir = h.fs_read_dir!;
    h.fs_read_dir = (args) => {
      const listed = dir(args) as { name: string; path: string }[];
      const sheet = listed.find((f) => f.name === "walker.png");
      if (!sheet) return listed;
      const root = sheet.path.slice(0, -"walker.png".length);
      const more = Array.from({ length: 90 }, (_, k) => {
        const name = `a${String(k).padStart(2, "0")}.luau`;
        return { ...sheet, name, path: `${root}${name}` };
      });
      return [...more, ...listed];
    };
  });
  const panel = inspector(page);
  await panel.getByRole("button", { name: "Sprite", exact: true }).click();
  await panel.getByTestId("studio-image-link").click();

  const picked = page.getByRole("listbox", { name: "Files" }).getByRole("option", { selected: true });
  await expect(picked).toContainText("walker.png");
  // It is picked and seen: whole inside the part of the list that shows, which had to scroll to it.
  await expect
    .poll(() =>
      picked.evaluate((el) => {
        let scroller = el.parentElement!;
        while (scroller.scrollHeight <= scroller.clientHeight && scroller.parentElement)
          scroller = scroller.parentElement;
        const [box, view] = [el.getBoundingClientRect(), scroller.getBoundingClientRect()];
        return {
          scrolled: scroller.scrollTop > 0,
          within: box.top >= view.top - 0.5 && box.bottom <= view.bottom + 0.5,
        };
      }),
    )
    .toEqual({ scrolled: true, within: true });
  await expect(picked).toBeInViewport({ ratio: 1 });
});

test("a thing from a scene the scene starts from says that file and its line in the head", async ({
  workbench: page,
}) => {
  await openWalker(page);
  const where = inspector(page).getByTestId("studio-thing-source");
  // As Ballast's rooms do: the scene's first line names a shared scene, and the walker is written there.
  await saveStudioFile(
    page,
    "common.toml",
    "# What every room starts with.\n\n[walker]\nTransform = { x = 40, y = 60 }\n",
  );
  await saveStudioFile(page, "demo.toml", 'include = ["common.toml"]\n\n[ground]\nTransform = { x = 480, y = 98 }\n');
  await run(page, "studio.selectEntity", "e1.0");
  await expect(where).toHaveText("demo.toml:3");
  await run(page, "studio.selectEntity", "e8.0");
  await expect(where).toHaveText("common.toml:3");
  await expect(where).toHaveAttribute("title", "Show in Code");
});
