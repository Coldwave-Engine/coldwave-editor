/**
 * Code as its frames draw it (code.html 1 and 2, and the Editor tab's Code state): the game's
 * files by kind with what each row says, what the file in front touches, the text, and the game
 * beside it with what the script in front keeps.
 */
import type { Locator, Page } from "@playwright/test";
import { box, fileRow, fromMenu, look, openCode, openScript, SCRIPT, shots, tone } from "./codeFixture";
import { stubTrialTexts } from "./trialFixture";
import { expect, test } from "./fixtures";
import { stubGameFileDoor } from "./gameFilesFixture";
import { changeOnTrial } from "./studioFixture";

test.setTimeout(60_000);

test("the text is the frame's: tabs of 32, 12 on 18 in the code face, syntax in weight and the four inks", async ({
  workbench: page,
}) => {
  await openCode(page);
  await openScript(page);
  const area = page.locator("[data-editor-area]");
  const tab = area.getByRole("tab", { name: "demo.luau", exact: true });
  // The tabs: a row of 32 on the second surface; the one in front on the first, heavier.
  const strip = area.locator('div:has(> [role="tablist"])').first();
  expect(Math.round((await box(strip)).height)).toBe(32);
  expect(await look(strip, "backgroundColor")).toBe(
    await strip.evaluate((el) => {
      const probe = document.createElement("i");
      probe.style.backgroundColor = "var(--s2)";
      el.append(probe);
      const is = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return is;
    }),
  );
  expect(await look(tab, "fontWeight")).toBe("600");
  expect(await look(tab, "fontSize")).toBe("12px");
  expect(await look(tab, "color")).toBe(await tone(tab, "--ink"));
  // Its close stands after its name, inside it.
  const close = area.getByRole("button", { name: "Close Tab" });
  await expect(close).toBeVisible();
  const label = tab.locator("span").first();
  expect((await box(close)).x).toBeGreaterThanOrEqual((await box(label)).x + (await box(label)).width + 5);
  // The text: 12 on 18, starting 60 from the column's edge; its numbers 11 in the third ink (frame.css .vx-l .g).
  const line = area.locator(".cm-line", { hasText: "local function move(player, dt)" });
  await expect(line).toBeVisible();
  expect(await look(line, "fontSize")).toBe("12px");
  expect(Math.round((await box(line)).height)).toBe(18);
  const first = area.locator(".cm-line").first();
  expect(Math.round((await box(first)).y - (await box(strip)).y)).toBe(32 + 6);
  const number = area.locator(".cm-lineNumbers .cm-gutterElement", { hasText: /^3$/ });
  expect(await look(number, "fontSize")).toBe("11px");
  expect(await look(number, "color")).toBe(await tone(number, "--ink3"));
  // A number stands on its line.
  const third = area.locator(".cm-line").nth(2);
  expect(Math.abs((await box(number)).y - (await box(third)).y)).toBeLessThanOrEqual(1);
  const edge = (await box(area)).x;
  expect(Math.round((await box(number)).x + (await box(number)).width - edge)).toBe(46);
  const word = line.locator("span", { hasText: /^local$/ });
  expect(Math.round((await box(word)).x - edge)).toBe(60);
  // Syntax: a keyword is the first ink and heavier, a comment the third ink, a name that lives
  // in the game (a string) the one hue.
  expect(await look(word, "color")).toBe(await tone(word, "--ink"));
  expect(await look(word, "fontWeight")).toBe("600");
  const comment = area.locator(".cm-line span", { hasText: "-- Centre and size" });
  expect(await look(comment, "color")).toBe(await tone(comment, "--ink3"));
  const name = area.locator(".cm-line span", { hasText: /^"Transform"$/ }).first();
  expect(await look(name, "color")).toBe(await tone(name, "--nm"));
  // Nothing stands over the text's corner: the problems are the dock's tab.
  await expect(area.getByRole("toolbar", { name: "Inspections" })).toBeHidden();
  await shots(page, "code-rest");
});

test("Code, stopped at a line", async ({ workbench: page }) => {
  await openCode(page);
  await openScript(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  const at = 1 + SCRIPT.split("\n").findIndex((l) => l.includes("vy -= TUNING.gravity"));
  const caller = 1 + SCRIPT.split("\n").findIndex((l) => l.trim() === "move(player, dt)");
  await page.evaluate(({ at, caller }) => window.__studio.holdAt(at, 257, "player", "move", caller), { at, caller });
  await expect(page.getByRole("region", { name: "Stopped" })).toBeVisible();
  // The text goes to the line: the caret stands on it, and the dock says the place once, as the
  // frame does ("18:9 · engine r59 · the rest of step 257 waits").
  await expect(page.getByTestId("studio-caret-place")).toHaveText(`${at}:1`);
  // The tab strip says where, as code frame 2 does, and the small transport keeps the clock alone.
  const stopped = page.getByTestId("studio-tab-stopped");
  await expect(stopped).toHaveText(`Stopped at demo.luau:${at}· inside step 257`);
  expect(await look(stopped.locator("b"), "color")).toBe(await tone(stopped, "--ink"));
  expect(await look(stopped.locator("i"), "backgroundColor")).toBe(await tone(stopped, "--red"));
  const beside = page.locator('[data-toolwindow="studio.game"] [data-transport]');
  await expect(beside.getByLabel("Step counter")).toHaveText(/inside step 257$/);
  await expect(beside.locator("[data-stopped-at]")).toBeHidden();
  await expect(page.getByTestId("studio-stop-line").filter({ visible: true })).toHaveText(
    /^engine r\d+ · the rest of step 257 waits$/,
  );
  // No bar of the functions the caret is in: the frame's text has none.
  await expect(page.locator("[data-editor-area] nav").filter({ visible: true })).toHaveCount(0);
  // The line stands on the frame's ground for a stop, its number in the first ink, the red
  // mark of "here" before the number.
  const line = page.locator("[data-editor-area] .cm-line.cm-studio-stopped");
  await expect(line).toHaveText(/vy -= TUNING\.gravity \* dt/);
  expect(await look(line, "backgroundColor")).toBe(await tone(line, "--s4"));
  const number = page.locator("[data-editor-area] .cm-lineNumbers .cm-studio-stopped-number");
  await expect(number).toHaveText(String(at));
  expect(await look(number, "color")).toBe(await tone(number, "--ink"));
  const mark = await number.evaluate((el) => {
    const before = getComputedStyle(el, "::before");
    return { ground: before.backgroundColor, width: before.width, height: before.height };
  });
  expect(mark).toEqual({ ground: await tone(number, "--red"), width: "10px", height: "9px" });
  // The game beside says it is stopped, and for which thing the script was running; what a
  // picture cost is not said of a game that draws none.
  const head = page.getByTestId("studio-game-head");
  await expect(head).toHaveText("Gamedemo · stopped");
  await expect(page.getByTitle(/^One picture took/)).toHaveCount(0);
  await expect(page.locator('[data-held-for="e3.0"]')).toBeVisible();
  await expect(page.getByTestId("studio-held-for")).toHaveText("The script was running for player");
  await expect(page.getByTestId("studio-script-holds").locator('[data-sec="script"]')).toHaveText(
    "Scriptdemo.luau · running for player",
  );
  await shots(page, "code-stopped");
  // The real engine says the thing by its id; the head still says its name, never the id.
  await page.evaluate(async (at) => {
    window.__studio.holdAt(at, 257, "e3.0");
    const pause = "/src/features/studio/pause.ts";
    await (await import(/* @vite-ignore */ pause)).readPause();
  }, at);
  await expect(page.getByTestId("studio-script-holds").locator('[data-sec="script"]')).toHaveText(
    "Scriptdemo.luau · running for player",
  );
  // The caret moved off the line: the dock says the stop's line in words again.
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("studio-stop-line").filter({ visible: true })).toHaveText(
    new RegExp(`^line ${at} · engine`),
  );
  // Go on: the line, the mark and the word are gone.
  await game.getByRole("button", { name: "Go on", exact: true }).click();
  await expect(line).toHaveCount(0);
  await expect(number).toHaveCount(0);
  await expect(head).toHaveText("Gamedemo");
});

/** A script with what the engine's check warns of: a function writes a local of the file's top level. */
const WARNED = `${SCRIPT}\nlocal facing = 1\nlocal function turn(m)\n    facing = if m > 0 then 1 else -1\nend\n`;

test("the files by kind: each row at the frame's place, saying what is known of its file", async ({
  workbench: page,
}) => {
  await openCode(page, WARNED);
  const files = page.getByRole("listbox", { name: "The game's files" });
  const pad = (of: Locator) => of.evaluate((el) => getComputedStyle(el).paddingLeft);
  // A kind stands 8 from the column's edge, a file a level in; the project file with the kinds.
  expect(await pad(files.locator('[data-kind="scripts"]'))).toBe("8px");
  expect(await pad(files.locator('[data-file="demo.luau"]'))).toBe("22px");
  expect(await pad(files.locator('[data-file="game.toml"]'))).toBe("8px");
  // Every row's mark lines up under its kind's: the opener's room is kept.
  const markX = async (row: Locator) => Math.round((await box(row.locator("svg[data-icon]").last())).x);
  expect((await markX(files.locator('[data-file="game.toml"]'))) + 0).toBe(
    Math.round((await box(files.locator('[data-kind="scenes"] svg[data-icon="scene"]'))).x),
  );
  // The project file's mark is a file's, the libraries' the layers'.
  await expect(files.locator('[data-file="game.toml"] svg[data-icon="file"]')).toBeVisible();
  await expect(files.locator('[data-kind="libraries"] svg[data-icon="layers"]')).toBeVisible();

  // One press opens a script; the file in front is the picked row, whichever row was pressed last.
  const script = files.locator('[data-file="demo.luau"]');
  await script.click();
  await expect(page.getByRole("tab", { name: "demo.luau", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(script).toHaveAttribute("aria-selected", "true");
  await files.locator('[data-file="demo.toml"]').click();
  await expect(page.getByRole("tab", { name: "demo.toml", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(files.locator('[data-file="demo.toml"]')).toHaveAttribute("aria-selected", "true");
  await expect(script).toHaveAttribute("aria-selected", "false");
  await page.getByRole("tab", { name: "demo.luau", exact: true }).click();
  await expect(script).toHaveAttribute("aria-selected", "true");

  // What the engine's check finds in a file is counted on its row, in the caution's colour.
  await expect(script.locator("[data-found]")).toHaveCount(0);
  const at = WARNED.split("\n").findIndex((l) => l.includes("facing = if")) + 1;
  await page.evaluate((at) => {
    window.__studio.problems = [
      {
        file: "demo.luau",
        line: at,
        code: "W0309",
        error: false,
        message: `W0309 demo.luau: line ${at}: a function writes \`facing\`, a \`local\` declared outside the script's functions (line ${at - 2}). A snapshot does not hold it: after \`game.restore\` or \`game.try\` it keeps the value from the future the game came back from, and \`frost test --restore\` fails the game. Move it into \`state\` (\`state.facing\`), which a snapshot holds, or, for a cache built from \`state\`, empty it in the script's \`on_restore()\`.`,
      },
    ];
    window.__ipc.emit({ type: "fsChanged", created: [], modified: ["/dev/acme-api/demo.luau"], removed: [] });
  }, at);
  const found = script.locator("[data-found]");
  await expect(found).toHaveText("1");
  await expect(found).toHaveAccessibleName("1 warning");
  expect(await look(found, "color")).toBe(await tone(found, "--amb"));

  // A file on trial carries the mark of a hand that is not the person's; Changed counts it and lists it.
  const region = page.getByRole("region", { name: "Files" });
  const changed = region.getByRole("tab", { name: /^Changed/ });
  await expect(changed).toHaveText("Changed");
  await changed.click();
  await expect(page.getByRole("listbox", { name: "Changed files" })).toHaveText(
    "Nothing is on trial: every file is as it was last kept.",
  );
  await region.getByRole("tab", { name: "Files" }).click();
  await expect(script.locator("[data-trial]")).toHaveCount(0);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: "a\n", after: "b\nc\n", added: 2, removed: 1 },
  });
  await changeOnTrial(page, ["demo.luau"]);
  const mark = script.locator("[data-trial]");
  await expect(mark).toHaveAccessibleName("on trial");
  expect(await look(mark, "backgroundColor")).toBe(await tone(mark, "--blu"));
  await expect(changed).toHaveText("Changed 1");
  await shots(page, "code-files");
  await changed.click();
  const list = page.getByRole("listbox", { name: "Changed files" });
  await expect(list.getByRole("option")).toHaveCount(1);
  await expect(list.locator('[data-file="demo.luau"] svg[data-icon="script"]')).toBeVisible();
  await expect(list.locator('[data-file="demo.luau"] [data-trial]')).toBeVisible();
  // With how many lines it differs by, as the host counted them.
  await expect(list.locator('[data-file="demo.luau"]')).toContainText("+2 −1");
  await shots(page, "code-changed");
});

/** The script with a function that reads a tuning number, writes a field and plays a sound. */
const TOUCHING = `${SCRIPT}\nlocal function hurry(player)\n    set(player, "Player", "vx", input.get(0, "move_x") * tuning.speed)\n    sound.play("sounds/jump.wav", { volume = 0.5 })\nend\n`;

test("under the files: what the file in front touches, each at its line, read from its text", async ({
  workbench: page,
}) => {
  await openCode(page, TOUCHING);
  // Code opens on the game's script: the pane is there at once.
  await openScript(page);
  const pane = page.getByRole("region", { name: "What demo.luau touches" });
  await expect(pane).toBeVisible();
  // The pane is the frame's 318 under the files, a line over it; its head the name and the lines.
  expect(Math.round((await box(pane)).height)).toBe(318);
  const column = await box(page.getByRole("region", { name: "Files", exact: true }).last());
  // It ends 1 over the window's foot, where the frame draws its 1 px edge.
  expect(Math.round((await box(pane)).y + (await box(pane)).height)).toBe(Math.round(column.y + column.height) - 1);
  await expect(pane).toContainText(`${TOUCHING.split("\n").length - 1} lines`);
  const rows = (group: string) => pane.locator(`[data-touch^="${group}:"]`);
  const line = (has: string) => 1 + TOUCHING.split("\n").findIndex((l) => l.includes(has));
  // Reads: the player's actions with their keys (the engine's key map), the tuning numbers with
  // what they are now (the engine's), the parts' fields at their lines.
  await expect(pane.locator('[data-group="reads"]')).toHaveText("Reads9");
  await expect(rows("action")).toHaveText(["jumpSpace", `move_x:${line('input.get(0, "move_x")')}`]);
  const speed = pane.locator('[data-touch="tuning:speed"]');
  await expect(speed).toHaveText("tuning.speed52");
  // 52 is not the project file's 48: it carries the mark of a value set while the game runs.
  await expect(speed.locator("[data-set]")).toHaveAttribute(
    "title",
    "Set to 52 while the game runs; the project file says 48",
  );
  await expect(rows("reads")).toHaveCount(6);
  await expect(rows("writes")).toHaveText([
    `Transform.x:${line('set(player, "Transform", "x"')}`,
    `Transform.y:${line('set(player, "Transform", "y"')}`,
    `Player.vy:${line('set(player, "Player", "vy"')}`,
    `Player.grounded:${line('set(player, "Player", "grounded"')}`,
    `Player.vx:${line('set(player, "Player", "vx"')}`,
  ]);
  await expect(rows("plays")).toHaveText([`sounds/jump.wav:${line("sound.play")}`]);
  await expect(rows("keeps")).toHaveText([`score:${line("state.score =")}`]);
  await shots(page, "code-touches");

  // A row goes to its line.
  await pane.locator('[data-touch="writes:Player.vy"]').click();
  await expect(page.getByTestId("studio-caret-place")).toHaveText(`${line('set(player, "Player", "vy"')}:1`);
  // A group shuts and opens; what is typed is read at once.
  await pane.locator('[data-group="writes"]').click();
  await expect(rows("writes")).toHaveCount(0);
  await pane.locator('[data-group="writes"]').click();
  await expect(rows("writes")).toHaveCount(5);
  await page.locator("[data-editor-area] .cm-content").click();
  await page.keyboard.press("Meta+End");
  await page.keyboard.type("state.best = 0");
  await expect(rows("keeps")).toHaveText([`score:${line("state.score =")}`, /^best:\d+$/]);

  // A scene in front: its things at their lines.
  await page.getByRole("listbox", { name: "The game's files" }).locator('[data-file="demo.toml"]').click();
  const scene = page.getByRole("region", { name: "What demo.toml touches" });
  await expect(scene).toContainText("2 things");
  await expect(scene).toContainText("6 lines");
  await expect(scene.locator('[data-touch^="things:"]')).toHaveText(["ground:2", "player:5"]);
});

test("beside the text, the game says what the script in front holds: its tuning numbers and its state", async ({
  workbench: page,
}) => {
  await openCode(page, TOUCHING);
  const holds = page.getByTestId("studio-script-holds");
  // Code opens on the game's script.
  await openScript(page);
  // "Script" names the file; under it the tuning numbers the script reads, as the engine has them.
  await expect(holds.locator('[data-sec="script"]')).toHaveText("Scriptdemo.luau");
  const speed = holds.locator('[data-tuning="speed"]');
  await expect(speed).toHaveText("Speed52");
  expect(Math.round((await box(speed)).height)).toBe(26);
  // "state": what the script keeps, in a line; read again as the game steps.
  const state = page.getByTestId("studio-script-state");
  await expect(state).toHaveText("score 0 · steps 0");
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Step", exact: true }).click();
  await expect(state).toHaveText("score 0 · steps 1");
  await page.evaluate(() => ((window as unknown as { __code: { state: object } }).__code.state = { score: 3 }));
  await game.getByRole("button", { name: "Step", exact: true }).click();
  await expect(state).toHaveText("score 3 · steps 2");
  // The picture keeps its place over them, and the pane ends where it did.
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect(picture).toBeVisible();
  expect((await box(picture)).height).toBeGreaterThan(120);
  expect((await box(holds)).y).toBeGreaterThan((await box(game)).y);
  await shots(page, "code-holds");
  // Open, a row a key.
  await holds.locator('[data-sec="state"]').click();
  await expect(page.getByRole("list", { name: "What demo.luau keeps" }).getByRole("listitem")).toHaveText([
    "score3",
    "steps2",
  ]);
  await holds.locator('[data-sec="state"]').click();
  await expect(page.getByRole("list", { name: "What demo.luau keeps" })).toHaveCount(0);
  // A number's row opens the project file where it is written.
  await speed.click();
  await expect(page.getByRole("tab", { name: "game.toml", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("studio-caret-place")).toHaveText("6:1");
  // The project file is not a script: nothing is said of it.
  await expect(holds).toHaveCount(0);
});

const lastCall = (page: Page, command: string) =>
  page.evaluate((command) => window.__ipc.calls.findLast((c) => c.cmd === command)?.args ?? null, command);

/** The script as an agent left it: a line put in after the score, and two in the place of the line that moves x. */
const MOVES = '    x += input.get(0, "move_x") * TUNING.run_speed * dt';
const ON_TRIAL = SCRIPT.replace(
  "state.score = state.score or 0\n",
  "state.score = state.score or 0\nstate.best = state.best or 0\n",
).replace(
  `${MOVES}\n`,
  '    local run = input.get(0, "move_x") * TUNING.run_speed\n    x = math.clamp(x + run * dt, 18, 942)\n',
);

/** The script on trial as the host answers it: the kept text and the one on disk, with the lines that differ. */
const scriptOnTrial = (kept: string, removed: number) => ({
  "demo.luau": { kind: "changed" as const, text: true, before: kept, after: ON_TRIAL, added: 3, removed },
  // A picture: no text and no counts.
  "art/hero.png": { kind: "changed" as const, text: false, before: null, after: null, added: null, removed: null },
});

test("a change on trial is read in the text: the lines put in and taken out, outlined, with how many", async ({
  workbench: page,
}) => {
  await openCode(page, ON_TRIAL);
  await stubTrialTexts(page, scriptOnTrial(SCRIPT, 1));
  // A host from before engine_trial_keep_change and _discard_change, which decides a file whole
  // (one that decides a change by itself is codeFrame.spec.ts's).
  await page.evaluate(async () => {
    const bindings = "/src/bindings.ts";
    const { commands } = await import(/* @vite-ignore */ bindings);
    delete commands.engineTrialKeepChange;
    delete commands.engineTrialDiscardChange;
  });
  await openScript(page);
  const text = page.locator("[data-editor-area] .cm-editor");
  const heads = text.locator(".cm-studio-trial-head");
  // Nothing on trial: the text is as any text.
  await expect(text.locator(".cm-line").first()).toBeVisible();
  await expect(heads).toHaveCount(0);
  const textAt = (await box(text.locator(".cm-content"))).x;
  await changeOnTrial(page, ["art/hero.png", "demo.luau"]);

  // The files: the script's row says by how many lines it differs, the host's count; the picture has no lines.
  const files = page.getByRole("listbox", { name: "The game's files" });
  const row = files.locator('[data-file="demo.luau"]');
  await expect(row.locator("[data-lines]")).toHaveText("+3 −1");
  await expect(row.locator("[data-trial]")).toHaveAccessibleName("on trial");
  expect(await look(row.locator("[data-lines]"), "color")).toBe(await tone(row, "--ink3"));

  // The text: two places. The first, a line put in after the score.
  // The file differs in two places, and the host decides a file: each head's buttons say so.
  await expect(heads).toHaveText([
    "+1on trial: the game is running the new lineNot this fileKeep the file",
    "+2 −1on trial: the game is running the two new linesNot this fileKeep the file",
  ]);
  const added = text.locator(".cm-line.cm-studio-trial-add");
  await expect(added).toHaveText([
    "state.best = state.best or 0after",
    '    local run = input.get(0, "move_x") * TUNING.run_speed',
    "    x = math.clamp(x + run * dt, 18, 942)after",
  ]);
  // The second: the kept line above in the quiet ink, with its number in the kept text and "before".
  const taken = text.locator(".cm-studio-trial-del");
  await expect(taken).toHaveText([`${MOVES}before`]);
  await expect(taken).toHaveAttribute("data-line", "30");
  await expect(text.locator(".cm-lineNumbers .cm-studio-trial-g-del")).toHaveText("30");
  // As the frame draws a change in place: the head 26 under the outline, on the second surface, rows of 18, the
  // kept line on the lowest surface in the fourth ink, the new ones on the second.
  const bar = heads.nth(1).locator("> div");
  expect(Math.round((await box(bar)).height)).toBe(27);
  expect(await look(bar, "backgroundColor")).toBe(await tone(bar, "--s2"));
  expect(await bar.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(await tone(bar, "--blu"));
  expect(await look(bar.locator(".cm-studio-trial-counts"), "fontSize")).toBe("11px");
  expect(Math.round((await box(taken)).height)).toBe(18);
  expect(await look(taken, "color")).toBe(await tone(taken, "--ink4"));
  expect(await look(taken, "backgroundColor")).toBe(await tone(taken, "--s0"));
  expect(Math.round((await box(added.nth(1))).height)).toBe(18);
  expect(await look(added.nth(1), "backgroundColor")).toBe(await tone(taken, "--s2"));
  // The kept line stands right over the two that took its place, the head right over it.
  const [h, t, a] = [await box(bar), await box(taken), await box(added.nth(1))];
  expect(Math.round(t.y - (h.y + h.height))).toBe(0);
  expect(Math.round(a.y - (t.y + t.height))).toBe(0);
  // The outline: 4 from the text's left edge to 8 from its right.
  const area = await box(text.locator(".cm-scroller"));
  expect(Math.round(h.x - area.x)).toBe(4);
  expect(Math.round(h.x + h.width - (area.x + area.width))).toBe(-8);
  // The text keeps its place: the marks take no room beside it.
  expect((await box(text.locator(".cm-content"))).x).toBe(textAt);
  // The sign stands in the 14 before the text, in its middle, as the frame's ("14 +" then the text).
  const sign = await text
    .locator(".cm-foldGutter .cm-studio-trial-g-add")
    .first()
    .evaluate((el) => {
      const mark = getComputedStyle(el, "::after");
      const at = el.getBoundingClientRect();
      return { right: at.right - parseFloat(mark.right), width: parseFloat(mark.width), says: mark.content };
    });
  expect(sign.says).toBe('"+"');
  expect(sign.width).toBe(14);
  const letters = await added.first().evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects()[0]!.x;
  });
  expect(sign.right).toBe(letters);
  // The buttons, as the frame's: the quiet one, then the filled one, 20 high, 8 apart, 3 from the outline.
  const not = heads.nth(1).getByRole("button", { name: "Not this file" });
  const keepIt = heads.nth(1).getByRole("button", { name: "Keep the file" });
  const [n, k] = [await box(not), await box(keepIt)];
  expect([Math.round(n.height), Math.round(k.height)]).toEqual([20, 20]);
  expect(Math.round(k.x - (n.x + n.width))).toBe(8);
  expect(Math.round(h.x + h.width - (k.x + k.width))).toBe(4);
  expect(await look(not, "color")).toBe(await tone(not, "--ink2"));
  // The counts stand 3 inside the outline (4 with its line) when no agent is named.
  expect(Math.round((await box(bar.locator(".cm-studio-trial-counts"))).x - h.x)).toBe(4);
  // The tab strip says which change the caret is at, counted across the files on trial (the
  // picture, listed before the script, is one; the script's two places follow), and steps between them.
  const says = page.getByTestId("studio-tab-trial");
  await expect(says).toHaveText("Change 2 of 3 on trial");
  expect(await look(says, "fontSize")).toBe("12px");
  expect(await look(says.locator("b"), "color")).toBe(await tone(says, "--ink"));
  const after = page.getByRole("button", { name: "The change after" });
  const before = page.getByRole("button", { name: "The change before" });
  expect([(await box(after)).width, (await box(after)).height]).toEqual([24, 24]);
  expect(Math.round((await box(after)).x - ((await box(before)).x + 24))).toBe(2);
  await after.click();
  await expect(says).toHaveText("Change 3 of 3 on trial");
  await expect(page.getByTestId("studio-caret-place")).toHaveText("31:1");
  await before.click();
  await expect(says).toHaveText("Change 2 of 3 on trial");
  await expect(page.getByTestId("studio-caret-place")).toHaveText("14:1");
  await shots(page, "code-trial");

  // The Changed list says the same of each file.
  const region = page.getByRole("region", { name: "Files" });
  await region.getByRole("tab", { name: /^Changed/ }).click();
  const changed = page.getByRole("listbox", { name: "Changed files" });
  await expect(changed.locator('[data-file="demo.luau"] [data-lines]')).toHaveText("+3 −1");
  await expect(changed.locator('[data-file="art/hero.png"] [data-lines]')).toHaveCount(0);
  await expect(changed.locator('[data-file="art/hero.png"] [data-trial]')).toBeVisible();
  await shots(page, "code-trial-changed");
  await region.getByRole("tab", { name: "Files" }).click();

  // What is typed is compared as it is typed: a line more in the second place.
  await added.nth(2).click();
  await page.keyboard.press("End");
  await page.keyboard.type("\n    -- inside the room");
  await expect(heads.nth(1)).toHaveText("+3 −1on trial: the game is running the 3 new linesNot this fileKeep the file");
  // A line only taken out, at the text's end: the kept line under its head, and no line of the text marked.
  await stubTrialTexts(page, scriptOnTrial(`${SCRIPT}-- the last line\n`, 2));
  await changeOnTrial(page, ["art/hero.png", "demo.luau"]);
  await expect(row.locator("[data-lines]")).toHaveText("+3 −2");
  // (The editor draws only the lines in view: the end of the text is brought there.)
  await page.keyboard.press("Meta+End");
  await expect(heads.last()).toHaveText("−1on trial: the game is running without this lineNot this fileKeep the file");
  await expect(taken.last()).toHaveText("-- the last linebefore");
  await expect(text.locator(".cm-lineNumbers .cm-studio-trial-g-del").last()).toHaveText(
    String(SCRIPT.split("\n").length),
  );
  // Keep the file keeps this file by itself: the text is the game's and nothing marks it, and the
  // picture is still on trial.
  await page.keyboard.press("Meta+Home");
  const keep = heads.first().getByRole("button", { name: "Keep the file" });
  expect(Math.round((await box(keep)).height)).toBe(20);
  expect(await look(keep, "backgroundColor")).toBe(await tone(keep, "--ink"));
  await keep.click();
  expect(await lastCall(page, "engine_trial_keep_files")).toEqual({ paths: ["demo.luau"] });
  await expect(heads).toHaveCount(0);
  await expect(taken).toHaveCount(0);
  await expect(added).toHaveCount(0);
  await expect(row.locator("[data-lines]")).toHaveCount(0);
  await expect(row.locator("[data-trial]")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Files" }).getByRole("tab", { name: /^Changed/ })).toHaveText(
    "Changed 1",
  );
});

/** The script taking in a library by its name, and another by a name made as it runs. */
const WITH_LIBRARIES = `local kit = library("lib/kit.luau")\nlocal which = "kit"\nlocal other = library("lib/" .. which .. ".luau")\n${SCRIPT}`;

/** A note of the editor's, said at the window's corner. */
const noteOf = (page: Page) => page.locator('[role="status"], [role="alert"]');
/** A rename's or a remove's word: in the dock's line for its seconds, the rest of it as the line's title (passingNote.tsx). */
const passingOf = (page: Page, title: string) =>
  page.getByTestId("studio-code-dock").locator("span[title]").filter({ hasText: title });

test("a file of the game is renamed: what the engine would write is said first, and the rename is taken back", async ({
  workbench: page,
}) => {
  await openCode(page);
  await stubGameFileDoor(page);
  const files = page.getByRole("listbox", { name: "The game's files" });
  const card = page.getByTestId("studio-file-card");
  const says = page.getByTestId("studio-file-says");

  // The project file is what the game is read by: its menu only says where it is named.
  await files.locator('[data-file="game.toml"]').click({ button: "right" });
  await expect(page.getByRole("menuitem")).toHaveText(["Where it is named"]);
  await page.keyboard.press("Escape");

  // A file's menu: rename, where it is named, remove.
  const kit = await fileRow(page, "lib/kit.luau", "libraries");
  await kit.click({ button: "right" });
  await expect(page.getByRole("menuitem")).toHaveText(["Rename…", "Where it is named", "Remove from the game"]);
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await expect(card).toHaveAccessibleName("Rename lib/kit.luau");
  const name = card.getByRole("textbox", { name: "Name" });
  // The name is there to be typed over, its folder and its ending kept.
  await expect(name).toHaveValue("lib/kit.luau");
  await expect(name).toBeFocused();
  expect(await name.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!))).toBe(
    "kit",
  );
  await expect(says).toHaveText("Type the new name: a path in the game's folder, with the same ending.");
  const rename = card.getByRole("button", { name: /^Rename/ });
  await expect(rename).toBeDisabled();
  // Nothing was asked of the engine yet, and nothing is changed by asking.
  expect(await lastCall(page, "engine_project_rename")).toBeNull();

  // A name the engine refuses is refused in its words, before anything is done.
  await name.fill("demo.luau");
  await expect(says).toHaveText(
    'E0463: a file "demo.luau" is there already, and a rename writes over nothing. Choose another name, or take that file away first (project.remove).',
  );
  await expect(says).toHaveAttribute("role", "alert");
  expect(await look(says, "color")).toBe(await tone(says, "--red"));
  await expect(rename).toBeDisabled();

  // A name that will do: each name the engine would write over, by file and line, as it was and as it would be.
  await name.fill("lib/tools.luau");
  const written = card.getByRole("list", { name: "Names written over" }).getByRole("listitem");
  await expect(written).toHaveText(["game.toml:3lib/kit.luau→lib/tools.luau"]);
  await expect(card).toContainText("Writes the new name in 1 place");
  await expect(says).toHaveText("The game is then loaded again from its files and starts at step 0.");
  await expect(card).toContainText("Can be taken back, byte for byte");
  expect(await lastCall(page, "engine_project_rename")).toEqual({
    from: "lib/kit.luau",
    to: "lib/tools.luau",
    dry: true,
    force: true,
  });
  await expect(files.locator('[data-file="lib/kit.luau"]')).toBeVisible();
  await shots(page, "file-rename");

  // Enter renames: the list has the file by its new name, and a note says what was done and takes it back.
  await page.getByRole("img", { name: "The game", exact: true }).waitFor();
  await name.press("Enter");
  await expect(card).toHaveCount(0);
  expect(await lastCall(page, "engine_project_rename")).toEqual({
    from: "lib/kit.luau",
    to: "lib/tools.luau",
    dry: false,
    force: false,
  });
  await expect(files.locator('[data-file="lib/tools.luau"]')).toBeVisible();
  await expect(files.locator('[data-file="lib/kit.luau"]')).toHaveCount(0);
  expect(
    await page.evaluate(() => (window as unknown as { __codeTexts: Record<string, string> }).__codeTexts["game.toml"]),
  ).toContain('libraries = ["lib/tools.luau"]');
  const note = passingOf(page, "Renamed lib/kit.luau to lib/tools.luau");
  await expect(note).toHaveAttribute(
    "title",
    "1 name written over. The game was loaded again from its files: it is at step 0.",
  );
  // Not a balloon that stays over the conversation.
  await expect(noteOf(page).filter({ hasText: "Renamed lib/kit.luau" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Don't Show Again" })).toHaveCount(0);
  await shots(page, "file-renamed");
  await note.getByRole("button", { name: "Take the rename back" }).click();
  await expect(files.locator('[data-file="lib/kit.luau"]')).toBeVisible();
  await expect(files.locator('[data-file="lib/tools.luau"]')).toHaveCount(0);
  expect(await lastCall(page, "engine_project_undo")).toEqual({ change: 1 });
  const back = passingOf(page, "lib/kit.luau has its name back");
  await expect(back).toHaveAttribute("title", /^Every file is as it was before the rename\./);
  await back.getByRole("button", { name: "Rename it again" }).click();
  await expect(files.locator('[data-file="lib/tools.luau"]')).toBeVisible();
  expect(await lastCall(page, "engine_project_redo")).toEqual({ change: 1 });

  // From the keys: F2 on a row asks for its new name, Esc goes back.
  const scene = await fileRow(page, "common.toml");
  await scene.focus();
  await page.keyboard.press("F2");
  await expect(card).toHaveAccessibleName("Rename common.toml");
  // An ending says what a file is: the engine does not change it.
  await card.getByRole("textbox", { name: "Name" }).fill("common.luau");
  await expect(says).toContainText('E0466: "common.toml" ends in `.toml` and "common.luau" in `.luau`');
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
});

test("where a file of the game is named, each place going to its line, and a file removed only when nothing else names it", async ({
  workbench: page,
}) => {
  await openCode(page, WITH_LIBRARIES);
  await stubGameFileDoor(page);
  const files = page.getByRole("listbox", { name: "The game's files" });
  const card = page.getByTestId("studio-file-card");
  const says = page.getByTestId("studio-file-says");
  const kit = await fileRow(page, "lib/kit.luau", "libraries");

  // Where it is named: the project file's list, the script's call, and a call whose name is made as it runs.
  await fromMenu(page, kit, "Where it is named");
  await expect(card).toHaveAccessibleName("Where lib/kit.luau is named");
  const places = card.getByRole("list", { name: "Places that name it" }).getByRole("listitem");
  await expect(places).toHaveText([
    'game.toml:3libraries = ["lib/kit.luau"]',
    'demo.luau:1local kit = library("lib/kit.luau")',
  ]);
  // The call whose name is made as it runs may load it: it stands apart, and is not counted as naming it.
  const maybe = card.getByRole("list", { name: "Lines that may load it" }).getByRole("listitem");
  await expect(page.getByTestId("studio-file-maybe")).toHaveText("May be loaded by a name made as the script runs");
  await expect(maybe).toHaveText(['demo.luau:3local other = library("lib/" .. which .. ".luau")']);
  await expect(says).toHaveText("Named in 2 places. The files were read as text, not run.");
  await shots(page, "file-named");
  // A place goes to its line, the caret where the name begins.
  await places.nth(1).getByRole("button").click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "demo.luau", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("studio-caret-place")).toHaveText("1:22");

  // Removing it: it is still named, so the engine would refuse; the card says so and does not ask it to.
  await fromMenu(page, kit, "Remove from the game");
  await expect(card).toHaveAccessibleName("Remove lib/kit.luau from the game");
  await expect(places).toHaveCount(2);
  await expect(maybe).toHaveCount(1);
  await expect(says).toHaveText(
    "It is still named in 1 place besides the project file's lists. The engine removes a file only when nothing else names it: change that place first.",
  );
  expect(await look(says, "color")).toBe(await tone(says, "--amb"));
  await expect(card.getByRole("button", { name: "Remove", exact: true })).toBeDisabled();
  await shots(page, "file-remove-held");
  await card.getByRole("button", { name: "Cancel" }).click();
  expect(await lastCall(page, "engine_project_remove")).toBeNull();

  // Renaming it: the place the engine cannot write over is said with why, and the button says it is left.
  await fromMenu(page, kit, "Rename…");
  await card.getByRole("textbox", { name: "Name" }).fill("lib/tools.luau");
  await expect(card.getByRole("list", { name: "Names written over" }).getByRole("listitem")).toHaveText([
    "demo.luau:1lib/kit.luau→lib/tools.luau",
    "game.toml:3lib/kit.luau→lib/tools.luau",
  ]);
  await expect(card.getByRole("list", { name: "Places left as they are" }).getByRole("listitem")).toHaveText([
    'demo.luau:3local other = library("lib/" .. which .. ".luau")a name made as the script runs',
  ]);
  await expect(card).toContainText("Leaves 1 place as it is, for you to change by hand");
  await shots(page, "file-rename-left");
  // Done so, the game no longer loads: the note says it runs on as it was, and why, in the engine's words.
  await card.getByRole("button", { name: "Rename and leave 1 place" }).click();
  await expect(card).toHaveCount(0);
  expect(await lastCall(page, "engine_project_rename")).toMatchObject({ dry: false, force: true });
  await expect(passingOf(page, "Renamed lib/kit.luau to lib/tools.luau")).toHaveAttribute(
    "title",
    "2 names written over. 1 place left as it is. The game does not load from its files as they are now: it runs on as it was.",
  );
  await expect(noteOf(page).filter({ hasText: "The game did not load again" })).toContainText(
    'E0302 demo.luau line 3: there is no library named "lib/kit.luau".',
  );
  await passingOf(page, "Renamed lib/kit.luau").getByRole("button", { name: "Take the rename back" }).click();
  await expect(files.locator('[data-file="lib/kit.luau"]')).toBeVisible();

  // A file nothing names is removed: one step, which undo takes back.
  const sound = await fileRow(page, "sounds/jump.wav", "sounds");
  await fromMenu(page, sound, "Remove from the game");
  await expect(says).toHaveText("Nothing in the game names it. The file is deleted; the running game is not changed.");
  await expect(card).toContainText("puts it back");
  await shots(page, "file-remove");
  await card.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(files.locator('[data-file="sounds/jump.wav"]')).toHaveCount(0);
  // The step was noted before the engine was asked: the file and the project file as they were.
  expect(await lastCall(page, "engine_files_step")).toEqual({ paths: ["sounds/jump.wav", "game.toml"] });
  await expect(passingOf(page, "Removed sounds/jump.wav from the game")).toHaveAttribute("title", /puts it back\.$/);
  const undo = page.getByRole("button", { name: /^Undo/ });
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(files.locator('[data-file="sounds/jump.wav"]')).toBeVisible();
});

test("an engine from before a game's files could be renamed says so on the card, and the assets have the same menu", async ({
  workbench: page,
}) => {
  await openCode(page);
  await stubGameFileDoor(page, { older: true });
  const card = page.getByTestId("studio-file-card");
  const says = page.getByTestId("studio-file-says");
  const OLDER = "This engine is from before it could do this. A newer engine can.";
  const scene = await fileRow(page, "common.toml");
  await fromMenu(page, scene, "Rename…");
  await card.getByRole("textbox", { name: "Name" }).fill("shared.toml");
  await expect(says).toHaveText(OLDER);
  await expect(card.getByRole("button", { name: "Rename", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await fromMenu(page, scene, "Where it is named");
  await expect(says).toHaveText(OLDER);
  await card.getByRole("button", { name: "Done" }).click();
  await fromMenu(page, scene, "Remove from the game");
  await expect(says).toHaveText(OLDER);
  await expect(card.getByRole("button", { name: "Remove", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // Among the assets a file has the same menu, and it opens the same card.
  await stubGameFileDoor(page);
  // The assets are the Game dock's (under the code the dock has the code frames' tabs only).
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  await page.getByRole("button", { name: "Assets", exact: true }).click();
  const tile = page.getByTestId("studio-assets").locator('[data-asset="art/hero.png"]').first();
  await tile.click({ button: "right" });
  await expect(page.getByRole("menuitem")).toHaveText(["Rename…", "Where it is named", "Remove from the game"]);
  await page.getByRole("menuitem", { name: "Where it is named" }).click();
  await expect(card).toHaveAccessibleName("Where art/hero.png is named");
  await expect(says).toHaveText("Nothing in the game names it.");
  await shots(page, "file-named-assets");
});

test("the tabs stand edge to edge: one line after each, none doubled, and none between the numbers and the text", async ({
  workbench: page,
}) => {
  await openCode(page);
  const files = page.getByRole("listbox", { name: "The game's files" });
  for (const name of ["game.toml", "demo.luau", "demo.toml"]) {
    await files.locator(`[data-file="${name}"]`).dblclick();
    await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
  }
  await page.getByRole("tab", { name: "demo.luau", exact: true }).click();
  const area = page.locator("[data-editor-area]");
  const strip = area.locator('div:has(> [role="tablist"])').first();
  const line = await tone(strip, "--ln");
  const tabs = await area.locator('[role="tablist"][aria-label] > div').evaluateAll((all) =>
    all.map((el) => {
      const at = el.getBoundingClientRect();
      const is = getComputedStyle(el);
      return {
        left: at.left,
        right: at.right,
        bottom: at.bottom,
        after: `${is.borderRightWidth} ${is.borderRightStyle} ${is.borderRightColor}`,
        before: is.borderLeftWidth,
        shadow: is.boxShadow,
        front: el.querySelector('[aria-selected="true"]') !== null,
      };
    }),
  );
  // Code opened on demo.luau, so it is the first tab, and in front again.
  expect(tabs.map((t) => t.front)).toEqual([true, false, false]);
  const [stripBox, areaBox] = [await box(strip), await box(area)];
  // The first tab starts at the column's line; each next one starts where the one before ends.
  expect(tabs[0]!.left).toBe(areaBox.x);
  for (const [i, tab] of tabs.entries()) {
    if (i > 0) expect(Math.abs(tab.left - tabs[i - 1]!.right), `tab ${i} after tab ${i - 1}`).toBeLessThan(0.02);
    // One line after each tab, in the line ink; no line of its own before it, no ring around it.
    expect(tab.after).toBe(`1px solid ${line}`);
    expect(tab.before).toBe("0px");
    expect(tab.shadow).toBe("none");
    // The tab in front reaches the text (over the strip's line); the others stop on the line.
    expect(Math.round(stripBox.y + stripBox.height - tab.bottom)).toBe(tab.front ? 0 : 1);
  }
  // The strip's one line under the tabs, and the text straight under it.
  expect(
    await strip.evaluate((el) => `${getComputedStyle(el).borderBottomWidth} ${getComputedStyle(el).borderBottomColor}`),
  ).toBe(`1px ${line}`);
  expect(Math.round((await box(area.locator(".cm-scroller"))).y)).toBe(Math.round(stripBox.y + stripBox.height));
  // The numbers and the text are one surface: no line between them, none around the numbers.
  const gutters = area.locator(".cm-gutters");
  expect(await gutters.evaluate((el) => getComputedStyle(el).borderRightWidth)).toBe("0px");
  expect(await look(gutters, "backgroundColor")).toBe(await look(area.locator(".cm-editor"), "backgroundColor"));
  expect(
    await area.locator(".cm-gutters .cm-gutter").evaluateAll(
      (all) =>
        all.filter((el) => {
          const is = getComputedStyle(el);
          return parseFloat(is.borderLeftWidth) + parseFloat(is.borderRightWidth) > 0 || is.boxShadow !== "none";
        }).length,
    ),
  ).toBe(0);
  await shots(page, "code-tabs");
});
