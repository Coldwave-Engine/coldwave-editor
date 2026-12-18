/**
 * The Inspector with nothing picked shows the game itself (rest frame 4): its head, its
 * `[tuning]` numbers as they run with "Why?", the line that says whether the project file has
 * them, and its other tables folded. The engine's side answers as the pinned engine did for a
 * game with these tables (`game.info`, `graph.uses`).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures of the card there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

/** The project file of the frame's game: six numbers, and every table the card says. */
const GAME_TOML = [
  'name = "First 2D"',
  'scene = "demo.toml"',
  'scripts = ["demo.luau"]',
  "",
  "[window]",
  "size = [960, 540]",
  'filter = "nearest"',
  "",
  "[input]",
  'actions = ["jump"]',
  "",
  "[tuning]",
  "speed = 48",
  "jump = 132",
  "push = 90",
  "bounce = 0.92",
  "slime_speed = 14",
  "slime_range = 30",
  "",
  "[physics]",
  "gravity = [0, -980]",
  "substeps = 4",
  "",
  "[clips]",
  'idle = { image = "art/hero.png", frame = [12, 17], at = [0, 0], count = 2, fps = 4 }',
  'run = { image = "art/hero.png", frame = [12, 17], at = [0, 17], count = 6 }',
  'jump = { image = "art/hero.png", frame = [12, 17], at = [0, 34], count = 3, fps = 12, loop = false }',
  'land = { image = "art/hero.png", frame = [12, 17], at = [0, 51], count = 2, loop = false, end = "landed" }',
  "",
  "[ui]",
  'y = "move_y"',
  'accept = "jump"',
  "",
  "[ui.theme]",
  "focus = 0xf2a53b",
  "",
].join("\n");

const NUMBERS: [string, number][] = [
  ["speed", 48],
  ["jump", 132],
  ["push", 90],
  ["bounce", 0.92],
  ["slime_speed", 14],
  ["slime_range", 30],
];

async function openGame(page: Page, tuned = true, project = GAME_TOML, actions?: string[]) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  if (actions) {
    // The engine says the project's actions as the file lists them.
    await page.evaluate((actions) => {
      const h = window.__ipc.handlers;
      const info = h.engine_info!;
      h.engine_info = (args) => ({ ...(info(args) as object), actions });
    }, actions);
  }
  if (tuned) {
    await page.evaluate(
      ({ text, numbers }) => {
        const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
        game.files[`${game.root}/game.toml`] = text;
        game.tuning = numbers.map(([name, value]) => ({
          name,
          value,
          default: value,
          min: null,
          max: null,
          step: null,
        }));
        game.tuningUses = {
          speed: [
            { column: 15, file: "demo.luau", how: "tuning", line: 12 },
            { column: 1, file: "game.toml", how: "project", line: 13 },
          ],
        };
      },
      { text: project, numbers: NUMBERS },
    );
  }
  await detectStudioProject(page);
}

async function theme(page: Page, theme: "dark" | "light") {
  await page.evaluate(async (theme) => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

/** A picture of the window in each theme, when asked for. */
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const look of ["dark", "light"] as const) {
    await theme(page, look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
}

const token = (page: Page, name: string) =>
  page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const card = (page: Page) => inspector(page).getByTestId("studio-game-card");
const row = (page: Page, name: string) => card(page).locator(`[data-tuning="${name}"]`);

/** An agent (or `frost`) sets a number while the game runs, as `tuning.set` does: the file keeps its own. */
async function setWhileRunning(page: Page, name: string, value: number) {
  await page.evaluate(
    async ({ name, value }) => {
      const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
      game.tuning = game.tuning!.map((t) => (t.name === name ? { ...t, value } : t));
      (game.tuningSets ??= []).push({ name, step: game.studio.step, value });
      // The card reads the game again as it steps.
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction("studio.game.step");
    },
    { name, value },
  );
}

test("with nothing picked the Inspector shows the game: its head, its tuning and its tables folded", async ({
  workbench: page,
}) => {
  await openGame(page);
  const panel = card(page);
  // The head: the game's name over its project file and what it holds, as the engine lists them.
  await expect(panel.getByTestId("studio-game-head")).toContainText("game.toml · 1 scene · 1 script");
  await expect(panel.getByTestId("studio-game-picture")).toHaveAttribute("data-drawn", "true");
  await expect(inspector(page)).not.toContainText("Click a thing in the game");
  // Tuning is open at rest: how many numbers, and how a script reads one.
  const tuning = panel.getByRole("group", { name: "Tuning" });
  await expect(tuning.getByRole("button", { name: "Tuning" })).toHaveAttribute("aria-expanded", "true");
  await expect(tuning).toContainText("6 numbers · tuning.NAME in a script");
  // Each number by its name as a script writes it, in the code face, with its value as it runs.
  for (const [name, value] of NUMBERS) await expect(row(page, name)).toContainText(`${name}${value}`);
  const name = row(page, "slime_speed").locator("span").first();
  await expect(name).toHaveText("slime_speed");
  expect(await name.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/mono/i);
  expect(await name.evaluate((el) => getComputedStyle(el).fontSize)).toBe("11px");
  await expect(panel.getByTestId("studio-tuning-line")).toHaveText("game.toml has every number as it runs");
  // The other tables are folded and say themselves in brief: the engine's window and input,
  // the project file's physics, clips and interface.
  for (const [table, says] of [
    ["Window", "960 × 540 · nearest"],
    ["Input", "jump · 1 player"],
    ["Physics", "gravity 0, −980 · 4 substeps"],
    ["Clips", "4 on art/hero.png"],
    // The focus ring is said in words, never as the file's number.
    ["Interface", "move_y, jump · a focus ring"],
  ] as const) {
    const part = panel.getByRole("group", { name: table, exact: true });
    await expect(part.getByRole("button", { name: table })).toHaveAttribute("aria-expanded", "false");
    await expect(part).toHaveText(`${table}${says}`);
  }
  // Opened, the ring is its colour: a chip and the colour's six letters.
  const ui = panel.getByRole("group", { name: "Interface", exact: true });
  await ui.getByRole("button", { name: "Interface" }).click();
  await expect(ui.getByTestId("studio-focus-ring")).toHaveText("#f2a53b");
  await expect(ui).not.toContainText("0x");
  await ui.getByRole("button", { name: "Interface" }).click();
  // Every row of the card is one height on the frame's grid: 22 a head, 26 a number.
  expect(await tuning.getByRole("button", { name: "Tuning" }).evaluate((el) => el.parentElement!.offsetHeight)).toBe(
    22,
  );
  expect(await row(page, "speed").evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(26);
  await shoot(page, "R4-game");
});

test("a table's summary too long for its head is cut with an ellipsis, clear of the table's name", async ({
  workbench: page,
}) => {
  // Seven actions, as the walked game declares them: more words than 340 px hold.
  const actions = ["move", "jump", "down", "restart", "pause", "menu", "accept"];
  await openGame(page, true, GAME_TOML.replace('actions = ["jump"]', `actions = ${JSON.stringify(actions)}`), actions);
  const input = card(page).getByRole("group", { name: "Input" });
  const name = input.getByRole("button", { name: "Input", exact: true });
  const sum = input.getByText(/^move, jump, down/);
  await expect(sum).toBeVisible();
  const [named, said, head] = (await Promise.all([name, sum, input].map(async (l) => (await l.boundingBox())!))) as [
    Box,
    Box,
    Box,
  ];
  // The name is whole, the summary starts the frame's 10 after it and ends at the head's 8.
  expect(await name.evaluate((b) => b.scrollWidth <= b.clientWidth)).toBe(true);
  expect(
    said.x - (named.x + named.width) + (await sum.evaluate((e) => parseFloat(getComputedStyle(e).paddingLeft))),
  ).toBeCloseTo(10, 0);
  expect(head.x + head.width - (said.x + said.width)).toBeCloseTo(8, 0);
  expect(await sum.evaluate((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow)).toBe("ellipsis");
  // The head's sign is the frame's 12, so its name starts where the frame's does: 28 in.
  expect(await name.locator("svg").evaluate((i) => [i.clientWidth, i.clientHeight])).toEqual([12, 12]);
  const text = await name.evaluate((b) => {
    const range = document.createRange();
    range.selectNodeContents(b.lastChild!);
    return range.getBoundingClientRect().x;
  });
  expect(text - head.x).toBeCloseTo(28, 0);
  await shoot(page, "game-card-long-input");
});

type Box = { x: number; y: number; width: number; height: number };

test("a game with no actions says so in its Input head, as the transport says it has no keys", async ({
  workbench: page,
}) => {
  await openGame(page, true, GAME_TOML.replace('actions = ["jump"]', "actions = []"), []);
  const input = card(page).getByRole("group", { name: "Input" });
  await expect(input).toHaveText("InputNo actions · 1 player");
  // Opened, the table says the same in its rows.
  await input.getByRole("button", { name: "Input", exact: true }).click();
  await expect(input).toContainText("Actionsnone");
});

test("a game with no [tuning], [physics], [clips] or [ui] says so and draws no table it does not have", async ({
  workbench: page,
}) => {
  await openGame(page, false);
  const panel = card(page);
  await expect(panel.getByTestId("studio-game-head")).toContainText("game.toml · 1 scene · 1 script");
  await expect(panel.getByRole("group", { name: "Tuning" })).toContainText("no numbers");
  await expect(panel.getByRole("group", { name: "Tuning" })).toContainText("game.toml has no [tuning] table.");
  await expect(panel.getByRole("group", { name: "Window" })).toContainText("960 × 540 · nearest");
  for (const table of ["Physics", "Clips", "Interface"]) {
    await expect(panel.getByRole("group", { name: table, exact: true })).toHaveCount(0);
  }
});

test("a number set while the game runs is marked, and the line says it is not yet in the project file", async ({
  workbench: page,
}) => {
  await openGame(page);
  await expect(row(page, "speed")).toContainText("48");
  await setWhileRunning(page, "speed", 56);
  const value = row(page, "speed").locator("[data-changed]").first();
  await expect(row(page, "speed")).toContainText("56");
  // The mark says what the project file has.
  await expect(value).toHaveAttribute("title", "Set while the game runs: game.toml has 48");
  await expect(card(page).getByTestId("studio-tuning-line")).toHaveText("speed is not yet in game.tomlWrite it");
  // Its "Why?" stays in sight, as a value set by hand keeps it.
  await expect(row(page, "speed").getByRole("button", { name: "Why is speed so?" })).toHaveCSS("opacity", "1");
  await setWhileRunning(page, "jump", 140);
  await expect(card(page).getByTestId("studio-tuning-line")).toHaveText("2 numbers are not yet in game.tomlWrite them");
  await shoot(page, "R4-set");
});

test("Why? on a tuning number says where it is written and which line reads it, and opens that line", async ({
  workbench: page,
}) => {
  await openGame(page);
  await setWhileRunning(page, "speed", 56);
  await expect(row(page, "speed")).toContainText("56");
  const ask = row(page, "speed").getByRole("button", { name: "Why is speed so?" });
  // Reached by the keyboard as by the pointer.
  await ask.focus();
  await page.keyboard.press("Enter");
  const why = card(page).getByTestId("studio-tuning-why");
  await expect(ask).toHaveAttribute("aria-expanded", "true");
  await expect(why).toContainText("tuning.speed is 56");
  // The engine's history says the step it was set at; it does not say whose hand set it.
  await expect(why).toContainText("since step 0");
  await expect(why.locator('[data-why="set"]')).toHaveText(
    "Set bytuning.set at step 0, while the game ran. game.toml:13 has 48.",
  );
  await expect(why.locator('[data-why="read"]')).toHaveText("Read bydemo.luau:12");
  await expect(why.locator('[data-why="applies"]')).toContainText("now. A copy a script kept in a local");
  // A number as its file has it, that no script reads: said so, in words.
  // (The card hangs over the rows under it, as the frame's: the next row is asked by the keyboard.)
  await row(page, "bounce").getByRole("button", { name: "Why is bounce so?" }).focus();
  await page.keyboard.press("Enter");
  await expect(why).toContainText("tuning.bounce is 0.92");
  await expect(why).toContainText("from game.toml");
  await expect(why.locator('[data-why="set"]')).toHaveText("Set bygame.toml:16");
  await expect(why.locator('[data-why="read"]')).toHaveText("Read byNo script reads it.");
  await expect(why.locator('[data-why="applies"]')).toHaveText("Appliesas written.");
  await shoot(page, "R4-why");
  // Escape shuts it.
  await page.keyboard.press("Escape");
  await expect(why).toHaveCount(0);
  // The line that reads it opens in Code.
  await ask.click();
  await why.getByRole("button", { name: "demo.luau:12" }).click();
  await expect(
    page.getByRole("tablist", { name: "Views of the game" }).getByRole("tab", { name: "Code" }),
  ).toHaveAttribute("aria-selected", "true");
});

test("a table of the game opens on what it holds, and names its line of the project file", async ({
  workbench: page,
}) => {
  await openGame(page);
  const physics = card(page).getByRole("group", { name: "Physics" });
  await physics.getByRole("button", { name: "Physics" }).click();
  await expect(physics.getByRole("button", { name: "Physics" })).toHaveAttribute("aria-expanded", "true");
  await expect(physics).toContainText("Gravity0, −980");
  await expect(physics).toContainText("Substeps4");
  await expect(physics.getByRole("button", { name: "game.toml:20" })).toBeVisible();
  // The clips, a line each as the frame's list says one: how many frames, how fast, once or looping.
  const clips = card(page).getByRole("group", { name: "Clips" });
  await clips.getByRole("button", { name: "Clips" }).click();
  await expect(clips.locator('[data-clip="idle"]')).toHaveText("idle2 frames · 4/s");
  await expect(clips.locator('[data-clip="run"]')).toHaveText("run6 frames");
  await expect(clips.locator('[data-clip="jump"]')).toHaveText("jump3 frames · 12/s · once");
  await expect(clips.locator('[data-clip="land"] button')).toHaveAttribute(
    "title",
    "Show land in the Animation layout",
  );
  await clips.getByRole("button", { name: "Clips" }).click();
  await physics.getByRole("button", { name: "Physics" }).click();
  await expect(physics).toHaveText("Physicsgravity 0, −980 · 4 substeps");
});

test("the game's card keeps the kit's inks in light", async ({ workbench: page }) => {
  await openGame(page);
  await theme(page, "light");
  const line = card(page).getByTestId("studio-tuning-line");
  await expect(line).toHaveText("game.toml has every number as it runs");
  expect(await line.evaluate((el) => getComputedStyle(el).color)).toBe(await token(page, "--ink2"));
  expect(await line.locator("svg").evaluate((el) => getComputedStyle(el).color)).toBe(await token(page, "--grn"));
  expect(
    await row(page, "speed")
      .locator("span")
      .first()
      .evaluate((el) => getComputedStyle(el).color),
  ).toBe(await token(page, "--ink3"));
  // The keyboard's place is the kit's ring in the second ink, never the accent.
  const ask = row(page, "speed").getByRole("button", { name: "Why is speed so?" });
  await page.keyboard.press("Tab");
  await ask.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(ask).toBeFocused();
  expect(await ask.evaluate((el) => getComputedStyle(el).outlineColor)).toBe(await token(page, "--ink2"));
});
