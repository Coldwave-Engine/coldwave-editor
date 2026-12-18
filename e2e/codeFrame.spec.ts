/**
 * Code measured against the Editor frame's Code state and code frame 3, at 1442 by 862: the game's
 * column (head, picture, transport, rail), the files and the tab strip, and a change on trial in
 * a file that differs in one place. The numbers are the frame's own, read from its page.
 */
import type { Page } from "@playwright/test";
import { box, look, openCode, openScript, SCRIPT, shots, tone } from "./codeFixture";
import { expect, test } from "./fixtures";
import { stubHands } from "./handsFixture";
import { changeOnTrial, saveStudioFile } from "./studioFixture";
import { stubTrialTexts } from "./trialFixture";

test.setTimeout(60_000);

const lastCall = (page: Page, command: string) =>
  page.evaluate((command) => window.__ipc.calls.findLast((c) => c.cmd === command)?.args ?? null, command);

test("a file that differs in one place has the frame's two buttons for the change, and names the agent the engine names", async ({
  workbench: page,
}) => {
  const lines = SCRIPT.split("\n");
  const at = lines.findIndex((l) => l.startsWith("state.score"));
  const now = [...lines.slice(0, at + 1), "state.best = state.best or 0", ...lines.slice(at + 1)].join("\n");
  await openCode(page, now);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: SCRIPT, after: now, added: 1, removed: 0 },
  });
  // The engine lists whose hand loaded the script again: an agent's, after the person's own.
  await stubHands(
    page,
    [
      { hand: 1, who: "you", kind: "person", tag: null },
      { hand: 2, who: "Claude", kind: "agent", tag: null },
    ],
    [
      { hand: 1, what: "script.reload", name: "demo.luau", line: null, step: 0, n: 1 },
      { hand: 2, what: "script.reload", name: "demo.luau", line: null, step: 0, n: 2 },
    ],
  );
  await page.evaluate(async () => {
    const path = "/src/features/studio/party.ts";
    await (await import(/* @vite-ignore */ path)).readHands();
  });
  await openScript(page);
  await changeOnTrial(page, ["demo.luau"]);
  const text = page.locator("[data-editor-area] .cm-editor");
  const head = text.locator(".cm-studio-trial-head");
  await expect(head).toHaveText("Claude+1on trial: the game is running the new lineNot this oneKeep");
  // The agent's name on its colour, 18 high, 3 inside the outline; the counts 8 after it.
  const who = head.locator(".cm-studio-trial-who");
  const bar = head.locator("> div");
  expect(await look(who, "backgroundColor")).toBe(await tone(who, "--blu"));
  expect(await look(who, "color")).toBe(await tone(who, "--onblu"));
  expect(await look(who, "fontSize")).toBe("11px");
  const [b, w, c] = [await box(bar), await box(who), await box(head.locator(".cm-studio-trial-counts"))];
  expect(Math.round(w.height)).toBe(18);
  expect(Math.round(w.x - b.x)).toBe(4);
  expect(Math.round(c.x - (w.x + w.width))).toBe(8);
  await expect(page.getByTestId("studio-tab-trial")).toHaveText("Change 1 of 1 on trial");
  // The file's row names the agent before its lines, 11 in the agent's colour, and no other mark.
  const row = page.getByRole("listbox", { name: "The game's files" }).locator('[data-file="demo.luau"]');
  await expect(row.locator("[data-who]")).toHaveText("Claude");
  expect(await look(row.locator("[data-who]"), "color")).toBe(await tone(row, "--blu"));
  expect(await look(row.locator("[data-who]"), "fontSize")).toBe("11px");
  await expect(row.locator("[data-lines]")).toHaveText("+1");
  // Its lines 6 after the name, as the frame's row (.vx-row: gap 6).
  const [named, counted] = [await box(row.locator("[data-who]")), await box(row.locator("[data-lines]"))];
  expect(Math.round(counted.x - (named.x + named.width))).toBe(6);
  await expect(row.locator("[data-trial]")).toHaveCount(0);
  await shots(page, "code-trial-one");
  // Not this one puts the file back as it was kept, which is all the host is asked.
  await head.getByRole("button", { name: "Not this one" }).click();
  expect(await lastCall(page, "engine_trial_discard_files")).toEqual({ paths: ["demo.luau"] });
  await expect(head).toHaveCount(0);
  await expect(page.getByTestId("studio-tab-trial")).toHaveCount(0);
});

test("the game beside the text is the frame's column: a head of 33, the picture in 200, the whole clock, a rail of 44", async ({
  workbench: page,
}) => {
  await openCode(page);
  await openScript(page);
  const column = page.locator('[data-toolwindow="studio.game"]');
  const edge = await box(column);
  expect([edge.x, edge.y, edge.width]).toEqual([1102, 37, 340]);
  // The rail beside the text has its own ruler's ticks only: none of the Game layout's grid lines or ticks.
  await expect(column.locator("[data-code-rail]")).toHaveCount(1);
  await expect(column.locator("[data-grid], [data-grid-ticks]")).toHaveCount(0);
  // The head: under its own line, "Game" 12 in, the scene 12 after it, the numbers 11, and one mark.
  const head = column.locator("> header");
  expect(Math.round((await box(head)).height)).toBe(33);
  expect(await head.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("1px");
  const name = page.getByTestId("studio-game-head").locator("span").first();
  expect([(await box(name)).x, (await box(name)).y]).toEqual([1114, 46]);
  expect(Math.round((await box(page.getByTestId("studio-game-head").locator("span").nth(1))).x)).toBe(1160);
  const numbers = head.getByText(/ms/);
  expect(await look(numbers, "fontSize")).toBe("11px");
  await expect(head.getByRole("button")).toHaveCount(1);
  const swap = await box(head.getByRole("button", { name: "The game in the centre, the text beside it" }));
  expect([swap.width, swap.height, edge.x + edge.width - (swap.x + swap.width)]).toEqual([24, 24, 6]);
  // The picture: the column's width less 10 each side, at its own shape, in a room of 200.
  const stage = column.locator("[data-stage]");
  expect(await box(stage)).toEqual({ x: 1102, y: 70, width: 340, height: 200 });
  expect(await box(page.getByRole("img", { name: "The game", exact: true }))).toEqual({
    x: 1112,
    y: 80,
    width: 320,
    height: 180,
  });
  await expect(column.getByRole("toolbar", { name: "What the picture shows" })).toBeHidden();
  // The transport: 32 with its lines, the keys from 8, the whole clock; no Loop, speed or Record.
  const transport = column.locator("[data-transport]");
  const t = await box(transport);
  expect([t.y, t.height]).toEqual([271, 31]);
  const game = column.getByRole("toolbar", { name: "Game" });
  expect(Math.round((await box(game.getByRole("button", { name: "From the start" }))).x)).toBe(1110);
  const clock = column.getByLabel("Step counter");
  await expect(clock).toHaveText(/^0:00\.0\s*of 0:10\.0 · step 0$/);
  expect(Math.round((await box(clock)).x)).toBe(1236);
  expect(Math.round((await box(clock.locator("[data-clock-of]"))).x)).toBe(1286);
  await expect(game.getByRole("button", { name: "Loop", exact: true })).toBeHidden();
  await expect(page.getByTestId("studio-speed")).toBeHidden();
  await expect(transport.getByRole("button", { name: "Record this run" })).toBeHidden();
  // The rail: 44 with its line, no name before it, 10 clear each side, a time every other second.
  const rail = column.locator("[data-timeline]");
  expect([(await box(rail)).y, (await box(rail)).height]).toEqual([302, 44]);
  await expect(rail.getByText("Timeline")).toBeHidden();
  const said = rail.locator("[data-ruler] span[data-said]");
  await expect(said).toHaveText(["0:00", "0:02", "0:04", "0:06", "0:08"]);
  expect(await look(said.first(), "fontSize")).toBe("10.5px");
  expect(await look(said.first(), "color")).toBe(await tone(said.first(), "--ink3"));
  expect([Math.round((await box(said.first())).x), Math.round((await box(said.nth(1))).x)]).toEqual([1112, 1176]);
  // What the script holds starts right under the rail.
  expect(Math.round((await box(page.getByTestId("studio-script-holds"))).y)).toBe(346);
  await shots(page, "code-column");
});

test("the files and the tabs are set as the frame's: rows of 12, openers of 12, quiet marks of 14 in the strip", async ({
  workbench: page,
}) => {
  await openCode(page);
  await openScript(page);
  const region = page.getByRole("region", { name: "Files" });
  // The head: the view in front in the name's weight, the other 12 after it.
  const tabs = region.getByRole("tab");
  expect(await look(tabs.first(), "fontWeight")).toBe("600");
  const [f, c] = [await box(tabs.first()), await box(tabs.nth(1))];
  expect(Math.round((c.x - (f.x + f.width)) * 10) / 10).toBe(12);
  // The rows: 12 on 16; an opener of 12 at 8, the mark 18 after the row's start, the name 20 after the mark.
  const files = page.getByRole("listbox", { name: "The game's files" });
  const kind = files.locator('[data-kind="scripts"]');
  const row = files.locator('[data-file="demo.luau"]');
  expect(await look(kind.getByText("Scripts"), "fontSize")).toBe("12px");
  expect(await look(row.getByText("demo.luau"), "lineHeight")).toBe("16px");
  const opener = await box(kind.locator("svg").first());
  // From x 1: code frame 1 draws the window's 1 px edge at x 0 (codeRows.spec.ts).
  expect([opener.x, opener.width, opener.height]).toEqual([9, 12, 12]);
  expect((await box(kind.locator("svg").nth(1))).x).toBe(27);
  expect(Math.round((await box(kind.getByText("Scripts"))).x)).toBe(47);
  expect((await box(row.locator("svg").first())).x).toBe(41);
  expect(Math.round((await box(row.getByText("demo.luau"))).x)).toBe(61);
  expect(await look(files.locator('[data-file="demo.toml"]').getByText("2 things"), "fontSize")).toBe("10.5px");
  // What the file touches is set the same.
  const touches = page.getByRole("listbox", { name: "What demo.luau touches" });
  const reads = touches.locator('[data-group="reads"]');
  expect(await look(reads.getByText("Reads"), "fontSize")).toBe("12px");
  expect((await box(reads.locator("svg").first())).width).toBe(12);
  expect((await box(reads.locator("svg").nth(1))).x).toBe(27);
  // The tab: the kit's script glyph, 14 in the third ink, in the badge's place; its close in a box of 18.
  const area = page.locator("[data-editor-area]");
  const tab = area.getByRole("tab", { name: "demo.luau", exact: true });
  await expect(tab.locator("> svg")).toBeHidden();
  const mark = await tab.evaluate((el) => {
    const m = getComputedStyle(el, "::before");
    return { width: m.width, height: m.height, ink: m.backgroundColor, mask: m.maskImage.includes("M5.4 4.2") };
  });
  expect(mark).toEqual({ width: "14px", height: "14px", ink: await tone(tab, "--ink3"), mask: true });
  expect(Math.round((await box(tab.locator("span").first())).x)).toBe(281);
  const close = await box(area.locator("[data-tab-close]"));
  const label = await box(tab.locator("span").first());
  expect([Math.round((close.x - (label.x + label.width)) * 10) / 10, close.width]).toEqual([6, 18]);
  // The strip's end: two marks of 14 in boxes of 24, 2 apart, 6 from the edge; More's dots in a row.
  const split = area.getByRole("button", { name: "Split Right" });
  const more = area.getByRole("button", { name: "Tab Actions" });
  expect(await box(split)).toEqual({ x: 1045, y: 40.5, width: 24, height: 24 });
  expect(await box(more)).toEqual({ x: 1071, y: 40.5, width: 24, height: 24 });
  const dots = await more.evaluate((el) => getComputedStyle(el, "::before").maskImage);
  expect(dots).toContain("M3.8 8h.1M8 8h.1M12.2 8h.1");
  await shots(page, "code-left-tabs");
});

test("the small rail's line carries what the steps took and an agent's changes; the column's foot says what the run did", async ({
  workbench: page,
}) => {
  const lines = SCRIPT.split("\n");
  const now = [...lines, "state.best = state.best or 0"].join("\n");
  await openCode(page, now);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: SCRIPT, after: now, added: 1, removed: 0 },
  });
  await stubHands(
    page,
    [
      { hand: 1, who: "you", kind: "person", tag: null },
      { hand: 2, who: "Claude", kind: "agent", tag: null },
    ],
    [{ hand: 2, what: "script.reload", name: "demo.luau", line: null, step: 120, n: 1 }],
  );
  // One step of the run took 6 ms, over the 4 a spike is; the rest a fraction of one.
  await page.evaluate(async () => {
    window.__studio.costs![90] = 6;
    const party = "/src/features/studio/party.ts";
    await (await import(/* @vite-ignore */ party)).readHands();
  });
  await openScript(page);
  await changeOnTrial(page, ["demo.luau"]);
  // The game is stepped on to step 132, where the frame's stands.
  await page.evaluate(async () => {
    window.__studio.step = 131;
    const actions = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ actions)).executeAction("studio.game.step");
  });
  const column = page.locator('[data-toolwindow="studio.game"]');
  const rail = column.locator("[data-timeline]");
  const line = (await box(rail)).y + 33.5;
  // A bar every 2 px up to where the game stands (step 132 of 600 on a track of 320: 70 px), each
  // 1 px and 2.2 a millisecond tall and standing on the line; the slow step's in the caution's colour.
  const bars = rail.locator("[data-code-rail] svg");
  const calm = bars.locator('path[data-cost="calm"]');
  await expect
    .poll(async () => ((await calm.getAttribute("d")) ?? "").split("M").length - 1)
    .toBeGreaterThanOrEqual(25);
  const drawn = ((await calm.getAttribute("d")) ?? "").split("M").slice(1);
  expect(drawn.length).toBeLessThanOrEqual(36);
  for (const bar of drawn) {
    const tall = Number(bar.split("v-")[1]);
    expect(tall).toBeGreaterThanOrEqual(1.6);
    expect(tall).toBeLessThanOrEqual(1.6 + 0.6);
  }
  const at = await box(bars);
  expect([Math.round(at.x), at.y + at.height]).toEqual([1112, line - 0.5]);
  const spike = bars.locator('path[data-cost="spike"]');
  await expect(spike).toHaveAttribute("d", /^M\d+\.5 14v-14\.0$/);
  expect(await spike.evaluate((el) => getComputedStyle(el).stroke)).toBe(await tone(rail, "--amb"));
  expect(await calm.evaluate((el) => getComputedStyle(el).stroke)).toBe(await tone(rail, "--ink4"));
  // The agent's change: a diamond in its colour on the line, at its step; no lane under the rail.
  const mark = rail.locator('[data-code-rail] button[data-hand="2"]');
  await expect(mark).toHaveAttribute("title", "0:02.0 · Claude · demo.luau");
  const m = await box(mark);
  expect([Math.round(m.x + m.width / 2), m.y + m.height / 2]).toEqual([1112 + 64, line]);
  expect(await mark.evaluate((el) => getComputedStyle(el, "::after").backgroundColor)).toBe(await tone(rail, "--blu"));
  await expect(column.locator('[data-row="hand"]')).toHaveCount(2);
  for (const lane of await column.locator('[data-row="hand"]').all()) await expect(lane).toBeHidden();
  expect((await box(rail)).height).toBe(44);
  // The Script head opens downward as the frame's does.
  await expect(page.getByTestId("studio-script-holds").locator('[data-sec="script"] svg')).toBeVisible();
  // The foot: 27 at the column's end, what the game's test said of the run with the change in it.
  const foot = page.getByTestId("studio-code-foot");
  await expect(foot).toHaveText("The run passes with the change on trial");
  const f = await box(foot);
  const whole = await box(column);
  expect([f.height, Math.round(f.y + f.height)]).toEqual([27, Math.round(whole.y + whole.height)]);
  expect(Math.round((await box(foot.locator("svg"))).x)).toBe(1114);
  expect(await look(foot.locator("svg"), "color")).toBe(await tone(foot, "--grn"));
  expect(await look(foot, "color")).toBe(await tone(foot, "--ink2"));
  await shots(page, "code-rail");
});

test("a line changed in one number says the number before and after, and an agent's edit on disk is named from its conversation, with what it called it", async ({
  workbench: page,
}) => {
  const was = "    run_speed = 240, -- sideways, in units a second";
  expect(SCRIPT).toContain(was);
  const now = SCRIPT.replace(was, was.replace("240", "300"));
  await openCode(page, now);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: SCRIPT, after: now, added: 1, removed: 1 },
  });
  // As the engine lists it after an agent changed the file on disk: the editor's own hand loaded it again.
  await stubHands(
    page,
    [
      { hand: 1, who: "you", kind: "person", tag: null },
      { hand: 2, who: "Claude", kind: "agent", tag: "t1" },
    ],
    [{ hand: 1, what: "script.reload", name: "demo.luau", line: null, step: 0, n: 1 }],
  );
  await openScript(page);
  await page.evaluate(async () => {
    const party = "/src/features/studio/party.ts";
    await (await import(/* @vite-ignore */ party)).readHands();
    const [agents, store] = ["/src/features/agents/store.ts", "/src/features/studio/store.ts"];
    const project = (await import(/* @vite-ignore */ store)).useStudio.getState().project as string;
    const full = `${project.replace(/\/[^/]*$/, "")}/demo.luau`;
    const edit = {
      type: "tool",
      id: "e1",
      title: "It runs faster",
      kind: "edit",
      status: "completed",
      locations: [],
      output: null,
      diffs: [{ path: full, added: 1, removed: 1 }],
      endedMs: 1,
    };
    (await import(/* @vite-ignore */ agents)).useAgents.setState({ entries: new Map([["t1", [edit]]]) });
  });
  await changeOnTrial(page, ["demo.luau"]);
  const text = page.locator("[data-editor-area] .cm-editor");
  const head = text.locator(".cm-studio-trial-head");
  await expect(head).toHaveText("ClaudeIt runs faster+1 −1on trial: the game is running the new lineNot this oneKeep");
  // The title: 11.5 in the ink, 8 after the name and 8 before the counts, as code frame 3.
  const title = head.locator(".cm-studio-trial-title");
  expect([await look(title, "fontSize"), await look(title, "fontWeight")]).toEqual(["11.5px", "500"]);
  expect(await look(title, "color")).toBe(await tone(title, "--ink"));
  const [w, t, c] = [
    await box(head.locator(".cm-studio-trial-who")),
    await box(title),
    await box(head.locator(".cm-studio-trial-counts")),
  ];
  expect(Math.round(t.x - (w.x + w.width))).toBe(8);
  expect(Math.round(c.x - (t.x + t.width))).toBe(8);
  // The two lines say their numbers before their words: 11 mono in the third ink, 11 apart.
  const before = text.locator(".cm-studio-trial-del .cm-studio-trial-label");
  const after = text.locator(".cm-studio-trial-add .cm-studio-trial-label");
  await expect(before).toHaveText("240before");
  await expect(after).toHaveText("300after");
  const value = after.locator(".cm-studio-trial-value");
  expect(await look(value, "fontSize")).toBe("11px");
  expect(await look(value, "color")).toBe(await tone(value, "--ink3"));
  expect(await value.evaluate((el) => getComputedStyle(el).marginRight)).toBe("11px");
  // The row of the file names the agent too.
  const row = page.getByRole("listbox", { name: "The game's files" }).locator('[data-file="demo.luau"]');
  await expect(row.locator("[data-who]")).toHaveText("Claude");
  await shots(page, "code-trial-number");
});

test("with a host that decides one change by itself, each head of a file changed in two places has the change's own two buttons", async ({
  workbench: page,
}) => {
  const lines = SCRIPT.split("\n");
  const at = lines.findIndex((l) => l.startsWith("state.score"));
  const withBest = [...lines.slice(0, at + 1), "state.best = state.best or 0", ...lines.slice(at + 1)].join("\n");
  const now = [
    ...lines.slice(0, at + 1),
    "state.best = state.best or 0",
    ...lines.slice(at + 1, at + 3),
    "-- a second change",
    ...lines.slice(at + 3),
  ].join("\n");
  await openCode(page, now);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: SCRIPT, after: now, added: 2, removed: 0 },
  });
  // The host's two commands, as its door gives them (engine_trial_keep_change and _discard_change):
  // keeping a change puts its lines in the kept text; the file's other change stays on trial.
  await page.evaluate(
    async ({ kept, withBest }) => {
      const bindings = "/src/bindings.ts";
      const { commands } = await import(/* @vite-ignore */ bindings);
      const h = window.__ipc.handlers;
      const text = h.engine_trial_text!;
      let before = kept;
      h.engine_trial_text = (args) => ({ ...(text(args) as object), before });
      const decided = (cmd: string) => (path: string, change: Record<string, number>) => {
        window.__ipc.calls.push({ cmd, args: { path, change } });
        if (cmd === "engine_trial_keep_change") before = withBest;
        return Promise.resolve({ status: "ok", data: { step: 1, files: [{ path, kind: "changed" }] } });
      };
      commands.engineTrialKeepChange = decided("engine_trial_keep_change");
      commands.engineTrialDiscardChange = decided("engine_trial_discard_change");
    },
    { kept: SCRIPT, withBest },
  );
  await openScript(page);
  await changeOnTrial(page, ["demo.luau"]);
  const heads = page.locator("[data-editor-area] .cm-editor .cm-studio-trial-head");
  await expect(heads).toHaveCount(2);
  for (const head of await heads.all()) {
    await expect(head.locator(".cm-studio-trial-not")).toHaveText("Not this one");
    await expect(head.locator(".cm-studio-trial-keep")).toHaveText("Keep");
  }
  await expect(heads.first().locator(".cm-studio-trial-keep")).toHaveAttribute(
    "title",
    "These lines are the game now; what else is on trial stays there",
  );
  // "Not this one" on the second asks the host to put that change back, by where it stands in both texts.
  await heads.nth(1).locator(".cm-studio-trial-not").click();
  await expect
    .poll(() => lastCall(page, "engine_trial_discard_change"))
    .toEqual({ path: "demo.luau", change: { at: at + 5, added: 1, was: at + 4, removed: 0 } });
  // Keep on the first: the host is asked for that change alone, and the other is the one left on trial.
  await heads.first().locator(".cm-studio-trial-keep").click();
  await expect
    .poll(() => lastCall(page, "engine_trial_keep_change"))
    .toEqual({ path: "demo.luau", change: { at: at + 2, added: 1, was: at + 2, removed: 0 } });
  await expect(heads).toHaveCount(1);
  await expect(page.getByTestId("studio-tab-trial")).toHaveText("Change 1 of 1 on trial");
  expect(await lastCall(page, "engine_trial_keep_files")).toBeNull();
  // The rail says one change of the file was decided each time, not the whole file.
  const marks = page.locator("[data-decision]");
  await expect(marks.filter({ hasText: "You put back one change in demo.luau" })).toHaveCount(1);
  await expect(marks.filter({ hasText: "You kept one change in demo.luau" })).toHaveCount(1);
  await expect(marks.filter({ hasText: /^You (put back|kept) demo\.luau$/ })).toHaveCount(0);
});

test("in a file with a line wider than the text, a change's two buttons stand in the text's column, seen and pressable", async ({
  workbench: page,
}) => {
  // As Ballast's main.luau: a comment wider than the text at 1442, so the lines scroll sideways.
  const wide = `-- ${"a line that runs on past the right edge of the text ".repeat(4)}`;
  const lines = [wide, ...SCRIPT.split("\n")];
  const kept = lines.join("\n");
  const at = lines.findIndex((l) => l.startsWith("state.score"));
  const now = [...lines.slice(0, at + 1), "state.best = state.best or 0", ...lines.slice(at + 1)].join("\n");
  await openCode(page, now);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: kept, after: now, added: 1, removed: 0 },
  });
  await openScript(page);
  await changeOnTrial(page, ["demo.luau"]);
  const text = page.locator("[data-editor-area] .cm-editor");
  const head = text.locator(".cm-studio-trial-head");
  await expect(head).toHaveCount(1);
  const scroller = text.locator(".cm-scroller");
  expect(await scroller.evaluate((s) => s.scrollWidth > s.clientWidth)).toBe(true);
  // The text's column as seen: the scroller less its scroll bar.
  const pane = { ...(await box(scroller)), width: await scroller.evaluate((s) => s.clientWidth) };
  const shownAndHit = async () => {
    for (const cls of [".cm-studio-trial-not", ".cm-studio-trial-keep"]) {
      const b = await box(head.locator(cls));
      // Inside the text's column, 8 or more from its right edge, and the topmost thing where it is drawn.
      expect(b.x).toBeGreaterThanOrEqual(pane.x);
      expect(b.x + b.width).toBeLessThanOrEqual(pane.x + pane.width - 8);
      const top = await page.evaluate(
        ([x, y, cls]) => document.elementFromPoint(x as number, y as number)?.closest(cls as string) !== null,
        [b.x + b.width / 2, b.y + b.height / 2, cls] as const,
      );
      expect(top).toBe(true);
    }
  };
  await shownAndHit();
  // The head's right edge is the outline's, 8 inside the text's right edge.
  const bar = await box(head.locator("> div"));
  expect(Math.round(pane.x + pane.width - (bar.x + bar.width))).toBe(8);
  // Scrolled sideways, the head stays with the text's column.
  await scroller.evaluate((s) => (s.scrollLeft = 300));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await shownAndHit();
  await shots(page, "code-trial-wide");
  await head.getByRole("button", { name: "Not this one" }).click();
  expect(await lastCall(page, "engine_trial_discard_files")).toEqual({ paths: ["demo.luau"] });
});

test("in the game's column of 340 a failing test's card is one row, whole; opened, its words wrap at whole words, Go there after them", async ({
  workbench: page,
}) => {
  await openCode(page);
  await openScript(page);
  await page.evaluate(() => {
    // As r185 says it of Ballast with a change on trial and nothing accepted.
    window.__studio.test = {
      passed: false,
      runs: 1,
      failed: 1,
      run: "demo.toml",
      own: true,
      said: "the game first goes another way between step 0 and step 256",
      line: "the game first goes another way between step 0 and step 256",
      step: null,
      steps: 600,
      until: null,
      against: "checkpoints",
      stretch: { from: 0, to: 256 },
      reason:
        "No earlier game is kept to play beside this one: nothing was accepted and the folder is not a repository.",
      problem: { file: null, line: null, code: null, error: true, message: "The test fails" },
    };
  });
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 4\n");
  const column = page.locator('[data-toolwindow="studio.game"]');
  const card = column.getByTestId("studio-test-card");
  // Folded, one row over the picture's foot, its words whole.
  await expect(card).toHaveText("Differs in steps 0–256Go there");
  expect(Math.round((await box(card)).height)).toBe(40);
  expect(await card.locator("span[title]").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await card.getByRole("button", { name: "More" }).click();
  await expect(card).toContainText(/the run\s*differs somewhere between step 0 and step 256/);
  const picture = await box(column.getByRole("img", { name: "The game", exact: true }));
  const c = await box(card);
  // Inside the picture.
  expect(c.x).toBeGreaterThanOrEqual(picture.x);
  expect(c.x + c.width).toBeLessThanOrEqual(picture.x + picture.width);
  // Every line of words whole: nothing runs past its box, and Go there lies over none of them.
  const cut = await card.evaluate((el) =>
    [...el.querySelectorAll("span")]
      .filter((s) => s.children.length === 0 || s.querySelector("b"))
      .filter(
        (s) => s.scrollWidth > s.clientWidth + 1 || s.getBoundingClientRect().right > el.getBoundingClientRect().right,
      )
      .map((s) => s.textContent),
  );
  expect(cut).toEqual([]);
  const go = await box(card.getByRole("button", { name: "Go there" }));
  expect(go.x + go.width).toBeLessThanOrEqual(c.x + c.width);
  const words = await box(card.locator("span").filter({ hasText: "differs somewhere" }).first());
  const overlaps = go.y < words.y + words.height && words.y < go.y + go.height && go.x < words.x + words.width;
  expect(overlaps).toBe(false);
  await shots(page, "code-column-failing");
});
