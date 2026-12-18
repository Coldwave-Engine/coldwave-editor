/**
 * A folder opened with "Only read its files" (home.html, frame w12): the editor with nothing
 * running. The transport says the scripts have not run and offers the other answer, and what
 * the window shows of the game is read from its text.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { PINNED_RELEASE } from "./studioFixture";
import { openToRead } from "./unrunFixture";

const SHOTS = process.env.HOME_SHOTS;
/**
 * The Game tab and the find field's mark at 1442 beside the scene's crumb: the tab's word at frame
 * w12's x less the 61 of its window's lights (299, here 237). The find field is the main frame's:
 * in the middle of what the bar's two ends leave it (frames-inter F-rest: the field at 573.53
 * between the modes' end and Undo at 1084.53), so with no lights here its mark is at 561. Home frame
 * w12 centres its field on the window (box 561, mark 570), an older shell: the main frame wins.
 */
const [GAME_TAB_X, FIND_ICON_X] = [225, 561];

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await page.screenshot({ path: `${SHOTS}/home-${name}-${mode}.png`, animations: "disabled" });
  }
}

test("a game opened only to read: nothing runs, the transport says so, and the window is its text", async ({
  workbench: page,
}) => {
  await openToRead(page);
  const transport = page.getByRole("toolbar", { name: "Game" });
  // The transport says it in one line, where the test's line and Record stand.
  const line = page.getByTestId("studio-not-run");
  await expect(line).toHaveText("boss-rush's scripts have not run. They run as it loads and while it plays.");
  await expect(page.getByRole("button", { name: /Record this run/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open and run" })).toBeVisible();
  // Nothing was asked to run, and nothing is said to have failed.
  expect(await ipcCalls(page, "engine_start")).toEqual([]);
  expect(await ipcCalls(page, "engine_check")).toEqual([]);
  await expect(page.getByText("The game could not start")).toHaveCount(0);
  await expect(page.getByText("Does not start")).toHaveCount(0);
  await expect(page.getByText(/Restricted Mode/)).toHaveCount(0);
  // The keys that move a game are off: there is no game to move.
  for (const name of ["From the start", "Step back", "Play", "Step"])
    await expect(transport.getByRole("button", { name, exact: true })).toBeDisabled();
  await expect(page.getByLabel("Step counter")).toHaveText("0:00.0 step 0");
  // The picture's place: the game's frame at its size, and why it is empty.
  await expect(page.getByTestId("studio-read-tag")).toHaveText("arenano picture: nothing has run");
  const frame = (await page.getByTestId("studio-read-frame").boundingBox())!;
  expect([frame.width, frame.height]).toEqual([640, 360]);
  // As the frame places it: the middle of the picture's pane, with the rulers counting the game's own
  // frame from its corner, the zoom in the rulers' corner and the view button.
  if ((page.viewportSize()?.width ?? 0) === 1442) expect([frame.x, frame.y]).toEqual([355, 171]);
  const rulerX = page.getByTestId("studio-ruler-x");
  await expect(rulerX.locator("text")).toHaveText(["0", "64", "128", "192", "256", "320"]);
  const zero = (await rulerX.locator("text").first().boundingBox())!;
  expect(Math.round(zero.x - frame.x)).toBe(3);
  await expect(page.getByTestId("studio-ruler-y")).toBeVisible();
  await expect(page.getByTestId("studio-picture-tag")).toHaveText("200%");
  await expect(page.getByRole("button", { name: /^What the picture shows/ })).toBeVisible();
  // The sentence is whole, and nothing is measured against a step's time: no step was made.
  const say = page.getByTestId("studio-not-run").locator("> span");
  expect(
    await say.evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      return [words.getBoundingClientRect().width <= el.getBoundingClientRect().width + 0.01, el.textContent];
    }),
  ).toEqual([true, "boss-rush's scripts have not run. They run as it loads and while it plays."]);
  await expect(page.getByRole("group", { name: "Step cost" }).locator('svg text, svg path:not([d=""])')).toHaveCount(0);
  // The inspector: the game, as its project file writes it.
  const inspector = page.getByTestId("studio-read-inspector");
  await expect(inspector).toContainText("boss-rush");
  await expect(inspector).toContainText("game.toml, read as text");
  await expect(inspector.getByRole("region", { name: "Game" })).toHaveText("GameFrameW320H180Scenes3Scripts6");
  await expect(inspector.getByRole("region", { name: "Values" })).toHaveText("Valuesappear once it runs");
  // The things the scene's text writes, the included scene's first; like things are one row.
  const things = page.getByTestId("studio-read-things").getByRole("option");
  await expect(things).toHaveText(["camera", "score", "ground", "player", "boss", "bats5", "lamps3"]);
  await expect(page.getByTestId("studio-things")).toHaveText("13");
  // The dock: the engine, and that it was not started for this game.
  await expect(page.getByTestId("studio-engine-line")).toHaveText(
    `engine ${PINNED_RELEASE} · not started for this game`,
  );
  await expect(page.getByTestId("studio-stats")).toHaveCount(0);
  // Loop is on, as the frame draws it (home w12).
  await expect(page.getByTestId("studio-loop")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-loop")).toBeEnabled();
  // The bar: the scene the game starts in, as its project file names it, beside the game's name;
  // so Game / Code and the find field stand where frame w12 has them.
  const scene = page.getByTestId("studio-scene");
  await expect(scene).toHaveText("arena");
  if ((page.viewportSize()?.width ?? 0) === 1442) {
    const game = page.getByRole("tab", { name: "Game", exact: true });
    const find = page.locator("[data-find-field] svg").first();
    expect([Math.round((await game.boundingBox())!.x), Math.round((await find.boundingBox())!.x)]).toEqual([
      GAME_TAB_X,
      FIND_ICON_X,
    ]);
  }
  // Its menu names the scenes the project file names, and opens none: nothing runs.
  await scene.click();
  const menu = page.getByRole("menu");
  const rows = menu.locator('[role^="menuitem"]');
  await expect(rows).toHaveText(["arena", "boss", "end"]);
  for (const row of await rows.all()) await expect(row).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await page.mouse.move(700, 400);
  await shots(page, "w12");
});

test("a thing of a game opened only to read opens where its table is written", async ({ workbench: page }) => {
  await openToRead(page);
  const things = page.getByTestId("studio-read-things");
  await things.getByRole("option", { name: "bats" }).click();
  await things.getByRole("option", { name: "bat_3" }).click();
  // Beside the game, in Code: the scene's file (the line is unrun.test.ts's).
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: /arena\.toml/ }).first()).toBeVisible();
});

test("Open and run is the yes: the folder may run from then on, and the game starts, by the button or ⌘⏎", async ({
  workbench: page,
}) => {
  await openToRead(page);
  await page.getByRole("button", { name: "Open and run" }).click();
  await expect.poll(() => ipcCalls(page, "project_trust_set")).toHaveLength(1);
  const [answer] = await ipcCalls(page, "project_trust_set");
  expect(answer).toMatchObject({ trusted: true, folder: false });
  // No second question: the game starts and plays (a maintainer's decision, 8 Dec), and the transport is a playing game's.
  await expect.poll(() => ipcCalls(page, "engine_start")).toHaveLength(1);
  await expect(page.getByTestId("studio-not-run")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Record this run/ })).toBeVisible();
  await expect.poll(() => ipcCalls(page, "engine_play").then((calls) => calls.length)).toBeGreaterThanOrEqual(1);
  await expect(page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Pause" })).toBeEnabled();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("⌘⏎ gives the other answer from anywhere but a field being written in", async ({ workbench: page }) => {
  await openToRead(page);
  await expect(page.getByTestId("studio-not-run")).toBeVisible();
  const find = page.getByTestId("studio-read-things").getByRole("searchbox");
  await find.click();
  await expect(find).toBeFocused();
  await page.keyboard.press("Meta+Enter");
  expect(await ipcCalls(page, "project_trust_set")).toEqual([]);
  await page.getByTestId("studio-read-tag").click();
  await page.keyboard.press("Meta+Enter");
  await expect.poll(() => ipcCalls(page, "engine_start")).toHaveLength(1);
});

test("a game in C# with a long name: its scripts are counted, and the line gives way before the keys and the clock", async ({
  workbench: page,
}) => {
  const name = "a-three-dimensional-kart-racer-in-c-sharp";
  const project = [
    'scene = "arena.toml"',
    'scripts = ["Main.cs"]',
    'libraries = ["core/Race/Sim.cs", "core/Race/Pilot.cs", "game/Hud.cs", "kit/Color.cs"]',
    "",
    "[window]",
    "size = [320, 180]",
    "",
  ].join("\n");
  await openToRead(page, { name, files: { "game.toml": project } });
  // What the project file names, whatever the language: the starting script and its libraries.
  await expect(page.getByTestId("studio-read-inspector").getByRole("region", { name: "Game" })).toHaveText(
    "GameFrameW320H180Scenes3Scripts5",
  );
  const line = page.getByTestId("studio-not-run");
  await expect(line).toHaveAttribute(
    "title",
    `${name}'s scripts have not run. They run as it loads and while it plays.`,
  );
  // Each key, the clock's two parts and the line stand side by side, none over another.
  const transport = page.getByRole("toolbar", { name: "Game" });
  const boxes = [
    ...(await transport.getByRole("button").all()),
    page.getByLabel("Step counter").locator("> span").first(),
    page.getByLabel("Step counter").locator("> span").last(),
    line,
    page.getByRole("button", { name: "Open and run" }),
  ];
  const spans = await Promise.all(boxes.map(async (box) => (await box.boundingBox())!));
  for (let i = 1; i < spans.length; i++) {
    expect(spans[i]!.x, `box ${i} starts where box ${i - 1} ends`).toBeGreaterThanOrEqual(
      spans[i - 1]!.x + spans[i - 1]!.width - 0.5,
    );
  }
  // So the sentence is cut, with "…", and said whole in its title.
  const say = line.locator("> span");
  expect(await say.evaluate((el) => [el.scrollWidth > el.clientWidth, getComputedStyle(el).textOverflow])).toEqual([
    true,
    "ellipsis",
  ]);
});
