/**
 * The landing (home.html, frames w1, w2, w3, w8, w9) over a stubbed desktop. With
 * HOME_PICTURES naming a folder of the engine's own pictures, and HOME_SHOTS a folder for
 * pictures of the landing, it shoots each state at the frames' size in both themes.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, picturesReady, test } from "./fixtures";
import { answerEngine, FROM_ELSEWHERE, GAMES, stubHome, theme, type HomeOptions } from "./homeFixture";

const SHOTS = process.env.HOME_SHOTS;

async function landing(page: Page, options?: HomeOptions) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubHome(page, { place: "panel", ...options });
  const land = page.getByTestId("start-landing");
  await expect(land).toBeVisible();
  return land;
}

/** What a kit token paints as, the way the browser says a colour. */
async function inks(page: Page, ...names: string[]): Promise<string[]> {
  return page.evaluate((tokens) => {
    const root = getComputedStyle(document.documentElement);
    return tokens.map((token) => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = root.getPropertyValue(token).trim();
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    });
  }, names);
}

async function shots(page: Page, name: string) {
  for (const mode of ["dark", "light"] as const) {
    await theme(page, mode);
    // As every picture of the gate is taken: only once its pictures have arrived.
    if (SHOTS) await picturesReady(page.locator("body"), "the landing's pictures");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-${name}-${mode}.png`, animations: "disabled" });
  }
  await theme(page, "dark");
}

test("the landing opens on the game you left, your games under it and the finished games beside it", async ({
  workbench: page,
}) => {
  const land = await landing(page);
  await expect(land.getByText("You left it 18 minutes ago")).toBeVisible();
  await expect(land.getByText("room1 · 0:06.4 · step 384")).toBeVisible();
  await expect(land.getByText("replays your session to 0:06.4")).toBeVisible();
  const shelf = page.getByRole("listbox", { name: "Your games" }).getByRole("option");
  await expect(shelf).toHaveCount(5);
  await expect(shelf.first()).toHaveAttribute("aria-selected", "true");
  // What the editor knew of the game in front when it was left, and of each card.
  await expect(land.getByText("2 changes on trial")).toBeVisible();
  // Ballast's test is the run it records: the transport's words.
  await expect(land.getByText("The run is the test, and it passes")).toBeVisible();
  await expect(land.getByText("3 of 3 · 600 steps")).toBeVisible();
  await expect(page.getByRole("option", { name: "lantern-run" }).getByText("Files changed since")).toBeVisible();
  await expect(page.getByRole("option", { name: "brickyard" }).getByText("1 of 4 fails at step 131")).toBeVisible();
  // A folder that holds two games says so on its card.
  await expect(page.getByRole("option", { name: "two-up" }).getByText(/^2 projects · /)).toBeVisible();
  // In front, it names them, the one it opens first (game.toml leads until another is chosen).
  await page.evaluate(async (path) => {
    const actions = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ actions)).executeAction("start.front", { game: path });
  }, `${GAMES}/two-up`);
  await expect(land.getByText("2 project files")).toBeVisible();
  await expect(land.getByText("game.toml, the one it opens · game3d.toml")).toBeVisible();
  await shots(page, "w1-projects");
  await page.evaluate(async (path) => {
    const actions = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ actions)).executeAction("start.front", { game: path });
  }, `${GAMES}/ballast`);
  const finished = page.getByRole("listbox", { name: "Finished games to start from" }).getByRole("option");
  await expect(finished).toHaveText([
    /^Cinder/,
    /^Ballast/,
    /^Breaker/,
    /^Vigil/,
    /^Lamplighter/,
    /^Paddle game/,
    /^Empty game/,
  ]);
  await expect(land.getByText("engine r556")).toBeVisible();
  // The bar over it: its own search, and a way to open a folder.
  await expect(page.getByRole("button", { name: "Find a game, a template or an action" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open a folder…" }).first()).toBeVisible();
  // Open a folder… ends 11 px from the window's edge, on the search's own line (home.html,
  // .vxh-bl: right 10 inside the window's 1 px line, top 5 in a bar that starts at 1).
  const open = (await page.getByRole("button", { name: "Open a folder…" }).first().boundingBox())!;
  expect([open.x + open.width, open.y, open.height]).toEqual([1431, 6, 24]);
  // The composer is the panel at the right, the full height, where a game's conversation stands:
  // its title at the top, its well at the foot, 10 in from the panel's edges.
  const panel = (await land.getByTestId("start-ask").boundingBox())!;
  const composer = land.getByTestId("start-composer");
  const field = (await composer.boundingBox())!;
  const stage = (await page.getByTestId("start-stage").boundingBox())!;
  const list = (await page.getByRole("listbox", { name: "Finished games to start from" }).boundingBox())!;
  expect([Math.round(panel.x), Math.round(panel.width), Math.round(panel.y + panel.height)]).toEqual([1102, 340, 834]);
  expect([Math.round(field.x - panel.x), Math.round(panel.y + panel.height - (field.y + field.height))]).toEqual([
    11, 10,
  ]);
  expect(stage.x + stage.width).toBeLessThan(panel.x);
  expect(list.y).toBeGreaterThan(stage.y + stage.height);
  await expect(land.getByTestId("start-ask").getByRole("heading", { name: "Say the game you want" })).toBeVisible();
  // The composer is a well, the darkest ground with the strong line, and its row is ruled off.
  for (const mode of ["dark", "light"] as const) {
    await theme(page, mode);
    const [s0, ln3, ln2] = await inks(page, "--s0", "--ln3", "--ln2");
    expect(
      await composer.evaluate((el) => {
        const style = getComputedStyle(el);
        const text = getComputedStyle(el.querySelector("textarea")!);
        const row = getComputedStyle(el.lastElementChild!);
        return {
          fill: style.backgroundColor,
          line: `${style.borderTopWidth} ${style.borderTopColor}`,
          letters: `${text.fontSize}/${text.lineHeight}`,
          row: `${row.borderTopWidth} ${row.borderTopColor} ${row.height}`,
        };
      }),
    ).toEqual({ fill: s0, line: `1px ${ln3}`, letters: "12.5px/18px", row: `1px ${ln2} 32px` });
  }
  await theme(page, "dark");
  // Its row (frame.css, .vx-cr): the agent as a quiet chip, and a filled key to send at its end.
  const [ink, ink2, ground] = await inks(page, "--ink", "--ink2", "--s0");
  const send = page.getByRole("button", { name: "Send" });
  const key = (await send.boundingBox())!;
  expect([key.width, key.height]).toEqual([24, 24]);
  expect(Math.round(field.x + field.width - (key.x + key.width))).toBe(5);
  expect(await send.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color])).toEqual([
    ink,
    ground,
  ]);
  const agent = composer.getByText("Claude Code");
  expect(
    await agent.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.fontSize, style.color, style.height, style.paddingLeft];
    }),
  ).toEqual(["11.5px", ink2, "22px", "6px"]);
  await expect(land.getByTestId("start-no-agent")).toHaveCount(0);
  await shots(page, "w1");
  // The arrows change the game in front.
  await land.focus();
  await page.keyboard.press("ArrowRight");
  await expect(land.getByText("level · 0:31.2 · step 1,872")).toBeVisible();
  // Its files changed since it was left: it opens at the start, and says why.
  await expect(land.getByText("it opens at the start")).toBeVisible();
  await expect(land.getByText("The game's files changed since")).toBeVisible();
});

test("a game with no recorded run says so: its test neither passes nor fails", async ({ workbench: page }) => {
  const land = await landing(page, { noRun: true });
  await expect(land.getByText("room1 · 0:06.4 · step 384")).toBeVisible();
  // Nothing was played, so nothing passed: the line is the editor's own for it, with no mark.
  await expect(land.getByText("No run recorded yet").first()).toBeVisible();
  await expect(land.getByText("The run is the test, and it passes")).toHaveCount(0);
  await expect(land.getByText("1 of 1 tests pass")).toHaveCount(0);
  await expect(page.getByRole("option", { name: "ballast" }).getByText("No run recorded yet")).toBeVisible();
});

test("the first paint is whole before the engine answers, and its answers land in place", async ({
  workbench: page,
}) => {
  // Nothing drawn was kept: each picture's place is a well until the engine draws into it.
  const land = await landing(page, { engineLate: true, nothingKept: true });
  // 0 ms: your games with their moments, the templates as last listed, nothing from the engine.
  await expect(land.getByText("room1 · 0:06.4 · step 384")).toBeVisible();
  await expect(land.getByTestId("start-picture")).toHaveCount(0);
  // The wells stand where the pictures land (home.html, w0a): the stage, five cards, seven rows.
  await theme(page, "dark");
  const [well] = await inks(page, "--s0");
  const wells = () =>
    land.evaluate((el) =>
      [...el.querySelectorAll("[data-well]")].map((box) => {
        const at = box.getBoundingClientRect();
        // What shows through it: its own ground, or its frame's.
        let ground: Element = box;
        while (getComputedStyle(ground).backgroundColor === "rgba(0, 0, 0, 0)") ground = ground.parentElement!;
        return [at.x, at.y, at.width, at.height, getComputedStyle(ground).backgroundColor].join(" ");
      }),
    );
  const empty = await wells();
  expect(empty).toHaveLength(13);
  expect(empty.every((at) => at.endsWith(well!))).toBe(true);
  // A game's states are the engine's to say: not yet.
  await expect(land.getByText("2 changes on trial")).toHaveCount(0);
  await expect(page.getByRole("option", { name: "night-yard" }).getByText("5 of 5 tests pass")).toHaveCount(0);
  await expect(page.getByRole("listbox", { name: "Finished games to start from" }).getByRole("option")).toHaveCount(7);
  await expect(land.getByText(/^engine r/)).toHaveCount(0);
  const stage = page.getByTestId("start-stage");
  const before = await stage.boundingBox();
  await shots(page, "w0a");
  await answerEngine(page);
  // 300 ms: the engine's version in the dock, and nothing moved to make room.
  await expect(land.getByText("2 changes on trial")).toBeVisible();
  await expect(land.getByText("engine r556")).toBeVisible();
  await expect(page.getByRole("option", { name: "brickyard" }).getByText("1 of 4 fails at step 131")).toBeVisible();
  expect(await stage.boundingBox()).toEqual(before);
  // Every picture has landed in its well, and no well moved.
  await expect(land.getByTestId("start-picture")).toHaveCount(13);
  expect(await wells()).toEqual(empty);
  await shots(page, "w0b");
});

test("Continue opens the game and asks its view to come back where it was left", async ({ workbench: page }) => {
  await landing(page);
  await page.getByTestId("start-continue").click();
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: `${GAMES}/ballast` }]);
});

test("a card scrubs the session it was left in, and a press opens the game at that moment", async ({
  workbench: page,
}) => {
  await landing(page);
  const card = page.getByRole("option", { name: "brickyard" });
  const pic = card.getByTestId("start-scrub");
  await expect.poll(() => ipcCalls(page, "engine_run_strip").then((c) => c.length)).toBeGreaterThan(2);
  const box = (await pic.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height / 2);
  // The pointer's tick on the card's rail, in ink, where the pointer is.
  await expect(card.getByTestId("start-pointer-tick")).toBeVisible();
  // The game's time at that picture, not its step.
  await expect(card.getByTestId("start-scrub-step")).toHaveText(/^\d+:\d\d\.\d$/);
  await shots(page, "w2");
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: `${GAMES}/brickyard` }]);
});

test("a finished game picked on the right stands in front with a name, and is made in the games folder", async ({
  workbench: page,
}) => {
  const land = await landing(page);
  await page.getByRole("option", { name: /^Lamplighter/ }).click();
  const name = page.getByRole("textbox", { name: "The new game's name" });
  await expect(name).toHaveValue("lamplighter");
  // It plays on the stage before anything is made, with what it is and its keys beside it.
  await expect
    .poll(() => ipcCalls(page, "engine_play_template").then((calls) => calls.at(-1)))
    .toEqual({ frostPath: null, template: "shooter" });
  await expect(page.getByText("plays here; nothing is made yet")).toBeVisible();
  await expect(page.getByText(/A top-down shooter · 3 scenes · 1 script · 18 pictures/)).toBeVisible();
  // Its keys stand 12 px under what it is, and its test 4 px under them (home.html, .vxh-kv).
  const under = async (text: string) => {
    const box = (await land.getByText(text, { exact: true }).first().locator("xpath=..").boundingBox())!;
    return [box.y, box.y + box.height] as const;
  };
  const about = (await land.getByText(/^A yard at dusk, seen from above/).boundingBox())!;
  const [keysTop, keysEnd] = await under("Keys");
  expect(keysTop - (about.y + about.height)).toBe(12);
  // Lines of keys are 16 each with 3 between, and a cap is 16 wide with 4 before the next.
  expect((keysEnd - keysTop - 16) % 19).toBe(0);
  const caps = await land
    .getByText("Keys", { exact: true })
    .locator("xpath=..")
    .evaluate((row) =>
      [...row.querySelectorAll("[class*=kbd]")].slice(0, 2).map((cap) => {
        const at = cap.getBoundingClientRect();
        return [at.x, at.width, at.height];
      }),
    );
  expect(caps[1]![0]! - caps[0]![0]!).toBe(20);
  expect(caps.map((cap) => cap.slice(1))).toEqual([
    [16, 16],
    [16, 16],
  ]);
  expect((await under("Its test"))[0] - keysEnd).toBe(4);
  // Until the picture is pressed the line under it says only how to play it; nothing is drawn over the game.
  const caption = page.getByTestId("start-caption");
  await expect(caption.getByText("Press the picture to play it")).toBeVisible();
  await expect(caption.locator("kbd, [class*=kbd]")).toHaveCount(0);
  await expect(page.getByTestId("start-play").locator("span")).toHaveCount(0);
  await expect(page.getByText("4,098 steps, recorded; it passes").first()).toBeVisible();
  // What Make it does, with the engine's time on the copy playing here.
  await expect(page.getByText("Copied, checked and tested in about a second")).toBeVisible();
  const stage = page.getByTestId("start-play");
  await expect(stage).toHaveAttribute("data-playing", "true");
  // Pressed, the keys are the game's until Esc.
  await stage.click();
  await expect(caption.getByText("the keys are the game's")).toBeVisible();
  await shots(page, "w3");
  await page.keyboard.down("KeyD");
  await expect.poll(() => ipcCalls(page, "engine_set_input")).toContainEqual({ player: 0, action: "move_x", value: 1 });
  await page.keyboard.up("KeyD");
  await page.keyboard.press("Escape");
  await expect(caption.getByText("Press the picture to play it")).toBeVisible();
  await page.getByRole("button", { name: /Make it and play/ }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_create_project"))
    .toEqual([{ frostPath: null, template: "shooter", dir: `${GAMES}/lamplighter` }]);
  // Checked and tested as it is made, before it opens.
  await expect
    .poll(() => ipcCalls(page, "engine_check_made"))
    .toEqual([{ frostPath: null, path: `${GAMES}/lamplighter` }]);
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: `${GAMES}/lamplighter` }]);
});

test("a game opened while the landing still waits for the engine is not asked for a new game's name", async ({
  workbench: page,
}) => {
  // As when the app is loaded again with a game open: the landing stands for a moment, knowing
  // the finished games as last listed, and the game is back before the engine has answered it.
  await landing(page, { engineLate: true });
  await page.getByTestId("start-continue").click();
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: `${GAMES}/ballast` }]);
  await expect(page.getByTestId("start-landing")).toHaveCount(0);
  await answerEngine(page);
  const start = () =>
    page.evaluate(async () => {
      const path = "/src/features/start/model.ts";
      const { engine, naming } = (await import(/* @vite-ignore */ path)).useStart.getState();
      return { answered: engine !== null, naming };
    });
  await expect.poll(async () => (await start()).answered).toBe(true);
  // The engine's answer lands in a landing that has gone: nothing is asked over the game.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
  expect((await start()).naming).toBeNull();
  await expect(page.getByRole("form", { name: "Name the game" })).toHaveCount(0);
});

test("with no games yet, the first finished game with a run stands in front", async ({ workbench: page }) => {
  const land = await landing(page, { noGames: true });
  await expect(land.getByText(/No games found in ~\/Documents\/Coldwave\./)).toBeVisible();
  await expect(land.getByRole("textbox", { name: "The new game's name" })).toBeVisible();
  // Its scenes are counted by what the game calls them: Cinder's one file is level.toml.
  await expect(land.getByText(/^A platformer · 1 level · 1 script · 18 pictures$/)).toBeVisible();
  await page.getByRole("option", { name: /^Ballast/ }).click();
  await expect(land.getByText(/^A physics puzzle · 3 rooms · 1 script · 18 pictures$/)).toBeVisible();
  await expect(page.getByTestId("start-caption").getByText("Press the picture to play it")).toBeVisible();
  // The way to a folder follows its sentence by the row's gap alone (home.html, .vxh-none).
  const gap = await land.getByText(/No games found in ~\/Documents\/Coldwave\./).evaluate((el) => {
    const words = document.createRange();
    words.selectNodeContents(el.firstChild!);
    return el.querySelector("button")!.getBoundingClientRect().left - words.getBoundingClientRect().right;
  });
  expect(Math.round(gap)).toBe(8);
  await shots(page, "w9");
});

test("with no engine, Continue's place says so, and the dock", async ({ workbench: page }) => {
  const land = await landing(page, { noEngine: true });
  await expect(land.getByText("No engine was found")).toBeVisible();
  await expect(land.getByText("Engine not found")).toBeVisible();
  await expect(page.getByTestId("start-continue")).toHaveCount(0);
  // What the host kept of each game is still said: lantern-run's files changed since.
  await expect(page.getByRole("option", { name: "lantern-run" }).getByText("Files changed since")).toBeVisible();
  // What was kept is still there: the games' pictures, and the finished games' from the last run.
  const finished = page.getByRole("listbox", { name: "Finished games to start from" }).getByRole("option");
  await expect(finished).toHaveCount(7);
  await expect(finished.getByTestId("start-picture")).toHaveCount(7);
  // The dock's way to the engine is a link in the dock's own letters (frame.css, .vx-lk).
  const choose = land.getByRole("button", { name: "Choose the engine…" }).last();
  const look = await choose.evaluate((el) => {
    const style = getComputedStyle(el);
    const ink = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim();
    const probe = document.body.appendChild(Object.assign(document.createElement("i"), { style: `color:${ink}` }));
    const want = getComputedStyle(probe).color;
    probe.remove();
    return {
      mono: /mono/i.test(style.fontFamily),
      size: `${style.fontSize}/${style.lineHeight}`,
      ink: style.color === want,
      left: style.marginLeft,
    };
  });
  expect(look).toEqual({ mono: true, size: "11px/16px", ink: true, left: "4px" });
  await shots(page, "w8");
});

test("the first run with no engine: one sentence and the way to the engine, where a finished game would play", async ({
  workbench: page,
}) => {
  const land = await landing(page, { noGames: true, noEngine: true });
  await expect(land.getByText("No engine found", { exact: true })).toBeVisible();
  await expect(
    land.getByText(
      "Coldwave makes and runs games with its engine, and the finished games come with it. Choose where it is, and the first one plays here.",
    ),
  ).toBeVisible();
  // Nothing can be shown playing: the stage is empty, and nothing is offered to name or make.
  await expect(page.getByTestId("start-stage")).toBeVisible();
  await expect(page.getByTestId("start-stage").getByTestId("start-picture")).toHaveCount(0);
  await expect(land.getByRole("textbox", { name: "The new game's name" })).toHaveCount(0);
  await expect(page.getByRole("listbox", { name: "Finished games to start from" }).getByRole("option")).toHaveCount(0);
  await expect(land.getByText("The finished games come with the engine.")).toBeVisible();
  await expect(land.getByText("It is made once the engine is there.")).toBeVisible();
  // The one way on, in the left column where Make it and play would be, and in the dock.
  await expect(land.getByRole("button", { name: "Choose the engine…" })).toHaveCount(2);
  await expect(land.getByText(/No games found in ~\/Documents\/Coldwave\./)).toBeVisible();
  await expect(land.getByText("Engine not found")).toBeVisible();
  await shots(page, "w10");
  // A game said now is not made: there is nothing to make it with.
  const say = land.getByRole("textbox", { name: "Say the game you want" });
  await say.fill("a maze with a lantern");
  await expect(land.getByRole("button", { name: "Send" })).toBeDisabled();
  await say.press("Enter");
  expect(await ipcCalls(page, "engine_create_project")).toEqual([]);
});

test("900 wide: the panel keeps the right; the page is one column: the stage, its words, the finished games, your games", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 900, height: 862 });
  const land = await landing(page);
  await page.setViewportSize({ width: 900, height: 862 });
  await expect(land).toHaveAttribute("data-narrow", "true");
  const box = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!;
  const panel = await box(land.getByTestId("start-ask"));
  const stage = await box(page.getByTestId("start-stage"));
  const finished = await box(page.getByRole("listbox", { name: "Finished games to start from" }));
  const shelf = await box(page.getByRole("listbox", { name: "Your games" }));
  expect([Math.round(panel.x), Math.round(panel.width)]).toEqual([580, 320]);
  // Top to bottom, each clear of the one over it.
  expect(stage.x + stage.width).toBeLessThan(panel.x);
  expect(stage.y + stage.height).toBeLessThan(finished.y);
  expect(finished.y + finished.height).toBeLessThan(shelf.y);
  // The game's name and states under the stage, Continue with Enter.
  const name = await box(land.getByText("ballast", { exact: true }).first());
  expect(name.y).toBeGreaterThan(stage.y + stage.height);
  await expect(page.getByTestId("start-continue")).toBeVisible();
  await expect(land.getByText("replays your session to 0:06.4")).toBeVisible();
  // The seven, in one row, by name.
  const tiles = page.getByRole("listbox", { name: "Finished games to start from" }).getByRole("option");
  await expect(tiles).toHaveCount(7);
  const tops = await tiles.evaluateAll(
    (all) => new Set(all.map((t) => Math.round(t.getBoundingClientRect().top))).size,
  );
  expect(tops).toBe(1);
  await expect(tiles.first().locator("b")).toHaveText("Cinder");
  await expect(tiles.first().getByText(/^A platformer/)).toBeHidden();
  // Nothing is wider than the window.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(900);
  // Open a folder… keeps its 11 px from the window's edge.
  const open = await box(page.getByRole("button", { name: "Open a folder…" }).first());
  expect([open.x + open.width, open.y]).toEqual([889, 6]);
  await shots(page, "w7");
  // Wide again, the panel is a game's conversation's width again.
  await page.setViewportSize({ width: 1442, height: 862 });
  await expect(land).not.toHaveAttribute("data-narrow", "true");
  expect(Math.round((await box(land.getByTestId("start-ask"))).width)).toBe(340);
});

test("a game from elsewhere is asked once whether it may run; Enter only reads it, ⌘⏎ runs it, Esc opens nothing", async ({
  workbench: page,
}) => {
  await landing(page, { askTrust: true });
  const open = () =>
    page.evaluate(async (path) => {
      const actions = "/src/platform/actions.ts";
      void (await import(/* @vite-ignore */ actions)).executeAction("start.openRecent", { path, name: "boss-rush" });
    }, FROM_ELSEWHERE);
  await open();
  const question = page.getByRole("dialog", { name: "May boss-rush run?" });
  await expect(question).toBeVisible();
  await expect(question).toContainText("main.luau, arena.luau and 4 more");
  await expect(question).toContainText("3, from game.toml");
  // Everything behind it is inert, the bar included.
  expect(await page.getByTestId("start-landing").evaluate((el) => el.closest("[inert]") !== null)).toBe(true);
  await shots(page, "w11");
  // Escape opens nothing, and nothing is kept.
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  expect(await ipcCalls(page, "project_trust_set")).toEqual([]);
  expect(await ipcCalls(page, "open_project")).toEqual([]);
  // Enter: only its files are read; the answer is kept, and it is not asked again.
  await open();
  await expect(question).toBeVisible();
  await page.keyboard.press("Enter");
  await expect
    .poll(() => ipcCalls(page, "project_trust_set"))
    .toEqual([{ path: FROM_ELSEWHERE, trusted: false, folder: false }]);
  await expect.poll(() => ipcCalls(page, "open_project")).toEqual([{ path: FROM_ELSEWHERE }]);
});

test("a game opened only to read stands in front with nothing run: no picture, no rail, and says why", async ({
  workbench: page,
}) => {
  const land = await landing(page, { unrun: true });
  await expect(land.getByText("Its scripts have not run")).toBeVisible();
  await expect(land.getByText(/^opened to read, /)).toBeVisible();
  await expect(land.getByText("From ~/Downloads/boss-rush")).toBeVisible();
  await expect(land.getByText("3 scenes · 6 scripts · 0 pictures")).toBeVisible();
  await expect(land.getByText("opens it to read; nothing runs")).toBeVisible();
  await expect(page.getByRole("option", { name: "boss-rush" }).getByText("Not run yet")).toBeVisible();
  await shots(page, "w13");
});
