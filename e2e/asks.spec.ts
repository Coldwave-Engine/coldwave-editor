/** The asks an agent waits on, in a game: drawn in the conversation, and how each ended (agents frame 3). */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { stubConversation } from "./handsFixture";
import { changeOnTrial, detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

// Set STUDIO_SHOTS to a folder to keep pictures of the conversation, in both themes.
const SHOTS = process.env.STUDIO_SHOTS;
const FRAME = { width: 1442, height: 862 };

async function openGame(page: Page) {
  await page.setViewportSize(FRAME);
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');
const box = async (of: Locator) => (await of.boundingBox())!;

/** The conversation alone, in both themes. */
async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await conversation(page).screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

test("an agent that needs you: its question and its permission ask wait in the conversation, above a trial", async ({
  workbench: page,
}) => {
  await openGame(page);
  await changeOnTrial(page, ["demo.luau"]);
  const trial = conversation(page).getByRole("group", { name: "A change on trial" });
  await expect(trial).toBeVisible();
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const now = Date.now();
    const task = {
      projectRoot: null,
      id: "t1",
      title: "Give crate_a a body",
      provider: "claude",
      model: null,
      status: "needsInput",
      isolation: "local",
      cwd: "/dev/acme-api",
      branch: null,
      base: null,
      baseCommit: null,
      error: null,
      createdMs: now - 64_000,
      updatedMs: now,
      // Claude's own modes, as it lists them: the composer's Mode names them in the frame's words.
      config: [
        {
          id: "mode",
          name: "mode",
          category: "mode",
          description: null,
          current: "acceptEdits",
          via: "option",
          values: [
            ["default", "Default"],
            ["acceptEdits", "Accept edits"],
            ["plan", "Plan"],
            ["bypassPermissions", "Bypass permissions"],
          ].map(([value, name]) => ({ value, name, description: null })),
        },
      ],
      commands: [],
      usage: null,
      queue: [],
      capabilities: {},
      resetsMs: null,
      retry: null,
      background: [],
    };
    const options = [
      { id: "allow", name: "Allow once", kind: "allow_once" },
      { id: "always", name: "Always allow", kind: "allow_always" },
      { id: "reject", name: "Reject", kind: "reject_once" },
    ];
    const entries = [
      {
        type: "user",
        text: "Make the crate something the hero can push",
        attachments: [],
        sentMs: now - 64_000,
        doneMs: null,
      },
      {
        type: "permission",
        id: 1,
        title: "AskUserQuestion",
        command: null,
        options,
        questions: [
          {
            answerKey: null,
            header: "Weight",
            question: "At density 0.6 it crosses one tile in 24 steps. Should it feel that heavy?",
            multiSelect: false,
            options: [
              { label: "Heavy, as it is", description: null },
              { label: "Lighter, 0.3", description: null },
              { label: "Show me both", description: null },
            ],
          },
        ],
        form: null,
        chosen: null,
      },
      {
        type: "permission",
        id: 2,
        title: "python3 ../kit/bot.py --rooms 3",
        command: "python3 ../kit/bot.py --rooms 3",
        options,
        questions: [],
        form: null,
        chosen: null,
      },
    ];
    // An ask answered before: allowed for the conversation.
    entries.splice(1, 0, <(typeof entries)[number]>(<unknown>{
      type: "permission",
      id: 3,
      title: "frost test --write demo",
      command: "frost test --write demo",
      options: [{ id: "here", name: "Allow for this session", kind: "allow_always" }],
      questions: [],
      form: null,
      chosen: "Allow for this session",
    }));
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
    // The conversation first, then its asks arriving while the window has it: the window saw
    // them come, so each says how long it has waited.
    store.useAgents.setState({
      providers: [claude],
      tasks: new Map([["t1", task]]),
      entries: new Map([["t1", entries.slice(0, 1)]]),
      docked: "t1",
      homeOpen: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    store.useAgents.setState((s: { entries: Map<string, unknown[]> }) => ({
      entries: new Map(s.entries).set("t1", entries),
    }));
  });
  const talk = conversation(page);
  // The head counts what waits for you; the composer says how to answer.
  await expect(talk.locator("header").getByRole("status")).toHaveText("Needs you · 2");
  await expect(talk.getByText("Answer in your own words, or press an answer")).toBeVisible();
  // The question: who asks, its words quoted exactly, its answers as buttons; no form around it.
  const asks = talk.getByRole("region", { name: "Claude asks" });
  await expect(asks).toContainText("“At density 0.6 it crosses one tile in 24 steps. Should it feel that heavy?”");
  for (const answer of ["Heavy, as it is", "Lighter, 0.3", "Show me both"])
    await expect(asks.getByRole("button", { name: answer })).toBeVisible();
  await expect(talk.getByRole("button", { name: "Submit" })).toHaveCount(0);
  // The card is the ask: the conversation does not say it a second time.
  await expect(talk.getByText("AskUserQuestion")).toHaveCount(0);
  // The permission: the command in its well, and the agent's choices named for what they do.
  const run = talk.getByRole("region", { name: "Claude wants to run" });
  await expect(run).toContainText("python3 ../kit/bot.py --rooms 3");
  // Not now, the broader allow in the agent's words, and the narrowest one last, filled.
  await expect(run.getByRole("button")).toHaveText(["Not now", "Always allow", "Allow once"]);
  await expect(run.getByRole("button", { name: "Allow once" })).toHaveAttribute("data-primary", "");
  // Each says how long it has waited, from when the window saw it come.
  await expect(asks).toContainText(/waiting 0:0\d/);
  await expect(run).toContainText(/waiting 0:0\d/);
  // The two are one width, each inset from the column's edges, one after the other in the
  // conversation and above the trial's row; the composer's tray does not draw the ask again.
  const [a, b, c] = [await box(asks), await box(run), await box(trial)];
  expect(Math.round(a.x)).toBe(Math.round(b.x));
  expect(Math.round(a.width)).toBe(Math.round(b.width));
  // The frame's gap between a conversation's items: 7.
  expect(Math.round(b.y - (a.y + a.height))).toBe(7);
  expect(b.y + b.height).toBeLessThanOrEqual(c.y + 1);
  await expect(talk.locator('[aria-label="Claude wants to run"]:visible')).toHaveCount(1);
  // The earlier ask, allowed for the conversation: the whole command.
  await expect(talk.getByText("Allowed here: frost test --write demo")).toBeVisible();
  await shots(page, "asks-waiting");
  // The mode's menu opens while the asks wait (agents frame 3). The mode that never asks is
  // asked about in its own row the first time in a game, and the answer that changes nothing
  // has the focus.
  await talk.getByRole("button", { name: "Mode", exact: true }).click();
  const modes = page.getByRole("listbox", { name: "Mode" });
  await expect(modes).toBeVisible();
  await modes.getByRole("option", { name: /^Never asks/ }).click();
  await expect(modes).toContainText("Let it work this way in this game?");
  const keepAsking = modes.getByRole("button", { name: "Keep asking" });
  await expect(keepAsking).toBeFocused();
  await expect(modes.getByRole("button", { name: "Allow it here" })).toBeVisible();
  await expect(asks).toBeVisible();
  // As the frame draws the question (.vxa-cf): under the mode's own words and in line with
  // them, two 24 px keys 4 apart, the first the raised one with the thin ring of focus.
  const never = modes.getByRole("option", { name: /^Never asks/ });
  const question = never.getByText("Let it work this way in this game?");
  const allow = modes.getByRole("button", { name: "Allow it here" });
  const [labelAt, questionAt, keepAt, allowAt] = [
    await box(never.getByText("Never asks", { exact: true })),
    await box(question),
    await box(keepAsking),
    await box(allow),
  ];
  expect(questionAt.x).toBe(labelAt.x);
  expect(questionAt.height).toBe(16);
  expect([keepAt.x - questionAt.x, keepAt.y - questionAt.y - questionAt.height, keepAt.height]).toEqual([0, 6, 24]);
  expect([Math.round(allowAt.x - keepAt.x - keepAt.width), allowAt.y, allowAt.height]).toEqual([4, keepAt.y, 24]);
  const look = (el: Element) => {
    const style = getComputedStyle(el);
    return [style.fontSize, style.fontWeight, style.textDecorationLine, style.borderTopWidth, style.outlineStyle];
  };
  expect(await keepAsking.evaluate(look)).toEqual(["12px", "500", "none", "1px", "solid"]);
  expect(await allow.evaluate(look)).toEqual(["12px", "400", "none", "1px", "none"]);
  expect(await question.evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");
  // The row asked about keeps its letters: the mode's name as in every other row.
  const sizes = await modes
    .getByRole("option")
    .evaluateAll((all) => all.map((row) => getComputedStyle(row).fontSize + "/" + getComputedStyle(row).lineHeight));
  expect([...new Set(sizes)]).toEqual(["12px/16px"]);
  await shots(page, "asks-modes");
  await keepAsking.click();
  await page.keyboard.press("Escape");
  await expect(modes).toHaveCount(0);
  // Answered, the ask is a step: what was asked and what the person said; the card goes.
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    store.useAgents.setState((s: { entries: Map<string, { id?: number }[]> }) => ({
      entries: new Map(s.entries).set(
        "t1",
        s.entries.get("t1")!.map((e) => (e.id === 2 ? { ...e, chosen: "Reject" } : e)),
      ),
    }));
  });
  // Named by its file, never its arguments, so what the person said is whole, its outcome after
  // it; "../kit/bot.py" would not leave room, so the file's name alone. The whole command is in
  // its title and in its fold.
  const step = talk.getByText("Asked to run bot.py. You said: Not now");
  await expect(step).toBeVisible();
  expect(await step.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(talk.locator("summary").filter({ hasText: "Asked to run bot.py" })).toHaveAttribute(
    "title",
    /python3 \.\.\/kit\/bot\.py --rooms 3$/,
  );
  await step.click();
  await expect(talk.getByText("python3 ../kit/bot.py --rooms 3", { exact: true })).toBeVisible();
  // Its outcome at the right: a command declined did not run.
  await expect(talk.getByText("not run", { exact: true })).toBeVisible();
  await expect(talk.getByRole("region", { name: "Claude wants to run" })).toHaveCount(0);
  await expect(talk.locator("header").getByRole("status")).toHaveText("Needs you");
  await shots(page, "asks-answered");
});

test("what you said while it works waits under the composer, and a sub-agent's report is headed as one", async ({
  workbench: page,
}) => {
  await openGame(page);
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, {
    id: "t1",
    asked: "Keep the walker inside.",
    status: "running",
    steps: [
      { title: "Played the run to where the walker leaves", status: "completed" },
      { title: "Giving walker a moving body", status: "running", at: "demo.toml" },
    ],
    queued: ["Then check rooms 2 and 3 too"],
    fromParent: {
      task: "Check that the walker turns at both edges.",
      report: "It turns at both edges: 600 steps played, the walker stays between x 8 and x 952.",
    },
  });
  const talk = conversation(page);
  // The queued line: what waits, and its three ways out (now, changed, gone).
  const queued = talk.getByText("Then check rooms 2 and 3 too");
  await expect(queued).toBeVisible();
  const line = queued.locator("xpath=..");
  await expect(line.getByRole("button")).toHaveCount(3);
  await expect(line.getByRole("button", { name: "Send now" })).toBeVisible();
  await expect(line.getByRole("button", { name: "Remove" })).toBeVisible();
  // It waits above the composer's text, inside the conversation's column.
  const [lineAt, textAt] = [await box(line), await box(talk.getByRole("textbox", { name: "Message" }))];
  expect(lineAt.y + lineAt.height).toBeLessThanOrEqual(textAt.y + 1);
  // A sub-agent's conversation: the task its parent gave, and its report, each under its heading.
  await expect(talk.getByText("Task from the parent agent")).toBeVisible();
  const heading = talk.getByText("Report to the parent agent");
  await expect(heading).toBeVisible();
  const report = talk.getByText("It turns at both edges: 600 steps played");
  expect((await box(report)).y).toBeGreaterThan((await box(heading)).y);
  await shots(page, "a1-queued");
});
