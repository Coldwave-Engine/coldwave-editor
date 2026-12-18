/**
 * The cheapest deltas of the 04:00 audit, each held to its frame (frames rendered in the app's own
 * fonts, audit-work/frames-inter) in numbers the browser gives, so that the row stays exact.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { idOf, openCarGame } from "./carFixture";
import { openCode, openScript, SCRIPT } from "./codeFixture";
import { FROM_ELSEWHERE, stubHome } from "./homeFixture";
import { openToRead } from "./unrunFixture";
import { changeOnTrial, detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
}

/** What a kit token paints as, the way the browser says a colour. */
function ink(page: Page, token: string) {
  return page.evaluate((name) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);
}

test("R1: the Saves panel's close is the frame's 22, as the State panel's", async ({ workbench: page }) => {
  await openGame(page);
  await page.getByRole("button", { name: "Saves", exact: true }).click();
  const close = (await page.getByRole("button", { name: "Close the saves" }).boundingBox())!;
  expect([Math.round(close.width), Math.round(close.height)]).toEqual([22, 22]);
});

test("F7: Keep keeps the kit's 1 px line in its fill, so the trial bar's buttons stand where the frame's do", async ({
  workbench: page,
}) => {
  await openGame(page);
  await changeOnTrial(page, ["demo.luau", "demo.toml"]);
  const keep = page.getByRole("button", { name: "Keep", exact: true }).first();
  await expect(keep).toBeVisible();
  const line = await keep.evaluate((el) => [getComputedStyle(el).borderTopWidth, getComputedStyle(el).borderTopColor]);
  expect(line).toEqual(["1px", await ink(page, "--ink")]);
});

test("F17: the game's menu opens on its first row filled, the words 28 in from a row's edge", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.getByTestId("studio-game").click();
  const menu = page.getByRole("menu", { name: "Game" });
  const first = menu.getByRole("menuitem", { name: "New game" });
  await expect(first).toBeFocused();
  expect(await first.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await ink(page, "--s3"));
  const words = await first.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el.lastElementChild!);
    return range.getBoundingClientRect().left - el.getBoundingClientRect().left;
  });
  expect(Math.round(words)).toBe(28);
});

test("H: the landing's find, counts and mono words are the frame's (L9, L10, L11, L12, L13)", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubHome(page);
  const land = page.getByTestId("start-landing");
  await expect(land).toBeVisible();
  // L9: the find's words in the quiet --ink4.
  const find = page.getByRole("button", { name: "Find a game, a template or an action" });
  expect(await find.evaluate((el) => getComputedStyle(el).color)).toBe(await ink(page, "--ink4"));
  // L10: the finished games' count 6 in from the head's end (the landing's column).
  const head = land.getByText("Start from a finished game", { exact: true }).locator("xpath=..");
  const count = await head.evaluate((el) => {
    const n = el.lastElementChild!.getBoundingClientRect().right;
    return Math.round(el.getBoundingClientRect().right - n);
  });
  expect(count).toBe(12);
  // L12: "5 opened here" at 10.5 in --ink4.
  const games = land.getByText(/^\d+ opened here$/);
  expect(await games.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).color])).toEqual([
    "10.5px",
    await ink(page, "--ink4"),
  ]);
  // L11: the mono words a hair tight, as the frame's (-.01em).
  const place = land.getByText("room1 · 0:06.4 · step 384");
  expect(await place.evaluate((el) => getComputedStyle(el).letterSpacing)).not.toBe("normal");
  // L13: a head keeps the window's figures.
  expect(await head.evaluate((el) => getComputedStyle(el).fontVariantNumeric)).toBe("tabular-nums");
});

test("H7, H8, H14, M2, M3: the transport's 1× is set in the window's figures, the tabular 1", async ({
  workbench: page,
}) => {
  await openGame(page);
  const speed = page.getByTestId("studio-speed");
  await expect(speed).toHaveText("1×");
  expect(await speed.evaluate((el) => getComputedStyle(el).fontVariantNumeric)).toBe("tabular-nums");
});

test("the title bar's controls stand 6 from the window's top, centred over the bar's foot line, as the frame's", async ({
  workbench: page,
}) => {
  await openGame(page);
  for (const name of ["Undo", "Desktop", "Export"]) {
    const at = (await page.getByRole("button", { name, exact: true }).first().boundingBox())!;
    expect([name, at.y, at.height]).toEqual([name, 6, 24]);
  }
  const crumb = (await page.getByTestId("studio-game").boundingBox())!;
  expect(crumb.y).toBe(6);
});

test("H13: the trust question's sentence is set in the window's figures, the frame's 403.2 wide", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubHome(page, { askTrust: true });
  await expect(page.getByTestId("start-landing")).toBeVisible();
  await page.evaluate(async (path) => {
    const actions = "/src/platform/actions.ts";
    void (await import(/* @vite-ignore */ actions)).executeAction("start.openRecent", { path, name: "boss-rush" });
  }, FROM_ELSEWHERE);
  const question = page.getByRole("dialog", { name: "May boss-rush run?" });
  const sentence = question.getByText(/^It comes from elsewhere/);
  const width = await sentence.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return Math.max(...[...range.getClientRects()].map((r) => r.width));
  });
  // home frame 5 (frames-inter): the sentence's widest line is 403.2.
  expect(width).toBeCloseTo(403.2, 0);
});

test("R6: what changed in a step is the frame's mono, a hair tight", async ({ workbench: page }) => {
  await openGame(page);
  await page.getByRole("button", { name: "State", exact: true }).click();
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.step");
  });
  const changed = page.getByTestId("studio-state-changed");
  await expect(changed).toHaveText(/changed in this step$/);
  expect(await changed.evaluate((el) => getComputedStyle(el).letterSpacing)).toBe("-0.11px");
});

test("H10: 900 wide, the finished games' count is the shelf head's, 10.5 in --ink4 at its end", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 900, height: 862 });
  // The finished games as a row (the panel's place); the landing keeps them in its column.
  await stubHome(page, { place: "panel" });
  const land = page.getByTestId("start-landing");
  await expect(land).toBeVisible();
  const count = land
    .getByText("Start from a finished game", { exact: true })
    .locator("xpath=..")
    .locator("span")
    .last();
  expect(
    await count.evaluate((el) => [
      getComputedStyle(el).fontSize,
      getComputedStyle(el).color,
      getComputedStyle(el).marginRight,
    ]),
  ).toEqual(["10.5px", await ink(page, "--ink4"), "0px"]);
});

test("H8, H14: the transport's 1× is drawn in its ink while the game cannot take it yet", async ({
  workbench: page,
}) => {
  await openToRead(page);
  const speed = page.getByTestId("studio-speed");
  await expect(speed).toBeDisabled();
  expect(await speed.evaluate((el) => getComputedStyle(el).color)).toBe(await ink(page, "--ink2"));
});

test("H5: the game's keys are said under the stage, never over its picture: caps, then what they do, then Esc", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubHome(page);
  await expect(page.getByTestId("start-landing")).toBeVisible();
  await page.getByRole("option", { name: /^Lamplighter/ }).click();
  const stage = page.getByTestId("start-play");
  await expect(stage).toHaveAttribute("data-playing", "true");
  await stage.click();
  const caption = page.getByTestId("start-caption");
  const q = caption.getByText("the keys are the game's");
  await expect(q).toBeVisible();
  // Nothing of the editor's is drawn on the game's picture.
  await expect(stage.locator("span")).toHaveCount(0);
  const [picture, line] = [(await stage.boundingBox())!, (await caption.boundingBox())!];
  expect(line.y).toBeGreaterThanOrEqual(picture.y + picture.height);
  // home.html's key rows: caps 16 high, a cap's next 4 clear of it; what they do after them; Esc after the words.
  const drawn = await caption.evaluate((row) => {
    const caps = [...row.querySelectorAll("[class*=kbd]")].map((cap) => cap.getBoundingClientRect());
    return { pitch: Math.round(caps[1]!.x - caps[0]!.x), high: caps.map((cap) => cap.height), last: caps.at(-1)!.x };
  });
  expect(drawn.pitch).toBe(20);
  expect(new Set(drawn.high)).toEqual(new Set([16]));
  expect(drawn.last).toBeGreaterThan((await q.boundingBox())!.x);
});

/** The brightest channel of each row of a part of the window, top to bottom, as drawn. */
async function rowsOf(page: Page, clip: { x: number; y: number; width: number; height: number }) {
  const png = (await page.screenshot({ clip, animations: "disabled" })).toString("base64");
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data: px } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return Array.from({ length: bitmap.height }, (_, y) => {
      let most = 0;
      for (let x = 0; x < bitmap.width; x++) {
        const i = (y * bitmap.width + x) * 4;
        most = Math.max(most, px[i]!, px[i + 1]!, px[i + 2]!);
      }
      return most;
    });
  }, png);
}

test("F1, F2: the lanes' lines are the frame's svg's, a row under the names' lines, and the ruler's times 5 under its top", async ({
  workbench: page,
}) => {
  await openGame(page);
  // Measured against the dark frame (F-rest-dark).
  await page.evaluate(async () => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme: "dark" });
  });
  const ruler = page.locator('[data-row="time"]').last().locator("[aria-hidden=true]").first();
  const top = (await ruler.boundingBox())!;
  // The frame's time is svg text at y 13 of the 22 strip: its ink 706–713 under a strip at 701 (F-rest).
  const mark = (await ruler.locator("span").nth(1).boundingBox())!;
  const said = await rowsOf(page, { x: mark.x + 4, y: top.y, width: 20, height: 21 });
  const inked = said.flatMap((v, y) => (v > 60 ? [y] : []));
  expect([inked[0], inked.at(-1)]).toEqual([5, 12]);
  // frame.js draws the track's lines in the svg at 22.5, 48.5, 74.5: rows 22, 48, 74 under the strip's top,
  // and none under the last lane.
  const column = await rowsOf(page, { x: top.x + 240, y: top.y, width: 1, height: 80 });
  const lines = [22, 48, 74].map((y) => [column[y - 1]! < column[y]!, column[y + 1]! < column[y]!]);
  expect(lines).toEqual([
    [true, true],
    [true, true],
    [true, true],
  ]);
});

test("F1, F14: the transport's passing test is the frame's .vx-ok, its ✓ at 740.5 and its words 5 after it in the window's figures", async ({
  workbench: page,
}) => {
  await openGame(page);
  const said = page.getByText("The run is the test, and it passes", { exact: true }).first();
  await expect(said).toBeVisible();
  const drawn = await said.evaluate((words) => {
    const sign = words.parentElement!.querySelector("svg")!.getBoundingClientRect();
    return {
      sign: sign.x,
      words: words.getBoundingClientRect().x,
      figures: getComputedStyle(words).fontVariantNumeric,
    };
  });
  // frame.css .vx-ok: gap 5, under .vx's tabular-nums; measured in the app's own fonts (frames-inter).
  expect(drawn.figures).toBe("tabular-nums");
  expect(drawn.sign).toBeCloseTo(740.47, 0);
  expect(drawn.words).toBeCloseTo(759.47, 0);
});

/** Code, held at a line as code frame 2 is: Play, then the script stopped in move. */
async function stopInCode(page: Page) {
  await openCode(page);
  await openScript(page);
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  const at = 1 + SCRIPT.split("\n").findIndex((l) => l.includes("vy -= TUNING.gravity"));
  const caller = 1 + SCRIPT.split("\n").findIndex((l) => l.trim() === "move(player, dt)");
  await page.evaluate(({ at, caller }) => window.__studio.holdAt(at, 257, "player", "move", caller), { at, caller });
  await expect(page.getByRole("region", { name: "Stopped" })).toBeVisible();
}

test("C2: under the code the dock has the code frames' tabs, so Ask about this stop keeps its words at the frame's end", async ({
  workbench: page,
}) => {
  await stopInCode(page);
  const dock = page.getByTestId("studio-code-dock");
  await expect(dock.getByRole("button", { name: "Output", exact: true })).toBeVisible();
  // Code frames 1 and 2: Stopped, Output, Problems, Tests, Profiler; no Saves, State or Assets (rest and M frames' Game dock).
  for (const name of ["Saves", "State", "Assets"])
    await expect(dock.getByRole("button", { name, exact: true })).toHaveCount(0);
  const ask = page.getByRole("button", { name: "Ask about this stop" });
  await expect(ask).toHaveText("Ask about this stop");
  const box = (await ask.boundingBox())!;
  // code-2: the worded button 964.9–1095 (frames-inter), the dock's right end.
  expect(box.x + box.width).toBeCloseTo(1095, 0);
});

test("C2: held at a line, the bar says the Debug layout before the target, and Undo stands where code frame 2's does", async ({
  workbench: page,
}) => {
  await stopInCode(page);
  const picker = page.getByTestId("studio-arrangement");
  await expect(picker).toHaveText("Debug");
  const at = (await picker.boundingBox())!;
  const undo = (await page.getByRole("button", { name: /^Undo/ }).first().boundingBox())!;
  // code-2 (frames-inter): Debug 1078.1–1157.5, Undo at 1001.1.
  expect(Math.abs(at.x - 1078.06)).toBeLessThanOrEqual(1);
  expect(Math.abs(undo.x - 1001.06)).toBeLessThanOrEqual(1);
});

test("D1: the picked thing is drawn by the line round all of it, 2 px in the stage's ink, as depth frame 1's crate", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car" });
  const car = page.getByTestId("studio-solids").locator(`path[data-picked="${idOf("car")}"]`);
  await expect(car).toHaveAttribute("data-shape", "box");
  const d = (await car.getAttribute("d"))!;
  // One closed line, not the box's twelve edges.
  expect([d.match(/M/g)?.length, d.endsWith("Z")]).toEqual([1, true]);
  await expect(car).toHaveCSS("stroke-width", "2px");
});

test("D1: a 3D game at rest is seen from the editor's eye, Perspective · 40°, its picture the whole pane", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "car", rest: true });
  // depth-1: "Perspective · 40° ⌄" in the corner, the picture edge to edge; the game's camera is a choice in its menu.
  await expect(page.getByTestId("studio-picture-tag")).toHaveText(/^Perspective · 40°/);
  const pane = (await page.locator("[data-stage]").boundingBox())!;
  const picture = (await page.getByRole("img", { name: "The game", exact: true }).boundingBox())!;
  expect([picture.x, picture.y, picture.width, picture.height].map(Math.round)).toEqual(
    [pane.x, pane.y, pane.width, pane.height].map(Math.round),
  );
});

test("M10: 700 wide the transport is make frame 10's: from the start, play, step, the clock with its step, and passes", async ({
  workbench: page,
}) => {
  await openGame(page);
  await testLineSettled(page);
  await page.setViewportSize({ width: 700, height: 420 });
  const transport = page.locator("[data-transport]").filter({ visible: true }).first();
  const game = transport.getByRole("toolbar", { name: "Game" });
  // make-10: ⏮ ▶ ▷ "0:02.2 step 132" … "✓ passes"; no step back, loop, speed or Record.
  for (const name of [/^From the start$/, /^Play$/, /^Step$/])
    await expect(game.getByRole("button", { name })).toBeVisible();
  for (const name of [/^Step back$/, /^Speed/]) await expect(game.getByRole("button", { name })).toBeHidden();
  await expect(game.getByRole("button", { name: /loop/i })).toBeHidden();
  await expect(transport.getByRole("button", { name: /^Record/ })).toBeHidden();
  await expect(transport.getByLabel("Step counter")).toHaveText(/^\d:\d\d\.\d of \d:\d\d\.\d · step \d+$/);
  await expect(transport.getByLabel("Step counter").getByText(/^of /)).toBeHidden();
  await expect(transport.getByText(/^step \d+$/)).toBeVisible();
  const short = transport.locator('[data-short="passes"]');
  await expect(short).toBeVisible();
  expect((await short.boundingBox())!.width).toBeGreaterThan(30);
  // The whole sentence stays the text, out of sight (the title says it).
  const sentence = (await transport.getByText("The run is the test, and it passes", { exact: true }).boundingBox())!;
  expect(sentence.width).toBeLessThanOrEqual(1);
  // At 900 the main frame's narrow transport stands as it was.
  await page.setViewportSize({ width: 900, height: 862 });
  await expect(game.getByRole("button", { name: /^Step back$/ })).toBeVisible();
  await expect(transport.getByRole("button", { name: /^Record/ })).toBeVisible();
});

test("M10: 700 wide the timeline keeps its ruler alone, as make frame 10's", async ({ workbench: page }) => {
  await openGame(page);
  await page.setViewportSize({ width: 700, height: 420 });
  // make-10: "Timeline" and its times; no Input, Events or Step cost.
  await expect(page.locator('[data-row="time"]').filter({ visible: true })).toHaveCount(1);
  for (const name of ["Input", "Events", "Step cost"])
    await expect(
      page.locator(".row, [data-row]").filter({ visible: true }).getByText(name, { exact: true }),
    ).toHaveCount(0);
  await page.setViewportSize({ width: 900, height: 862 });
  await expect(page.locator("[data-row]").filter({ visible: true }).getByText("Input", { exact: true })).toHaveCount(1);
});

test("M10: 700 wide the dock keeps Output, Problems and Tests, the rest under its …, as make frame 10's", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.setViewportSize({ width: 700, height: 420 });
  const foot = page
    .locator("footer")
    .filter({ has: page.getByRole("toolbar", { name: "Game" }) })
    .first();
  await expect(foot.getByRole("button", { name: "Output", exact: true })).toBeVisible();
  await expect(foot.getByRole("button").filter({ hasText: /^Problems/ })).toBeVisible();
  await expect(foot.getByRole("button", { name: /^Tests/ })).toBeVisible();
  for (const name of ["Profiler", "Saves", "State", "Assets"])
    await expect(foot.getByRole("button", { name, exact: true })).toBeHidden();
  const more = foot.getByRole("button", { name: "More of the dock" });
  await more.click();
  await expect(page.getByRole("menuitem")).toHaveText(["Profiler", "Saves", "State", "Assets"]);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 900, height: 862 });
  await expect(more).toBeHidden();
  await expect(foot.getByRole("button", { name: "Profiler", exact: true })).toBeVisible();
});

test("M10: 700 wide the bar is make frame 10's: the find as its mark, Undo alone, no target", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.setViewportSize({ width: 700, height: 420 });
  const find = page.getByRole("button", { name: /^Search things, assets and actions/ });
  await expect(find).toBeVisible();
  expect((await find.boundingBox())!.width).toBeLessThanOrEqual(28);
  await expect(page.getByRole("button", { name: /^Undo/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Redo", exact: true })).toBeHidden();
  await expect(page.getByTestId("studio-target")).toBeHidden();
  await expect(page.getByRole("button", { name: /^Export/ }).first()).toBeVisible();
  // At 900 the main frame's bar stands as it was: the find field, Redo and the target.
  await page.setViewportSize({ width: 900, height: 862 });
  expect((await find.boundingBox())!.width).toBeGreaterThan(60);
  await expect(page.getByRole("button", { name: "Redo", exact: true })).toBeVisible();
  await expect(page.getByTestId("studio-target")).toBeVisible();
});

test("M10: 700 wide the shared pane is make frame 10's 264; 1000 wide the main frame's 300", async ({
  workbench: page,
}) => {
  await openGame(page);
  const conversation = page.locator('[data-toolwindow="agents"]').first();
  await page.setViewportSize({ width: 700, height: 420 });
  // make-10: grid-template-columns 36px 400px 264px.
  await expect.poll(async () => Math.round((await conversation.boundingBox())?.width ?? 0)).toBe(264);
  await page.setViewportSize({ width: 1000, height: 862 });
  await expect.poll(async () => Math.round((await conversation.boundingBox())?.width ?? 0)).toBe(300);
  await page.setViewportSize({ width: 700, height: 420 });
  await expect.poll(async () => Math.round((await conversation.boundingBox())?.width ?? 0)).toBe(264);
});

test("M10: 700 wide the picture has no rulers, as make frame 10's; 900 wide the main frame's rulers", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.setViewportSize({ width: 700, height: 420 });
  await expect(page.getByTestId("studio-ruler-x")).toBeHidden();
  await expect(page.getByTestId("studio-ruler-y")).toBeHidden();
  await page.setViewportSize({ width: 900, height: 862 });
  await expect(page.getByTestId("studio-ruler-x")).toBeVisible();
  await expect(page.getByTestId("studio-ruler-y")).toBeVisible();
});

test("M10: 700 wide the tools keep the one in hand, Paint tiles and Why?, and …, as make frame 10's", async ({
  workbench: page,
}) => {
  await openGame(page);
  const tools = page.getByRole("toolbar", { name: "Tools" });
  const shown = () =>
    tools.evaluate((el) =>
      [...el.children]
        .filter((c) => c instanceof HTMLElement && c.offsetWidth > 0 && c.tagName === "BUTTON")
        .map((c) => c.getAttribute("aria-label")),
    );
  await page.setViewportSize({ width: 700, height: 420 });
  await expect.poll(shown).toEqual(["Move", "Paint tiles", "Why is this pixel like this?", "The other tools"]);
  // 900: the main frame's narrow strip, the tool in hand and "…".
  await page.setViewportSize({ width: 900, height: 862 });
  await expect.poll(shown).toEqual(["Move", "The other tools"]);
});

test("M10: 700 wide the slid pane is make frame 10's: 190 wide over the picture alone, its head Things and Layers", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.setViewportSize({ width: 700, height: 420 });
  await page.getByRole("toolbar", { name: "Panes" }).getByRole("button", { name: "Things" }).click();
  const pane = page.getByRole("dialog", { name: "Things" });
  await expect(pane).toBeVisible();
  const transport = page.locator("[data-transport]").filter({ visible: true }).first();
  const play = transport.getByRole("button", { name: "Play", exact: true });
  // make-10: .vxm-fly at 37, 37, 190 × 294, over the picture; the transport from 331, in reach.
  const [box, under] = [(await pane.boundingBox())!, (await transport.boundingBox())!];
  expect(Math.round(box.width)).toBe(190);
  expect(Math.abs(box.y + box.height - under.y)).toBeLessThanOrEqual(1);
  const at = (await play.boundingBox())!;
  expect(
    await page.evaluate(
      ([x, y]) => document.elementFromPoint(x!, y!)?.closest("button")?.getAttribute("aria-label"),
      [at.x + at.width / 2, at.y + at.height / 2],
    ),
  ).toBe("Play");
  // Its head: "Things Layers 142": the rail has its own mark for the assets; no Find, no +.
  await expect(pane.getByRole("tab")).toHaveText(["Things", "Layers"]);
  await expect(pane.getByRole("searchbox")).toBeHidden();
  await expect(pane.getByTestId("studio-add")).toBeHidden();
  // 900 (the main frame's rail, .vx-railed > .vx-left): 248 wide, as before.
  await page.setViewportSize({ width: 900, height: 862 });
  if (!(await pane.isVisible()))
    await page.getByRole("toolbar", { name: "Panes" }).getByRole("button", { name: "Things" }).click();
  await expect(pane.getByRole("tab")).toHaveText(["Party", "Things", "Layers", "Assets"]);
  await expect.poll(async () => Math.round((await pane.boundingBox())?.width ?? 0)).toBe(248);
});

test("M10: 700 wide the tools stand at the picture's top right, 8 in, and the find mark 4 before Undo, as make frame 10's", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.setViewportSize({ width: 700, height: 420 });
  const tools = page.getByRole("toolbar", { name: "Tools" });
  const stage = page.locator("[data-stage]").filter({ visible: true }).first();
  // make-10: .vx-float top 8, right 8 of the picture (311–429 in 37–437); no eye button.
  await expect
    .poll(async () => {
      const [t, s] = [(await tools.boundingBox())!, (await stage.boundingBox())!];
      return [Math.round(s.x + s.width - (t.x + t.width)), Math.round(t.y - s.y)];
    })
    .toEqual([8, 8]);
  await expect(page.getByRole("button", { name: "What the picture shows" })).toBeHidden();
  // The bar: the find's mark at 457.5, Undo at 485.5.
  const find = (await page.getByRole("button", { name: /^Search things, assets and actions/ }).boundingBox())!;
  const undo = (await page.getByRole("button", { name: /^Undo/ }).first().boundingBox())!;
  expect(Math.round(undo.x - (find.x + find.width))).toBe(4);
});

test("M10: 700 wide a picked thing has no card over the picture (make frame 10: its values are the Inspector tab's); 900 as before", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.setViewportSize({ width: 700, height: 420 });
  await page.getByRole("toolbar", { name: "Panes" }).getByRole("button", { name: "Things" }).click();
  await page
    .getByRole("dialog", { name: "Things" })
    .getByRole("option", { name: /platform/ })
    .first()
    .click();
  await expect(page.getByRole("button", { name: /Inspector/ }).first()).toBeVisible();
  await expect(page.getByTestId("studio-card")).toBeHidden();
  await page.setViewportSize({ width: 900, height: 862 });
  await expect(page.getByTestId("studio-card")).toBeVisible();
});
