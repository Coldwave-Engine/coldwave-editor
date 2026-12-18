/**
 * The Animation layout (rest frame 5): a picture's clips on their sheet. The assets over the
 * clips of the picture, the picture with each clip's frames outlined where the game was, the
 * picked clip in the Inspector with each row written into the project file as one step of
 * Undo, who plays it, and which clip the thing plays on the timeline. The engine's side
 * answers as the pinned engine did for a game of this kind (clipsFixture.ts).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { CLIPS_TOML, openAnimation, playedTo, stubClips } from "./clipsFixture";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures of the layout there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

async function openGame(page: Page, project = CLIPS_TOML, says = false) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await stubClips(page, project, says);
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

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const card = (page: Page) => inspector(page).getByTestId("studio-clip-card");
const sheet = (page: Page) => page.getByTestId("studio-clip-sheet");
const list = (page: Page) => page.getByTestId("studio-clip-list");
const row = (page: Page, name: string) => card(page).locator(`[data-row="${name}"]`);

const lane = (page: Page, name: string) => page.getByTestId("studio-surface").getByRole("group", { name, exact: true });
const projectFile = (page: Page) =>
  page.evaluate(() => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    return Object.entries(files).find(([path]) => path.endsWith("/game.toml"))![1];
  });
const lineOf = async (page: Page, clip: string) =>
  (await projectFile(page)).split("\n").find((line) => line.startsWith(`${clip} =`));
const token = (page: Page, name: string) =>
  page.evaluate((name) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);
const studio = <T>(page: Page, read: string) =>
  page.evaluate(async (read) => {
    const [store, arrangement] = ["/src/features/studio/store.ts", "/src/features/studio/arrangement.ts"];
    const s = (await import(/* @vite-ignore */ store)).useStudio.getState();
    const a = (await import(/* @vite-ignore */ arrangement)).useArrangement.getState();
    return ({ selection: s.selection, step: s.step, arrangement: a.arrangement } as Record<string, unknown>)[read];
  }, read) as Promise<T>;

test("the Animation layout is the assets over a picture's clips, the picture with its clips outlined, the clip in the Inspector", async ({
  workbench: page,
}) => {
  await openGame(page);
  await openAnimation(page, "run");
  await playedTo(page, 36);
  await expect(page.getByTestId("studio-arrangement")).toContainText("Animation");

  // Left: the assets, the picture chosen, and its clips under them in a pane 216 high.
  const clips = list(page).getByRole("listbox", { name: "The clips of art/hero.png" });
  await expect(clips.getByRole("option")).toHaveText([
    "idle2 frames · 4/s",
    "run6 frames · 10/s",
    "jump3 frames · 12/s · once",
    "land2 frames · 12/s · once",
  ]);
  await expect(clips.getByRole("option", { selected: true })).toHaveText(/^run/);
  await expect(clips.getByRole("option", { selected: true })).toHaveCSS("font-weight", "600");
  await expect(clips.getByRole("option").first()).toHaveCSS("height", "22px");
  expect((await list(page).boundingBox())!.height).toBe(216);
  await expect(list(page)).toContainText("art/hero.png");
  await expect(page.getByRole("option", { name: "hero.png" })).toHaveAttribute("aria-selected", "true");

  // Middle: the picture at a whole scale, 64 from the stage's left; the picked clip's frames in a
  // full line, the others dashed; the frame showing now in the kit's red.
  const picture = sheet(page).getByRole("img", { name: "art/hero.png" });
  await expect(picture).toHaveAttribute("data-scale", "7");
  await expect(sheet(page)).toContainText("700%");
  const [stage, drawn] = [(await sheet(page).boundingBox())!, (await picture.boundingBox())!];
  expect([drawn.x - stage.x, drawn.width, drawn.height]).toEqual([64, 504, 476]);
  const on = sheet(page).locator('[data-clip-box="run"] rect');
  const off = sheet(page).locator('[data-clip-box="idle"] rect');
  await expect(on).toHaveCSS("stroke-dasharray", "none");
  await expect(off).toHaveCSS("stroke-dasharray", "3px, 3px");
  const now = page.getByTestId("studio-clip-now");
  await expect(now).toHaveAttribute("data-clip", "run");
  await expect(now).toHaveAttribute("data-frame", "1");
  await expect(now).toHaveCSS("stroke", await token(page, "--red"));
  // The second frame of the run: a frame across, on the run's row.
  const box = (await now.boundingBox())!;
  expect(Math.round(box.x - drawn.x)).toBe(12 * 7 - 2);
  expect(Math.round(box.y - drawn.y)).toBe(17 * 7 - 2);

  // The preview: the thing at the rail, the frame the engine says its clip shows.
  const preview = page.getByTestId("studio-clip-preview");
  await expect(preview).toHaveText("player, at the railthe frame beforerun · frame 2 of 6 · step 36");
  expect(Math.round((await preview.boundingBox())!.x - (drawn.x + drawn.width))).toBe(70);

  // Right: the clip, each value as its line writes it, and the line itself in a well.
  await expect(card(page).getByTestId("studio-clip-head")).toHaveText(/^runa clip · game\.toml:11/);
  await expect(card(page).getByTestId("studio-clip-glyph")).toHaveAttribute("data-drawn", "true");
  await expect(row(page, "Image").getByRole("button")).toHaveText("art/hero.png");
  await expect(card(page).getByLabel("Frame width")).toHaveValue("12");
  await expect(card(page).getByLabel("Frame height")).toHaveValue("17");
  await expect(card(page).getByLabel("Starts at X")).toHaveValue("0");
  await expect(card(page).getByLabel("Starts at Y")).toHaveValue("17");
  await expect(card(page).getByLabel("Count")).toHaveValue("6");
  // The line writes no speed: the engine's own, shown quietly.
  await expect(card(page).getByLabel("Speed, frames a second")).toHaveValue("");
  await expect(card(page).getByLabel("Speed, frames a second")).toHaveAttribute("placeholder", "10");
  await expect(card(page).getByRole("checkbox", { name: "Loop" })).toBeChecked();
  await expect(row(page, "At the end")).toHaveCount(0);
  await expect(card(page).getByRole("group", { name: "Events" })).toContainText("2 a loop");
  await expect(card(page).getByLabel("The event frame 2 sends")).toHaveValue('"footstep"');
  await expect(card(page).getByLabel("The event frame 5 sends")).toHaveValue('"footstep"');
  await expect(card(page).getByRole("group", { name: "Played by" })).toContainText("player · demo.luau:6");
  const well = card(page).getByTestId("studio-clip-toml");
  await expect(well).toHaveText(
    /^game\.toml:11\nrun = \{ image = "art\/hero\.png", frame = \[12, 17\], at = \[0, 17\], count = 6, events/,
  );
  await expect(well).toHaveCSS("font-size", "10.5px");
  await expect(well).toHaveCSS("background-color", await token(page, "--s0"));
  // A section follows the last row of the one before with no air between, as the frame has them.
  const loop = (await row(page, "Loop").boundingBox())!;
  const events = (await card(page).getByRole("group", { name: "Events" }).boundingBox())!;
  expect(events.y - (loop.y + loop.height)).toBe(0);

  // Foot: which clip the thing plays, stretch by stretch; the picked clip's in full ink.
  const stretches = lane(page, "player · clip").getByRole("button");
  await expect(stretches).toHaveCount(3);
  expect(
    await stretches.evaluateAll((all) => all.map((s) => [s.dataset.stretch, s.dataset.from, s.dataset.on])),
  ).toEqual([
    ["idle", "0", undefined],
    ["run", "30", "true"],
    ["land", "90", undefined],
  ]);
  await expect(stretches.nth(1)).toHaveCSS("border-top-color", await token(page, "--ink2"));
  await expect(stretches.nth(1)).toHaveCSS("height", "16px");
  await expect(lane(page, "footstep")).toBeVisible();
  await expect(lane(page, "Events")).toHaveCount(0);
  await expect(page.getByTestId("studio-clip-say")).toHaveText("run · game.toml:11 · player plays it at step 36");
  await shoot(page, "R5-clips");
});

test("a clip is picked in the list, with the arrow keys, on the picture and on its lane", async ({
  workbench: page,
}) => {
  await openGame(page);
  await openAnimation(page);
  // Opened with none named: the first clip of the first picture.
  await expect(card(page)).toHaveAttribute("data-clip", "idle");
  const clips = list(page).getByRole("listbox");
  await clips.getByRole("option", { name: /^land/ }).click();
  await expect(card(page)).toHaveAttribute("data-clip", "land");
  // A clip that plays once: its speed as written, no loop, and the event it sends at its end.
  await expect(card(page).getByLabel("Speed, frames a second")).toHaveValue("12");
  await expect(card(page).getByRole("checkbox", { name: "Loop" })).not.toBeChecked();
  await expect(card(page).getByLabel("The event sent at the end")).toHaveValue('"landed"');
  await expect(card(page).getByRole("group", { name: "Events" })).toContainText("none");
  await expect(lane(page, "landed")).toBeVisible();
  await clips.focus();
  await page.keyboard.press("ArrowUp");
  await expect(card(page)).toHaveAttribute("data-clip", "jump");
  await expect(card(page).getByLabel("The event sent at the end")).toHaveAttribute("placeholder", "no event");
  await page.keyboard.press("Home");
  await expect(card(page)).toHaveAttribute("data-clip", "idle");
  await sheet(page)
    .locator('[data-clip-box="run"] rect')
    .click({ position: { x: 20, y: 20 } });
  await expect(card(page)).toHaveAttribute("data-clip", "run");
  await expect(sheet(page).locator('[data-clip-box="run"]')).toHaveAttribute("data-on", "true");
  await lane(page, "player · clip").locator('[data-stretch="land"]').click();
  await expect(card(page)).toHaveAttribute("data-clip", "land");
  // The way out: the layout's own switch, and the window is as at rest.
  await openAnimation(page);
  await expect(sheet(page)).toHaveCount(0);
  await expect(list(page)).toHaveCount(0);
  await expect(lane(page, "Events")).toBeVisible();
});

test("a row of the clip is written into its line of the project file, one step that Undo takes back", async ({
  workbench: page,
}) => {
  await openGame(page);
  await openAnimation(page, "run");
  const before = await lineOf(page, "run");
  const count = card(page).getByLabel("Count");
  await count.fill("4");
  await count.press("Enter");
  // The line's own value changes; what stands after it (a comment) stays. Frame 5 is no longer one of its frames.
  await expect
    .poll(() => lineOf(page, "run"))
    .toBe(
      'run = { image = "art/hero.png", frame = [12, 17], at = [0, 17], count = 4, events = [{ frame = 2, name = "footstep" }] }   # the run',
    );
  await expect(count).toHaveValue("4");
  await expect(card(page).getByTestId("studio-clip-toml")).toContainText("count = 4");
  await expect(list(page).getByRole("option", { selected: true })).toHaveText("run4 frames · 10/s");
  await expect(card(page).getByRole("group", { name: "Events" })).toContainText("1 a loop");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => lineOf(page, "run")).toBe(before);
  await expect(count).toHaveValue("6");
  await expect(card(page).getByLabel("The event frame 5 sends")).toHaveValue('"footstep"');

  // Each other row writes its own key.
  const fps = card(page).getByLabel("Speed, frames a second");
  await fps.fill("12");
  await fps.press("Enter");
  await expect.poll(() => lineOf(page, "run")).toContain("}], fps = 12 }   # the run");
  await card(page).getByLabel("Starts at X").fill("12");
  await card(page).getByLabel("Starts at X").press("Enter");
  await expect.poll(() => lineOf(page, "run")).toContain("at = [12, 17]");
  await card(page).getByLabel("Frame height").fill("16");
  await card(page).getByLabel("Frame height").press("Tab");
  await expect.poll(() => lineOf(page, "run")).toContain("frame = [12, 16]");
  await card(page).getByLabel("The event frame 2 sends").fill("step");
  await card(page).getByLabel("The event frame 2 sends").press("Enter");
  await expect.poll(() => lineOf(page, "run")).toContain('{ frame = 2, name = "step" }');
  // An event's name emptied takes the event away.
  await card(page).getByLabel("The event frame 5 sends").fill("");
  await card(page).getByLabel("The event frame 5 sends").press("Enter");
  await expect.poll(() => lineOf(page, "run")).toContain('events = [{ frame = 2, name = "step" }], fps');
  // Loop off is written as the engine reads it; then the clip can send an event at its end.
  await card(page).getByRole("checkbox", { name: "Loop" }).click();
  await expect.poll(() => lineOf(page, "run")).toContain("loop = false");
  await card(page).getByLabel("The event sent at the end").fill("ran");
  await card(page).getByLabel("The event sent at the end").press("Enter");
  await expect.poll(() => lineOf(page, "run")).toContain('end = "ran"');
  // Loop on again: no key (a clip loops unless it says not), and no end, which a loop never reaches.
  await card(page).getByRole("checkbox", { name: "Loop" }).click();
  await expect.poll(() => lineOf(page, "run")).not.toContain("loop");
  expect(await lineOf(page, "run")).not.toContain("end =");
  // The Speed row's name is dragged: 6 px a frame a second, written once when let go.
  const writes = await page.evaluate(() => window.__clips.writes.length);
  const name = (await row(page, "Speed").locator("span").first().boundingBox())!;
  await page.mouse.move(name.x + 10, name.y + 10);
  await page.mouse.down();
  await page.mouse.move(name.x + 28, name.y + 10, { steps: 3 });
  await expect(fps).toHaveValue("15");
  expect(await page.evaluate(() => window.__clips.writes.length)).toBe(writes);
  await page.mouse.up();
  await expect.poll(() => lineOf(page, "run")).toContain("fps = 15");
  expect(await page.evaluate(() => window.__clips.writes.length)).toBe(writes + 1);
});

test("what cannot be a clip is said in words, with nothing written", async ({ workbench: page }) => {
  await openGame(page);
  await openAnimation(page, "run");
  const before = await projectFile(page);
  const count = card(page).getByLabel("Count");
  await count.fill("0");
  await count.press("Enter");
  // The editor knows the engine's rule: nothing is asked of the host.
  const problem = card(page).getByTestId("studio-clip-problem");
  await expect(problem).toHaveText("A clip has a whole number of frames, from 1 to 4096.");
  await expect(problem).toHaveCSS("color", await token(page, "--red"));
  await expect(count).toHaveValue("6");
  expect(await page.evaluate(() => window.__clips.writes.length)).toBe(0);
  // What only the engine refuses is said in its own sentence.
  const x = card(page).getByLabel("Starts at X");
  await x.fill("20000");
  await x.press("Enter");
  await expect(problem).toHaveText(
    "game.toml: E0408 line 11: `clips.run.at[0]` is 20000, but a number of image pixels is a whole number from 0 to 16384.",
  );
  await expect(x).toHaveValue("0");
  expect(await projectFile(page)).toBe(before);
  // A value that is written clears it.
  await count.fill("5");
  await count.press("Enter");
  await expect(problem).toHaveCount(0);
});

test("Played by lists the things and the script lines that play the clip, and goes to them", async ({
  workbench: page,
}) => {
  await openGame(page);
  await openAnimation(page, "run");
  await playedTo(page, 36);
  const played = card(page).getByRole("group", { name: "Played by" });
  // Folded as the frame has it: who plays it, in brief.
  await expect(played.getByRole("button", { name: "Played by" })).toHaveAttribute("aria-expanded", "false");
  await played.getByRole("button", { name: "Played by" }).click();
  const plays = card(page).getByTestId("studio-clip-plays");
  await expect(plays.locator("[data-plays]")).toHaveText(["Plays it nowplayer", "Set bydemo.luau:6"]);
  // The clip a scene declares the thing with names where.
  await list(page).getByRole("option", { name: /^idle/ }).click();
  await expect(plays.locator("[data-plays]")).toHaveText(["Starts with itplayerdemo.toml:8"]);
  // A clip nothing plays says so.
  await list(page).getByRole("option", { name: /^jump/ }).click();
  await expect(played).toContainText("nothing plays it");
  await expect(plays).toHaveText("No scene declares a thing with this clip, and no script sets it.");
  await list(page).getByRole("option", { name: /^run/ }).click();
  await plays.getByRole("button", { name: "player" }).click();
  // The thing, picked in the game: the window as at rest.
  await expect.poll(() => studio(page, "arrangement")).toBe("game");
  await expect.poll(() => studio(page, "selection")).toBe("e3.0");
  await expect(sheet(page)).toHaveCount(0);
});

/** What the engine was asked of `graph.uses`, by kind. */
const usesAsked = async (page: Page) =>
  (await ipcCalls(page, "engine_read"))
    .filter((c) => c.method === "graph.uses")
    .map((c) => (JSON.parse(c.params as string) as { kind: string }).kind);

test("Played by is the engine's own answer where it gives one, and the lines naming the part where it does not", async ({
  workbench: page,
}) => {
  // An engine that finds a clip's uses (r188): asked clip by clip, and no line of text is searched.
  await openGame(page, CLIPS_TOML, true);
  await openAnimation(page, "run");
  await playedTo(page, 36);
  const played = card(page).getByRole("group", { name: "Played by" });
  await played.getByRole("button", { name: "Played by" }).click();
  const plays = card(page).getByTestId("studio-clip-plays");
  await expect(plays.locator("[data-plays]")).toHaveText(["Plays it nowplayer", "Set bydemo.luau:6"]);
  await list(page).getByRole("option", { name: /^idle/ }).click();
  await expect(plays.locator("[data-plays]")).toHaveText(["Starts with itplayerdemo.toml:8"]);
  await list(page).getByRole("option", { name: /^jump/ }).click();
  await expect(plays).toHaveText("No scene declares a thing with this clip, and no script sets it.");
  const asked = await usesAsked(page);
  // Each of the four clips, each time the clips are read.
  const clips = asked.filter((kind) => kind === "clip").length;
  expect(clips).toBeGreaterThan(0);
  expect(clips % 4).toBe(0);
  expect(asked.filter((kind) => kind === "part" || kind === "field")).toEqual([]);
});

test("an engine that does not find a clip's uses is asked for the lines that name the part", async ({
  workbench: page,
}) => {
  await openGame(page);
  await openAnimation(page, "run");
  const played = card(page).getByRole("group", { name: "Played by" });
  await played.getByRole("button", { name: "Played by" }).click();
  await expect(card(page).getByTestId("studio-clip-plays").locator("[data-plays]")).toHaveText(["Set bydemo.luau:6"]);
  const asked = await usesAsked(page);
  // Refused at the first clip: the other three are not asked for.
  expect(asked.filter((kind) => kind === "clip").length).toBeLessThan(4);
  expect(asked).toContain("clip");
  expect(asked).toContain("part");
  expect(asked).toContain("field");
});

test("the preview and the lanes follow the run: the frame at the rail, a tick where a frame sent its event", async ({
  workbench: page,
}) => {
  await openGame(page);
  await openAnimation(page, "run");
  await playedTo(page, 80);
  const preview = page.getByTestId("studio-clip-preview");
  await expect(preview).toContainText("run · frame 3 of 6 · step 80");
  // The frame's events, as far as the game was played.
  const ticks = lane(page, "footstep").getByRole("button");
  await expect(ticks).toHaveCount(3);
  await expect(ticks.first()).toHaveAttribute("data-step", "41");
  await ticks.first().click();
  await expect.poll(() => studio(page, "step")).toBe(41);
  await expect(preview).toContainText("run · frame 3 of 6 · step 41");
  await expect(ticks).toHaveCount(1);
  // Further on the thing plays another clip of the picture: the preview and the red frame are that one's.
  await playedTo(page, 97);
  await expect(preview).toHaveText("player, at the railthe frame beforeland · frame 2 of 2 · step 97");
  await expect(page.getByTestId("studio-clip-now")).toHaveAttribute("data-clip", "land");
  await expect(page.getByTestId("studio-clip-say")).toHaveText("run · game.toml:11 · nothing plays it at step 97");
});

test("with no thing playing a clip of the picture, the picked clip plays by itself at its own speed", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.evaluate(() => (window.__clips.nobody = true));
  await openAnimation(page, "land");
  const preview = page.getByTestId("studio-clip-preview");
  await expect(preview).toContainText("land, by itself");
  // It plays once, at 12 frames a second: it comes to its last frame and holds it.
  await expect(preview).toContainText("land · frame 2 of 2 · 12 a second");
  await expect(page.getByTestId("studio-clip-now")).toHaveAttribute("data-frame", "1");
  await expect(lane(page, "Clip")).toContainText("No thing in the game plays a clip of this picture");
});

test("the + adds a clip on the picture, picked, and Undo takes it away", async ({ workbench: page }) => {
  await openGame(page);
  await openAnimation(page, "run");
  await list(page).getByRole("button", { name: "A new clip on this sheet" }).click();
  await expect
    .poll(() => lineOf(page, "clip"))
    .toBe('clip = { image = "art/hero.png", frame = [12, 17], at = [0, 0], count = 1 }');
  await expect(card(page)).toHaveAttribute("data-clip", "clip");
  await expect(list(page).getByRole("option")).toHaveCount(5);
  await expect(list(page).getByRole("option", { selected: true })).toHaveText("clip1 frame · 10/s");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => lineOf(page, "clip")).toBeUndefined();
  await expect(list(page).getByRole("option")).toHaveCount(4);
});

test("a game with no clips says so in each place, in words", async ({ workbench: page }) => {
  await openGame(page, 'title = "Ballast"\nscene = "demo.toml"\nscripts = ["demo.luau"]\n');
  await openAnimation(page);
  await expect(list(page)).toContainText("game.toml has no [clips] table.");
  await expect(sheet(page)).toHaveText("game.toml has no [clips] table: an animation's clips are declared there.");
  await expect(inspector(page)).toContainText(
    "game.toml has no [clips] table: an animation's clips are declared there.",
  );
  await shoot(page, "R5-clips-none");
});

test("in the light theme the picture and its preview keep the dark of the stage", async ({ workbench: page }) => {
  await openGame(page);
  await openAnimation(page, "run");
  await playedTo(page, 36);
  await theme(page, "dark");
  const preview = page.getByTestId("studio-clip-preview");
  const dark = await preview.evaluate((el) => [
    getComputedStyle(el).backgroundColor,
    getComputedStyle(el).borderTopColor,
  ]);
  expect(dark).toEqual(["rgb(13, 15, 19)", "rgb(43, 47, 56)"]);
  const stage = await sheet(page).evaluate((el) => getComputedStyle(el).backgroundColor);
  await theme(page, "light");
  expect(
    await preview.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).borderTopColor]),
  ).toEqual(dark);
  expect(await sheet(page).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(stage);
  // The panes about it are the light theme's.
  await expect(card(page).getByTestId("studio-clip-toml")).toHaveCSS("background-color", await token(page, "--s0"));
});

test("R5: the clip's numbers stand where rest frame 5's do, Count and an event after an empty lead, Loop the kit's filled box", async ({
  workbench: page,
}) => {
  await openGame(page);
  await openAnimation(page, "run");
  const count = row(page, "Count").locator("input");
  // The frame's "6" at x 1220 in a box from 1207: 13 in, an empty lead's 6 after the box's 7.
  const inset = async (input: typeof count) =>
    input.evaluate((el) => el.getBoundingClientRect().left - el.parentElement!.getBoundingClientRect().left);
  expect(Math.round(await inset(count))).toBe(13);
  const event = card(page).locator('[data-row="Frame 2"] input');
  expect(Math.round(await inset(event))).toBe(13);
  // Loop on: the kit's box filled in the first ink, its tick in the panel's surface.
  const box = row(page, "Loop").locator("input + span");
  await expect(box).toHaveCSS("background-color", await token(page, "--ink"));
  await expect(box).toHaveCSS("color", await token(page, "--s1"));
  await shoot(page, "R5-rows");
});
