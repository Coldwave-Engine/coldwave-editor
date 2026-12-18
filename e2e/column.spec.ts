import { compareOff, studioPicturesReady } from "./steadyFixture";
/** The one column at the right: what the work is about on top, the conversation under it. */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { changeOnTrial, detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

/** Set to a folder to save the screenshots of both themes there. */
const SHOTS = process.env.STUDIO_SHOTS;

/** The frame the column is drawn from: 1442 by 862, the column 340 wide, its top pane 446 of 824. */
const FRAME = { width: 1442, height: 862 };
const COLUMN = 340;
const TOP_SHARE = 446 / 824;

async function openGame(page: Page) {
  await page.setViewportSize(FRAME);
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const [theme, label] of [
    ["dark", "dusk"],
    ["light", "dawn"],
  ] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${label}.png`, animations: "disabled" });
  }
}

const column = (page: Page) => page.locator('[data-anchor="right"]');
const inspector = (page: Page) => page.locator('[data-toolwindow="studio.inspector"]');
const game = (page: Page) => page.locator('[data-toolwindow="studio.game"]');
const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');
const divider = (page: Page) => page.locator('[data-split-handle="right"]');
const box = async (of: Locator) => (await of.boundingBox())!;
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

/** Drags the divider by `dx`, `dy` from its middle. */
async function drag(page: Page, dx: number, dy: number) {
  const at = await box(divider(page));
  const x = at.x + at.width / 2;
  const y = at.y + at.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2);
  await page.mouse.move(x + dx, y + dy);
  await page.mouse.up();
}

test("one column at the right: the picked thing over the conversation, with a divider that stays where it is put", async ({
  workbench: page,
}) => {
  await openGame(page);
  const top = inspector(page);
  const talk = conversation(page);
  await expect(top).toBeVisible();
  await expect(talk.getByRole("textbox", { name: "Message" })).toBeVisible();
  // One column, as wide as the frame's, the Inspector over the conversation at the frame's share.
  const side = await box(column(page));
  expect(Math.abs(side.width - COLUMN)).toBeLessThanOrEqual(2);
  const [over, under] = [await box(top), await box(talk)];
  expect(Math.abs(over.x - under.x)).toBeLessThanOrEqual(1);
  expect(over.y + over.height).toBeLessThanOrEqual(under.y + 1);
  expect(Math.abs(over.height / (over.height + under.height) - TOP_SHARE)).toBeLessThan(0.02);
  // Edge to edge as in the frame: a line between the game and the column and between the
  // panes, no gaps and no rounded islands.
  const stage = await box(page.getByTestId("studio-surface"));
  expect(side.x - (stage.x + stage.width)).toBeLessThanOrEqual(2);
  expect(under.y - (over.y + over.height)).toBeLessThanOrEqual(2);
  expect(side.x + side.width).toBeGreaterThanOrEqual(FRAME.width - 1);
  expect(await top.evaluate((e) => getComputedStyle(e.parentElement!).borderRadius)).toBe("0px");
  // In the column the pane is the thing: no window title over it.
  await expect(top.locator("header")).toHaveCount(0);

  // A thing picked in the picture is shown in the column, not in a card over the game.
  const picture = page.getByRole("img", { name: "The game", exact: true });
  const shown = await box(picture);
  await page.mouse.click(shown.x + (120 / 960) * shown.width, shown.y + (1 - 118 / 540) * shown.height);
  await expect(top.getByRole("textbox", { name: "Transform x" })).toHaveValue("120.0");
  await expect(page.getByTestId("studio-card")).toHaveCount(0);
  await shots(page, "column-game");

  // The divider drags, and the column keeps it through the files and back.
  await drag(page, 0, 120);
  await expect.poll(async () => Math.round((await box(top)).height - over.height)).toBeGreaterThan(100);
  const dragged = (await box(top)).height;
  await tab(page, "Code").click();
  await expect(game(page)).toBeVisible();
  await tab(page, "Game").click();
  await expect(top).toBeVisible();
  await expect.poll(async () => Math.abs((await box(top)).height - dragged)).toBeLessThanOrEqual(2);

  // C over the game hides the column whole, and brings it back whole; with it closed the
  // picked thing's card is in the picture.
  await picture.hover();
  await page.keyboard.press("KeyC");
  await expect(top).toBeHidden();
  await expect(talk).toBeHidden();
  await expect(page.getByTestId("studio-card")).toBeVisible();
  const whole = await box(page.getByTestId("studio-surface"));
  expect(whole.x + whole.width).toBeGreaterThan(FRAME.width - 16);
  await page.keyboard.press("KeyC");
  await expect(top).toBeVisible();
  await expect(talk.getByRole("textbox", { name: "Message" })).toBeVisible();
  await expect.poll(async () => Math.abs((await box(top)).height - dragged)).toBeLessThanOrEqual(2);
});

test("among the files the column's top pane is the live game with its transport", async ({ workbench: page }) => {
  // It opens a game and the code view and checks a whole frame: under load (the gate's machine at 50+) it
  // ran past 30 s twice; alone it takes a few seconds.
  test.slow();
  await openGame(page);
  await tab(page, "Code").click();
  const top = game(page);
  await expect(top.getByTestId("studio-surface")).toBeVisible();
  // Its head is the frame's: "Game", the scene, and the way to give the game the window.
  const head = top.locator("header");
  await expect(head).toContainText("Game");
  await expect(head).toContainText("demo");
  await expect(head.getByRole("button", { name: "The game in the centre, the text beside it" })).toBeVisible();
  // What the last picture took and, when the engine counted them, how many draws.
  await page.evaluate(async () => {
    const path = "/src/features/studio/store.ts";
    const { useStudio } = await import(/* @vite-ignore */ path);
    useStudio.setState({ frameMs: 0.21, profile: { frame: 0, totalMs: 0.21, spans: [], draws: 12 } });
  });
  await expect(head).toContainText("0.21 ms · 12 draws");
  await expect(
    top.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  const side = await box(column(page));
  expect(Math.abs(side.width - COLUMN)).toBeLessThanOrEqual(2);
  const [over, under] = [await box(top), await box(conversation(page))];
  expect(over.y + over.height).toBeLessThanOrEqual(under.y + 1);
  await expect(conversation(page).getByRole("textbox", { name: "Message" })).toBeVisible();
  // The column is the column: no strip of window buttons beside it, it reaches the window's edge;
  // the files are the left column, with no strip either.
  await expect(page.locator("[data-stripe-slot]")).toHaveCount(0);
  expect(side.x + side.width).toBeGreaterThanOrEqual(FRAME.width - 1);
  // The editors' one line under them is the dock's (code frame 1); no status bar across the window.
  const status = page.getByTestId("studio-code-dock");
  await expect(page.locator('footer[aria-label="Status bar"]')).toHaveCount(0);
  const [line, files] = [await box(status), await box(page.locator("[data-editor-area]"))];
  expect(line.x).toBeGreaterThanOrEqual(files.x - 1);
  expect(line.x + line.width).toBeLessThanOrEqual(files.x + files.width + 1);
  expect(line.y + line.height).toBeLessThanOrEqual(files.y + files.height + 1);
  // Code opens on the game's script a moment after the tab (codeOpens.ts): the script is in front.
  const editors = page.locator("[data-editor-area]");
  const script = editors.getByRole("tab", { name: "demo.luau", exact: true });
  await expect(script).toHaveAttribute("aria-selected", "true");
  // The game in it is whole at its own shape.
  const canvas = await box(top.locator("canvas").first());
  expect(canvas.width).toBeLessThanOrEqual(over.width + 1);
  await shots(page, "column-code");
  // With its last file closed the editor is empty, and stays so: its keys are the kit's quiet key caps.
  await script.hover();
  await editors.getByRole("button", { name: "Close Tab" }).click();
  await expect(script).toHaveCount(0);
  const key = editors.locator("dl dd").first();
  await expect(key).toBeVisible();
  expect(await key.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("1px");
});

test("from 1860 wide the column's panes stand side by side, the Inspector at 340 and the conversation at 420", async ({
  workbench: page,
}) => {
  await openGame(page);
  const top = inspector(page);
  const talk = conversation(page);
  const left = page.locator('[data-anchor="left"]');
  const surface = page.getByTestId("studio-surface");
  // The frame: below 1860 three columns (248, the picture's, 340 with the Inspector over the
  // conversation) and only the picture's widens; from 1860 four, the Inspector at 340, a line,
  // the conversation at 420.
  for (const size of [FRAME, { width: 1859, height: 900 }]) {
    await page.setViewportSize(size);
    await expect(column(page)).not.toHaveAttribute("data-columns", "true");
    await expect.poll(async () => Math.round((await box(column(page))).width)).toBe(COLUMN);
    expect(Math.round((await box(left)).width)).toBe(248);
    const [over, under] = [await box(top), await box(talk)];
    expect(Math.abs(over.x - under.x)).toBeLessThanOrEqual(1);
    expect(over.y + over.height).toBeLessThanOrEqual(under.y + 1);
    await shots(page, `column-${size.width}`);
  }
  for (const [size, picture] of [
    [{ width: 1860, height: 900 }, 849],
    [{ width: 2056, height: 1231 }, 1045],
  ] as const) {
    await page.setViewportSize(size);
    await expect(column(page)).toHaveAttribute("data-columns", "true");
    const [l, r] = [await box(top), await box(talk)];
    expect(Math.abs(l.y - r.y)).toBeLessThanOrEqual(1);
    expect(Math.round(l.width)).toBe(COLUMN);
    expect(Math.round(r.width)).toBe(420);
    expect(Math.round(r.x - (l.x + l.width))).toBe(1);
    expect(Math.round((await box(left)).width)).toBe(248);
    expect(Math.round((await box(surface)).width)).toBe(picture);
    await shots(page, `column-${size.width}`);
  }
  // In Code the game pane takes the Inspector's place: 340, then the conversation at 420.
  await tab(page, "Code").click();
  await expect(game(page).getByTestId("studio-surface")).toBeVisible();
  await expect(column(page)).toHaveAttribute("data-columns", "true");
  const [g, c] = [await box(game(page)), await box(talk)];
  expect(Math.round(g.width)).toBe(COLUMN);
  expect(Math.round(c.width)).toBe(420);
  expect(Math.abs(g.y - c.y)).toBeLessThanOrEqual(1);
  await shots(page, "column-2056-code");
  await tab(page, "Game").click();
  await expect(top).toBeVisible();
  const shown = await box(page.getByRole("img", { name: "The game", exact: true }));
  await page.mouse.click(shown.x + (120 / 960) * shown.width, shown.y + (1 - 118 / 540) * shown.height);
  await expect(top.getByRole("textbox", { name: "Transform x" })).toHaveValue("120.0");
  await expect(talk.getByRole("textbox", { name: "Message" })).toBeVisible();

  // The title bar's switches: the conversation alone is the conversation alone, whatever the
  // width, and the column's switch brings the column back as it was.
  const bar = page.getByRole("banner");
  const alone = bar.getByRole("button", { name: "Only the conversation" });
  const both = bar.getByRole("button", { name: "Inspector and conversation" });
  await expect(both).toHaveAttribute("aria-pressed", "true");
  await alone.click();
  await expect(alone).toHaveAttribute("aria-pressed", "true");
  await expect(both).toHaveAttribute("aria-pressed", "false");
  await expect(top).toBeHidden();
  await expect(page.getByTestId("studio-surface")).toBeHidden();
  await expect(talk.getByRole("textbox", { name: "Message" })).toBeVisible();
  await both.click();
  await expect(column(page)).toHaveAttribute("data-columns", "true");
  await expect.poll(async () => Math.round((await box(top)).width)).toBe(COLUMN);
  // And it hides the column whole: the game has the window.
  await both.click();
  await expect(top).toBeHidden();
  await expect(talk).toBeHidden();
  await expect(both).toHaveAttribute("aria-pressed", "false");
  await both.click();
  await expect(column(page)).toHaveAttribute("data-columns", "true");
});

test("the title bar's switch takes the window for the conversation alone, and gives it back", async ({
  workbench: page,
}) => {
  await openGame(page);
  // The conversation's head draws Party at its end, as the frame; the switch is the title bar's.
  await expect(conversation(page).locator("header").getByRole("button", { name: "Only the conversation" })).toHaveCount(
    0,
  );
  const alone = page.getByRole("banner").getByRole("button", { name: "Only the conversation" });
  await expect(alone).toHaveAttribute("aria-pressed", "false");
  // Pointed at, it says what it does and its key: ⌥⌘C, the same in every keymap.
  await expect(alone).toHaveAttribute("data-tooltip", "Only the conversation");
  await expect(alone).toHaveAttribute("data-tooltip-shortcut", "⌥⌘C");
  await alone.click();
  await expect(page.getByTestId("studio-surface")).toBeHidden();
  await expect(inspector(page)).toBeHidden();
  await expect(conversation(page).getByRole("textbox", { name: "Message" })).toBeVisible();
  // The same control, where it is now, gives the window back as it was.
  await expect(alone).toHaveAttribute("aria-pressed", "true");
  await expect(alone).toHaveAttribute("data-tooltip", "Give the window back");
  await shots(page, "column-alone");
  await alone.click();
  await expect(page.getByTestId("studio-surface")).toBeVisible();
  await expect(inspector(page)).toBeVisible();
  expect(Math.abs((await box(column(page))).width - COLUMN)).toBeLessThanOrEqual(2);
  // Among the files it is the same switch.
  await tab(page, "Code").click();
  await expect(game(page)).toBeVisible();
  await alone.click();
  await expect(game(page)).toBeHidden();
  await alone.click();
  await expect(tab(page, "Code")).toHaveAttribute("aria-selected", "true");
  await expect(game(page)).toBeVisible();
});

test("the conversation's head names the agent, and everyone on the game is a press away", async ({
  workbench: page,
}) => {
  await openGame(page);
  const head = conversation(page).locator("header");
  // The head is the frame's pane head, 32 high, with no line under it.
  expect(Math.round((await box(head)).height)).toBe(32);
  expect(await head.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");
  // The agent by name, not a window title with a menu.
  await expect(head.getByRole("group", { name: "Agents on this game" }).getByRole("button")).toHaveText(["Agent"]);
  await expect(head.getByRole("button", { name: /^Conversation/ })).toHaveCount(0);
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const claude = {
      id: "claude",
      name: "Claude",
      installed: true,
      config: [],
      commands: [],
      source: { kind: "custom" },
    };
    // The editor's own answer agrees with the store: the agents load as a game opens, and that
    // answer may land after this (it did, under load, and the head rightly said "Agent").
    window.__ipc.handlers.agent_providers = () => [claude];
    store.useAgents.setState({ providers: [claude] });
    store.updateDraft({ provider: "claude", config: {}, routeId: null });
  });
  const named = head.getByRole("group", { name: "Agents on this game" }).getByRole("button");
  await expect(named).toHaveText(["Claude"]);
  // An agent with no settings yet has a note under the box, which the frame does not draw: the
  // composer keeps its place, its foot 11 from the column's (in the app it sat 7 higher).
  await expect(conversation(page).getByText("Models and modes appear after this agent's first task.")).toBeHidden();
  const foot = async () => {
    const [column, composer] = [
      await box(conversation(page)),
      await box(conversation(page).locator("[data-agent-composer]")),
    ];
    return column.y + column.height - (composer.y + composer.height);
  };
  expect(await foot()).toBeLessThanOrEqual(11);
  // A late answer, played on purpose: the head follows what the editor knows, the same name.
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    await (await import(/* @vite-ignore */ path)).refreshProviders();
  });
  await expect(named).toHaveText(["Claude"]);
  // Beside the game, everyone is Party, in the left column (agents frame 6: its one door), with
  // a new agent a press away in its head; the same button gives the things back. (It was the
  // context pane's tab, which Party no longer has.)
  const everyone = head.getByRole("button", { name: "Everyone working on this game" });
  await everyone.click();
  const left = page.getByRole("region", { name: "Things" });
  await expect(left.getByRole("tab", { name: "Party" })).toHaveAttribute("aria-selected", "true");
  await expect(left.getByRole("button", { name: "Bring in an agent" }).first()).toBeVisible();
  await everyone.click();
  await expect(left.getByRole("tab", { name: "Things" })).toHaveAttribute("aria-selected", "true");
  // Among the files: a new conversation, the earlier ones, and all of them, as a menu.
  await tab(page, "Code").click();
  await expect(game(page)).toBeVisible();
  await head.getByRole("button", { name: "Everyone working on this game" }).click();
  const menu = page.getByRole("menu", { name: "Everyone working on this game" });
  await expect(menu).toContainText("New conversation");
  await expect(menu).toContainText("All conversations…");
  await shots(page, "column-head");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("the composer's row reads as the frame's: add, then agent, model, effort, mode, and send at the end", async ({
  workbench: page,
}) => {
  await openGame(page);
  const option = (id: string, category: string, current: string, values: [string, string][]) => ({
    id,
    name: id,
    category,
    description: null,
    current,
    via: "option",
    values: values.map(([value, name]) => ({ value, name, description: null })),
  });
  const effort = option("reasoning_effort", "thought_level", "medium", [
    ["low", "Low"],
    ["medium", "Medium"],
  ]);
  const config = [
    option("model", "model", "big", [["big", "Big Pickle"]]),
    option("mode", "mode", "ask", [
      ["ask", "Ask"],
      ["auto", "Auto"],
    ]),
  ];
  await page.evaluate(
    async ({ config, effort }) => {
      const provider = {
        id: "opencode",
        name: "OpenCode",
        command: "opencode",
        program: "opencode",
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
        thoughtLevels: { big: [effort] },
      };
      window.__ipc.handlers.agent_providers = () => [provider];
      const path = "/src/features/agents/store.ts";
      const store = await import(/* @vite-ignore */ path);
      store.useAgents.setState({ loaded: true, providers: [provider] });
      store.updateDraft({ provider: "opencode", config: {}, routeId: null });
    },
    { config, effort },
  );
  const talk = conversation(page);
  const named = (name: string) => talk.getByRole("button", { name, exact: true });
  const row = [named("Add Context"), named("Agent"), named("Model"), named("Effort"), named("Mode")];
  await expect(named("Effort")).toHaveText("Medium");
  const send = talk.getByRole("button", { name: "Start" });
  const boxes = [];
  for (const control of [...row, send]) boxes.push(await box(control));
  // One line, left to right, in the frame's order, inside the column.
  for (let i = 1; i < boxes.length; i++) {
    const [before, after] = [boxes[i - 1]!, boxes[i]!];
    expect(Math.abs(after.y + after.height / 2 - (before.y + before.height / 2))).toBeLessThan(4);
    expect(after.x).toBeGreaterThanOrEqual(before.x + before.width - 1);
  }
  const side = await box(talk);
  expect(boxes.at(-1)!.x + boxes.at(-1)!.width).toBeLessThanOrEqual(side.x + side.width);
  // A line between what is written and the row, as in the frame.
  const line = await named("Agent").evaluate(
    (el) => getComputedStyle(el.closest("[data-plain] > *:has(> * > button)")!).borderTopWidth,
  );
  expect(line).toBe("1px");
  // The box is the frame's: radius 8, 10 from the column's edges, one 18 line of text at rest
  // over the 32 row; the options at 11.5 px; the send 24 square and filled while empty.
  const composer = talk.locator("[data-plain]");
  const shape = await composer.evaluate((el) => {
    const css = getComputedStyle(el);
    return { radius: css.borderTopLeftRadius, height: Math.round(el.getBoundingClientRect().height) };
  });
  expect(shape.radius).toBe("8px");
  // 70 at rest: a 1 px line, one 18 line of text in 8 10 10, the 32 row (its top line inside).
  expect(Math.abs(shape.height - 70)).toBeLessThanOrEqual(1);
  const rowHeight = await named("Agent").evaluate((el) =>
    Math.round(el.closest("[data-plain] > div:last-child")!.getBoundingClientRect().height),
  );
  expect(rowHeight).toBe(32);
  const room = await box(composer);
  expect(Math.round(room.x - side.x)).toBe(10);
  expect(Math.round(side.x + side.width - (room.x + room.width))).toBe(10);
  expect(await named("Model").evaluate((el) => getComputedStyle(el).fontSize)).toBe("11.5px");
  const sent = await send.evaluate((el) => {
    const css = getComputedStyle(el);
    return { w: Math.round(el.getBoundingClientRect().width), opacity: css.opacity, fill: css.backgroundColor };
  });
  expect(sent.w).toBe(24);
  expect(sent.opacity).toBe("1");
  expect(sent.fill).not.toBe("rgba(0, 0, 0, 0)");
  // The empty conversation says the other way in, in one quiet line; the field says what to write.
  const other = talk.getByText("Or point at something in the game.", { exact: true });
  await expect(other).toBeVisible();
  expect(await other.evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");
  // Centred in the room between the conversation's head and the composer.
  const [said, headBox, box2] = [
    await box(other),
    await box(talk.locator("header")),
    await box(talk.locator("[data-plain]")),
  ];
  const middle = (headBox.y + headBox.height + box2.y) / 2;
  expect(Math.abs(said.y + said.height / 2 - middle)).toBeLessThanOrEqual(4);
  await shots(page, "column-composer");
  // Under the plus of the page a new conversation starts from: what the frame's composer adds
  // to a message, and no Skills entry (a conversation's composer has one: mcpCalm.spec.ts).
  await named("Add Context").click();
  await expect(page.getByRole("menuitem", { name: "MCP Servers…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Skills…" })).toHaveCount(0);
  await page.keyboard.press("Escape");
});

/** A picture of one pixel, as a tool gives one back. */
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

test("while the agent works, its finished steps fold into one line and the step at work stays in view", async ({
  workbench: page,
}) => {
  await openGame(page);
  // A press in the conversation ends the editor's looking for a place to write, which would
  // otherwise open a new conversation over the one set below a moment after the game opens.
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  const sent = await page.evaluate(async (PIXEL) => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const now = Date.now();
    const task = {
      projectRoot: null,
      id: "t1",
      title: "Keep the ball inside",
      provider: "claude",
      model: null,
      status: "running",
      isolation: "local",
      cwd: "/dev/acme-api",
      branch: null,
      base: null,
      baseCommit: null,
      error: null,
      createdMs: now - 42_000,
      updatedMs: now,
      config: [],
      commands: [],
      usage: null,
      queue: [],
      capabilities: {},
      resetsMs: null,
      retry: null,
      background: [],
    };
    const step = (title: string, status: string) => ({
      type: "tool",
      id: title,
      title,
      kind: "edit",
      status,
      locations: [],
      output: null,
      diffs: [],
    });
    const entries = [
      { type: "user", text: "Keep the ball inside", attachments: [], sentMs: now - 42_000, doneMs: null },
      step("Played the run to where the ball leaves", "completed"),
      step("Asked why ball.x was 331 there", "completed"),
      step("Changed ball.luau: it bounces at the edge", "completed"),
      {
        ...step("Giving crate_a a body to push", "running"),
        locations: ["/dev/acme-api/room1.toml"],
        // A picture the tool gave back: the frame's row has nothing under it.
        images: [{ mimeType: "image/png", data: PIXEL, name: "shot.png" }],
      },
    ];
    window.__ipc.handlers.agent_subscribe = () => ({ task, entries });
    const claude = {
      id: "claude",
      name: "Claude",
      command: "claude",
      program: "claude",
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
      config: [],
    };
    window.__ipc.handlers.agent_providers = () => [claude];
    store.useAgents.setState({
      providers: [claude],
      tasks: new Map([["t1", task]]),
      entries: new Map([["t1", entries]]),
      docked: "t1",
      homeOpen: false,
    });
    return now;
  }, PIXEL);
  const talk = conversation(page);
  // The head: the agent at work, and for how long.
  await expect(talk.locator("header").getByRole("status")).toHaveText(/^Working · 0:[45]\d$/);
  // The person's words, the three done steps as one line, and the step at work.
  await expect(talk.getByText("Keep the ball inside", { exact: true }).first()).toBeVisible();
  const fold = talk.locator("summary[data-steps]");
  await expect(fold).toHaveText("3 steps");
  await expect(talk.getByText("Giving crate_a a body to push")).toBeVisible();
  // The step's picture is not drawn under its row: a row here is one line.
  await expect(talk.getByRole("img", { name: "shot.png" })).toHaveCount(0);
  // Where the step at work is, at the end of its line.
  await expect(talk.getByRole("button", { name: "room1.toml", exact: true })).toBeVisible();
  await expect(talk.getByText("Asked why ball.x was 331 there")).toHaveCount(0);
  // With nothing written, the send's place is Stop, drawn as the send is.
  const stop = talk.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeVisible();
  expect(Math.round((await box(stop)).width)).toBe(24);
  await expect(talk.getByRole("button", { name: /^(Queue|Send)$/ })).toBeHidden();
  // One sign of work: the step at work. No working line under it, no state word under the
  // composer: the time is the head's.
  await expect(talk.getByText(/^Editing/)).toBeHidden();
  await expect(talk.getByText("Running", { exact: true })).toBeHidden();
  // The person's words are the frame's block at the right, on the raised surface.
  const said = await talk
    .getByText("Keep the ball inside", { exact: true })
    .first()
    .evaluate((el) => {
      const block = el.closest("[class*='user']") as HTMLElement;
      const r = block.getBoundingClientRect();
      const column = block.closest("[data-toolwindow]")!.getBoundingClientRect();
      return { right: column.right - r.right, width: r.width, radius: getComputedStyle(block).borderTopLeftRadius };
    });
  expect(said.radius).toBe("8px");
  expect(said.width).toBeLessThanOrEqual(292);
  expect(said.right).toBeLessThan(24);
  // The step at work finishes and the next begins: the line counts it, at the turn's clock then.
  // The page's clock stops first at the same moment of the turn, 0:57, so the picture is the
  // same on every run.
  await page.evaluate((at) => {
    Date.now = () => at;
  }, sent + 15_000);
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const now = store.useAgents.getState().entries.get("t1");
    const done = now.map((e: { status?: string }) => (e.status === "running" ? { ...e, status: "completed" } : e));
    const next = { ...done.at(-1), id: "next", title: "Testing the run", status: "running" };
    store.useAgents.setState((s: { entries: Map<string, unknown[]> }) => ({
      entries: new Map(s.entries).set("t1", [...done, next]),
    }));
  });
  await expect(fold).toHaveText("4 steps · 0:57");
  await expect(talk.getByText("Testing the run")).toBeVisible();
  // The composer's row rules are the composer's: the conversation's last row has no line over it.
  const last = talk.locator("[data-plain]:not([data-agent-composer]) > div:last-child");
  await expect(last).toHaveCount(1);
  expect(await last.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
  await expect(talk.locator("header").getByRole("status")).toHaveText("Working · 0:57");
  await shots(page, "column-working");
  // A press opens it.
  await fold.click();
  await expect(talk.getByText("Asked why ball.x was 331 there")).toBeVisible();
});

test("compact mode does not change a game's window: the frame has one size for each thing", async ({
  workbench: page,
}) => {
  await openGame(page);
  // Plain-browser mode has no settings backend: set what the setting's switch would store.
  const setCompact = (compactMode: boolean) =>
    page.evaluate(async (compactMode) => {
      const path = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ path);
      const settings = useProject.getState().settings;
      useProject.setState({ settings: { ...settings, appearance: { ...settings?.appearance, compactMode } } });
    }, compactMode);
  // Every box in the window, the size of its text and the radius of its corners: what compact
  // mode would change (rows, buttons, a pixel off the text, corners from 6 to 3).
  const sizes = () =>
    page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.body.querySelectorAll("*")) {
        const at = el.getBoundingClientRect();
        if (at.width === 0 && at.height === 0) continue;
        const box = [at.x, at.y, at.width, at.height].map((n) => n.toFixed(2)).join(" ");
        const look = getComputedStyle(el);
        out.push(`${el.tagName.toLowerCase()} ${box} text ${look.fontSize} corners ${look.borderRadius}`);
      }
      return out;
    });
  const picture = () => page.screenshot({ animations: "disabled", caret: "hide" });
  // How many pixels of two pictures differ. Two pictures of an unchanged window are not the same
  // bytes (the edges of the tree's icons are drawn a few levels apart from one paint to the
  // next), so the pictures are held to a count, and the boxes above to the letter.
  const differing = (a: Buffer, b: Buffer) =>
    page.evaluate(
      async ({ a, b }) => {
        const pixels = async (png: string) => {
          const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const context = canvas.getContext("2d")!;
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        };
        const [x, y] = [await pixels(a), await pixels(b)];
        if (x.length !== y.length) return x.length;
        let count = 0;
        for (let i = 0; i < x.length; i += 4) {
          if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2]) count += 1;
        }
        return count;
      },
      { a: a.toString("base64"), b: b.toString("base64") },
    );
  for (const view of ["Game", "Code"]) {
    await tab(page, view).click();
    await setCompact(false);
    await expect(page.locator("html")).not.toHaveAttribute("data-compact");
    // The window's panes load one after another: wait for the last of them, the conversation.
    await expect(conversation(page).getByRole("textbox", { name: "Message" })).toBeVisible();
    // The Tests tab's count comes from the game's completed test; fonts affect every box.
    await testLineSettled(page);
    await studioPicturesReady(page);
    const stored = () =>
      page.evaluate(async () => {
        const path = "/src/platform/project.ts";
        return (await import(/* @vite-ignore */ path)).useProject.getState().settings?.appearance?.compactMode;
      });
    // Only the boxes that differ, so a failure says which moved and how.
    const changed = (a: string[], b: string[]) => [
      ...a.filter((line) => !b.includes(line)).map((line) => `- ${line}`),
      ...b.filter((line) => !a.includes(line)).map((line) => `+ ${line}`),
    ];
    // One round: the window with compact mode off, on, and off again. A box that moved between
    // the two looks with it off moved by itself (something arriving late), not by the setting:
    // that round says nothing and is taken again. A round whose two looks off agree says what
    // compact mode changed, if anything.
    let plain: Buffer = Buffer.alloc(0);
    let compact: Buffer = Buffer.alloc(0);
    let moved: string[] = [];
    await expect
      .poll(
        async () => {
          const before = await sizes();
          plain = await picture();
          await setCompact(true);
          await expect.poll(stored).toBe(true);
          await expect(page.locator("html")).not.toHaveAttribute("data-compact");
          const on = await sizes();
          compact = await picture();
          await setCompact(false);
          await expect.poll(stored).toBe(false);
          const after = await sizes();
          moved = changed(before, on);
          return changed(before, after).length === 0;
        },
        { message: `${view}: the window stayed still for one round of compact mode off, on, off`, timeout: 30_000 },
      )
      .toBe(true);
    expect(moved, `${view}: every box, text size and corner as with compact mode off`).toEqual([]);
    const differ = await differing(plain, compact);
    if (differ > 0) {
      // Both pictures go with the run, so a difference can be looked at.
      await test.info().attach(`${view}-compact-off.png`, { body: plain, contentType: "image/png" });
      await test.info().attach(`${view}-compact-on.png`, { body: compact, contentType: "image/png" });
    }
    // Compact mode moves every row and every line of text: tens of thousands of pixels.
    expect(differ, `${view}: pixels that differ with compact mode on`).toBeLessThan(
      (FRAME.width * FRAME.height) / 1000,
    );
  }
});

test("Party, in the left column, says who is in the game, what waits for you first; a picked agent's card is the context pane's", async ({
  workbench: page,
}) => {
  await openGame(page);
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await page.evaluate(async () => {
    const hands = {
      step: 132,
      hands: [
        { hand: 1, who: "You", kind: "person", connected: true, writes: 1, last_write: null, last_change: null },
        {
          hand: 2,
          who: "Claude",
          kind: "agent",
          connected: true,
          writes: 3,
          last_write: { entity: "hero", component: "Transform", field: "x", step: 132 },
          last_change: { what: "script", name: "ball.luau", step: 96, n: 1 },
          last_run: { to_step: 600, checksum: "c0ffee", matches_replay: true, n: 2 },
        },
        { hand: 3, who: "Codex", kind: "agent", connected: true, writes: 0, last_write: null, last_change: null },
      ],
      clock: null,
    };
    const before = window.__ipc.handlers.engine_read!;
    window.__ipc.handlers.engine_read = (args) =>
      args.method === "session.hands" ? JSON.stringify(hands) : before(args);
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const provider = (id: string, name: string) => ({
      id,
      name,
      installed: true,
      config: [],
      commands: [],
      source: { kind: "custom" },
    });
    const task = (id: string, provider: string, status: string, title: string) => ({
      id,
      provider,
      status,
      title,
      model: null,
      projectRoot: null,
      createdMs: Date.now(),
      updatedMs: Date.now(),
      config: [],
      commands: [],
      queue: [],
      background: [],
      capabilities: {},
    });
    const providers = [provider("codex", "Codex"), provider("claude", "Claude")];
    // The editor's own answer agrees with the store, however late it lands.
    window.__ipc.handlers.agent_providers = () => providers;
    store.useAgents.setState({
      providers,
      tasks: new Map([["c1", task("c1", "codex", "needsInput", "Give the lift a body")]]),
    });
  });
  // The people button in the conversation's head opens Party in the left column (agents frame
  // 6), the one door: the context pane keeps the Inspector, with no Party tab of its own.
  await conversation(page).locator("header").getByRole("button", { name: "Everyone working on this game" }).click();
  const left = page.getByRole("region", { name: "Things" });
  await expect(left.getByRole("tab", { name: "Party" })).toHaveAttribute("aria-selected", "true");
  await expect(left.getByText("3 on this game")).toBeVisible();
  await expect(inspector(page).getByRole("tab", { name: "Party" })).toHaveCount(0);
  const party = left.getByRole("listbox", { name: "Everyone on this game" });
  // People, then the agents, what waits for the person first, each in its state's word.
  const rows = party.getByRole("group", { name: "Agents" }).getByRole("option");
  // The hand that joined as Codex is the editor's conversation on Codex: by the name it goes by,
  // and what runs underneath it; a hand of no conversation here keeps its own name.
  await expect(rows.locator("b")).toHaveText(["Frost · Codex", "Claude"]);
  await expect(party.getByRole("group", { name: "People" })).toContainText("You");
  await expect(rows.nth(0)).toContainText("Needs you");
  await expect(rows.nth(0)).toContainText("Give the lift a body");
  // A hand with no conversation here says so; its conversation is never guessed.
  await expect(rows.nth(1)).toContainText("not in a conversation here");
  // Picked, Claude's card is the context pane's: what it last wrote, and that the engine ran the game since.
  await rows.nth(1).click();
  const card = inspector(page).getByLabel("What is known of Claude");
  await expect(card).toContainText("Last wrote");
  await expect(card).toContainText("hero.Transform.x at step 132");
  await expect(card).toContainText("seen · step 600");
  await expect(card.getByRole("button", { name: "Open its conversation" })).toHaveCount(0);
  await shots(page, "column-party");
  // Back to the things, from their tab: the Inspector is the pane's again.
  await left.getByRole("tab", { name: "Things" }).click();
  await expect(party).toHaveCount(0);
  await expect(card).toHaveCount(0);
});

test("a change on trial is the frame's bar on the composer: its count, Compare, Not these, Keep", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.getByRole("textbox", { name: "Message", exact: true }).click();
  await changeOnTrial(page, ["demo.luau", "demo.toml"]);
  const bar = conversation(page).getByRole("group", { name: "A change on trial" });
  await expect(bar).toContainText("2 changes on trial");
  await compareOff(page);
  // The words whole, the way to the changes; the buttons in the frame's 12 px.
  const words = bar.getByText("2 changes on trial");
  expect(await words.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await words.evaluate((el) => getComputedStyle(el).textDecorationStyle)).toBe("dotted");
  expect(await bar.getByRole("button", { name: "Keep" }).evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");
  for (const name of ["Compare", "Not these", "Keep"])
    await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
  // 30 high on the raised surface, its buttons 22, joined to the composer's top edge.
  const [line, under] = [await box(bar), await box(conversation(page).locator("[data-plain]"))];
  expect(Math.round(line.height)).toBe(30);
  expect(Math.round((await box(bar.getByRole("button", { name: "Keep" }))).height)).toBe(22);
  expect(Math.abs(line.y + line.height - under.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(line.x - under.x)).toBeLessThanOrEqual(1);
  expect(
    await conversation(page)
      .locator("[data-plain]")
      .evaluate((el) => getComputedStyle(el).borderTopLeftRadius),
  ).toBe("0px");
  await shots(page, "column-trial");
});

test("the column of line numbers keeps the frame's measures: 32 wide, numbers at the code's size", async ({
  workbench: page,
}) => {
  await page.evaluate(async () => {
    const backendPath = "/src/editor/core/backend.ts";
    const servicesPath = "/src/workbench/contributions.ts";
    const { docBackend } = await import(/* @vite-ignore */ backendPath);
    const { editorService } = await import(/* @vite-ignore */ servicesPath);
    const path = "/dev/acme-api/queue.ts";
    docBackend().files.set(path, ["const queue = [1, 2, 3];", "queue.push(4);", "console.log(queue);"].join("\n"));
    await editorService().openFile(path);
  });
  const editor = page.locator('.cm-editor[data-language="TypeScript"]');
  const number = editor.locator(".cm-lineNumbers").getByText("2", { exact: true });
  await expect(number).toBeVisible();
  const size = await editor.locator(".cm-content").evaluate((element) => getComputedStyle(element).fontSize);
  await expect(number).toHaveCSS("font-size", size);
  await expect(number).toHaveCSS("padding-left", "10px");
  await expect(number).toHaveCSS("padding-right", "8px");
  expect((await editor.locator(".cm-lineNumbers").boundingBox())!.width).toBe(32);
  // A breakpoint takes the number's place, centred where the number was: 17 of the 32.
  await number.click();
  await expect.poll(() => number.evaluate((element) => getComputedStyle(element, "::before").left)).toBe("17px");
  await expect.poll(() => number.evaluate((element) => getComputedStyle(element, "::before").width)).toBe(size);
});

test("the mode list says what each mode really does in a game, for each agent", async ({ workbench: page }) => {
  await openGame(page);
  const option = (id: string, category: string, current: string, values: [string, string][]) => ({
    id,
    name: id,
    category,
    description: null,
    current,
    via: "option",
    values: values.map(([value, name]) => ({ value, name, description: null })),
  });
  const agent = async (id: string, name: string, config: unknown[]) =>
    page.evaluate(
      async ({ id, name, config }) => {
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
        };
        window.__ipc.handlers.agent_providers = () => [provider];
        const path = "/src/features/agents/store.ts";
        const store = await import(/* @vite-ignore */ path);
        store.useAgents.setState({ loaded: true, providers: [provider] });
        store.updateDraft({ provider: id, config: {}, routeId: null });
      },
      { id, name, config },
    );
  const talk = conversation(page);
  const list = talk.page().getByRole("listbox", { name: "Mode" });
  const open = async () => {
    await talk.getByRole("button", { name: "Mode", exact: true }).click();
    await expect(list).toBeVisible();
  };
  // Claude: the frame's four, its own "Decides when to ask", each saying what Claude does.
  await agent("claude", "Claude", [
    option("mode", "mode", "acceptEdits", [
      ["default", "Default"],
      ["acceptEdits", "Accept edits"],
      ["plan", "Plan"],
      ["auto", "Auto"],
      ["bypassPermissions", "Bypass permissions"],
    ]),
  ]);
  await open();
  await expect(list.getByRole("option")).toHaveCount(5);
  // The frame's four have their marks; Claude's own "Decides when to ask" keeps the place empty.
  await expect(list.getByRole("option").locator("svg path")).toHaveCount(5);
  // The frame's measures: the menu 320 wide, its right edge 6 from the window's; a mark 14 px,
  // at the middle of its row's name and sentence together.
  const menu = page.locator("[data-popup]").filter({ has: list });
  const [at, width] = [await box(menu), page.viewportSize()!.width];
  expect(Math.round(at.width)).toBe(320);
  expect(Math.round(width - (at.x + at.width))).toBe(6);
  const plans = list.getByRole("option", { name: /^Plans only/ });
  const [row, mark] = [await box(plans), await box(plans.locator("svg").first())];
  expect(Math.round(mark.width)).toBe(14);
  // The frame's type: a row's name 12, its sentence 11.
  const sizes = await plans.evaluate((row) => {
    const name = row.querySelector("span > span")!;
    const said = name.nextElementSibling!;
    return [getComputedStyle(name).fontSize, getComputedStyle(said).fontSize];
  });
  expect(sizes).toEqual(["12px", "11px"]);
  expect(Math.abs(mark.y + mark.height / 2 - (row.y + row.height / 2))).toBeLessThanOrEqual(1);
  await expect(list.getByRole("option").nth(0)).toContainText("Plans onlyReads the game and plans. Changes nothing.");
  await expect(list.getByRole("option").nth(2)).toContainText(
    "On trialNothing in the game's folder changes for good until you keep it. Asks before commands.",
  );
  // The list closes on what the trial does not hold, inside the column.
  await expect(
    page.getByText(
      "Not held on trial: files outside the game's folder, and anything a command sends off this computer.",
    ),
  ).toBeVisible();
  await shots(page, "column-modes-claude");
  await page.keyboard.press("Escape");
  // Codex: its "Asks first" and "On trial" say what Codex does, which is not what Claude does.
  await agent("codex", "Codex", [
    option("mode", "mode", "ask", [
      ["read-only", "Read Only"],
      ["ask", "Ask"],
      ["auto", "Auto"],
      ["full-access", "Full Access"],
    ]),
    // Codex's plan is a switch of its own, beside its permissions.
    option("collaboration_mode", "collaboration_mode", "default", [
      ["default", "Default"],
      ["plan", "Plan"],
    ]),
  ]);
  await open();
  const asks = list.getByRole("option", { name: /^Asks first/ });
  await expect(asks).toContainText("Asks firstAsks before each change and each command that writes.");
  await expect(asks).not.toContainText("Asks before each change and each command.");
  await shots(page, "column-modes-codex");
});

test("in a game's Code layout a double-click on a file's tab keeps the game and the conversation in view", async ({
  workbench: page,
}) => {
  await openGame(page);
  await tab(page, "Code").click();
  await expect(game(page).getByTestId("studio-surface")).toBeVisible();
  await page.evaluate(async () => {
    const backendPath = "/src/editor/core/backend.ts";
    const servicesPath = "/src/workbench/contributions.ts";
    const { docBackend } = await import(/* @vite-ignore */ backendPath);
    const { editorService } = await import(/* @vite-ignore */ servicesPath);
    const path = "/dev/acme-api/demo.luau";
    docBackend().files.set(path, ["local speed = 48", "return speed"].join("\n"));
    await editorService().openFile(path);
  });
  const file = page.getByRole("tab", { name: /demo\.luau/ }).first();
  await expect(file).toBeVisible();
  // Upstream's double-click hides every panel; in a game it does nothing: the game leaves view
  // only by the bar's "Only the conversation".
  await file.dblclick();
  await expect(game(page).getByTestId("studio-surface")).toBeVisible();
  await expect(conversation(page).getByRole("textbox", { name: "Message" })).toBeVisible();
  // Nor by its key.
  await page.keyboard.press("Meta+B");
  await expect(game(page).getByTestId("studio-surface")).toBeVisible();
  await shots(page, "column-code-dblclick");
});

test("a game opens with its panels even if an earlier session hid them all", async ({ workbench: page }) => {
  await openGame(page);
  await tab(page, "Code").click();
  await expect(game(page).getByTestId("studio-surface")).toBeVisible();
  // An earlier session's hide-all, kept with the Code layout (as a restart keeps it).
  await page.evaluate(async () => {
    const path = "/src/workbench/toolwindows/store.ts";
    (await import(/* @vite-ignore */ path)).hideAllToolWindows();
  });
  await expect(game(page).getByTestId("studio-surface")).toBeHidden();
  await tab(page, "Game").click();
  await tab(page, "Code").click();
  await expect(game(page).getByTestId("studio-surface")).toBeVisible();
  await expect(conversation(page).getByRole("textbox", { name: "Message" })).toBeVisible();
});

test("in a game no door but the bar's buttons takes the game out of view", async ({ workbench: page }) => {
  await openGame(page);
  await tab(page, "Code").click();
  const surface = game(page).getByTestId("studio-surface");
  await expect(surface).toBeVisible();
  const run = (id: string) =>
    page.evaluate(async (id) => {
      const path = "/src/platform/actions.ts";
      return (await import(/* @vite-ignore */ path)).executeAction(id);
    }, id);
  const maximized = () =>
    page.evaluate(async () => {
      const path = "/src/workbench/toolwindows/store.ts";
      return (await import(/* @vite-ignore */ path)).useToolWindowLayout.getState().maximized;
    });
  // Distraction Free: not entered in a game.
  expect(await run("editor.toggleZen")).toBe(false);
  await expect(surface).toBeVisible();
  // Maximizing a window: neither the header's double-click nor the action.
  const head = game(page).locator("header");
  await head.dblclick({ position: { x: 4, y: 8 } });
  expect(await maximized()).toBeNull();
  expect(await run("toolwindow.maximize")).toBe(false);
  // Hiding the game: no Hide on its header, nothing on a middle click or Shift+Escape.
  await expect(head.getByRole("button", { name: "Hide", exact: true })).toHaveCount(0);
  await head.click({ button: "middle", position: { x: 4, y: 8 } });
  await expect(surface).toBeVisible();
  await head.click({ position: { x: 4, y: 8 } });
  await page.keyboard.press("Shift+Escape");
  await expect(surface).toBeVisible();
  // Upstream's named layouts: not restored over the game's.
  for (const id of ["layout.restore", "layout.restoreDefault", "layout.restoreCurrent"])
    expect(await run(id)).toBe(false);
  // Dragging the column to nothing: it comes back as it was.
  const edge = page.getByRole("separator", { name: "Resize right tool window", exact: true });
  const at = await box(edge);
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(FRAME.width - 2, at.y + at.height / 2, { steps: 8 });
  await page.mouse.up();
  // After every door: the game and the conversation are in view.
  await expect(surface).toBeVisible();
  await expect(conversation(page).getByRole("textbox", { name: "Message" })).toBeVisible();
  await shots(page, "column-doors");
});

test("the game's head among the files is the frame's: one mark, the swap, and no Options", async ({
  workbench: page,
}) => {
  await openGame(page);
  await tab(page, "Code").click();
  const head = game(page).locator("header");
  await expect(game(page).getByTestId("studio-surface")).toBeVisible();
  // No Options menu on a window the game keeps in view, hovered or not.
  await head.hover();
  await expect(head.getByRole("button", { name: "Options", exact: true })).toHaveCount(0);
  // The Editor frame's Code state draws one mark in the head: what the picture shows (Bodies and
  // zones among it) is chosen in the Game layout, and by its key here.
  await expect(head.getByRole("button")).toHaveCount(1);
  const swap = head.getByRole("button", { name: "The game in the centre, the text beside it", exact: true });
  await expect(swap).toBeVisible();
  await shots(page, "column-code-head");
  await swap.click();
  await expect(tab(page, "Game")).toHaveAttribute("aria-selected", "true");
});
