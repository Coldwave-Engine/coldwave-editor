/** What an agent's mode does in a game, as its conversation says it (agents frame 3). */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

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

test("a planning agent's steps the engine refused say what each tried, in words, a run of them as one", async ({
  workbench: page,
}) => {
  await openGame(page);
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const now = Date.now();
    const task = {
      projectRoot: null,
      id: "t1",
      title: "Plan the crate",
      provider: "claude",
      model: null,
      status: "ready",
      isolation: "local",
      cwd: "/dev/acme-api",
      branch: null,
      base: null,
      baseCommit: null,
      error: null,
      createdMs: now - 20_000,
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
    // The engine's sentence names what the command was given, text as JSON strings (r164).
    const refused = (id: string, command: string, given: string) => ({
      type: "tool",
      id,
      title: `mcp__coldwave__${command.replace(".", "_")}`,
      kind: "other",
      status: "failed",
      locations: [],
      output: `E0447: ${command} with ${given} is refused: this hand is planning: it reads and does not change the game. Reads, pictures and world.series stay open; the editor's session.mode takes it out of planning.`,
      diffs: [],
    });
    const entries = [
      { type: "user", text: "Plan how the crate should be pushed", attachments: [], sentMs: now - 20_000, doneMs: now },
      refused("step-1", "game.seek", "step 240"),
      {
        type: "tool",
        id: "read-1",
        title: "mcp__coldwave__world_get",
        kind: "other",
        status: "completed",
        locations: [],
        output: '{"entity":"crate_a"}',
        diffs: [],
      },
      refused("step-2", "world.set", 'entity "platform", component "Transform", field "x", value 300.0'),
      refused("step-3", "game.step", "steps 1"),
      refused("step-4", "world.spawn", 'name "crate_b"'),
    ];
    window.__ipc.handlers.agent_subscribe = () => ({ task, entries });
    store.useAgents.setState({
      tasks: new Map([["t1", task]]),
      entries: new Map([["t1", entries]]),
      docked: "t1",
      homeOpen: false,
    });
  });
  const talk = conversation(page);
  // The run counted in steps, as the frame counts a turn's work, and opened.
  await expect(talk.getByText(/tool calls/)).toHaveCount(0);
  await talk.getByText("5 steps", { exact: true }).click();
  // One refusal: what it tried, in the person's words from the engine's, and the mode that refused it.
  const once = talk.getByText("Could not move the run to step 240", { exact: true });
  await expect(once).toBeVisible();
  // The mode that refused it at the right of its line, where a step's place stands.
  // A step under the fold does not fold: its line is the step (the frame's .vxa-kids).
  const line = once.locator("xpath=..");
  await expect(talk.locator("summary").filter({ hasText: "Could not" })).toHaveCount(0);
  const mode = line.getByText("Plans only", { exact: true });
  await expect(mode).toBeVisible();
  const [words, right] = [(await once.boundingBox())!, (await mode.boundingBox())!];
  expect(right.x).toBeGreaterThan(words.x + words.width);
  // Plain words, the size of the step's own.
  const size = (of: typeof once) => of.evaluate((el) => getComputedStyle(el).fontSize);
  expect(await size(mode)).toBe(await size(once));
  // Three in a row: one line that counts them as the timeline does; they tried different things,
  // so it changes the game; its words whole, "Plans only" never cut.
  const thrice = talk.getByText("Could not change the game ×3", { exact: true });
  await expect(thrice).toBeVisible();
  const whole = (of: typeof thrice) => of.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  await expect.poll(() => whole(thrice)).toBe(true);
  await expect.poll(() => whole(once)).toBe(true);
  await expect(talk.getByText(/^Could not /)).toHaveCount(2);
  // The step between them is the agent's read, named as an act; the tool's name is in its fold.
  const read = talk.getByText("Looked at the game's things", { exact: true });
  await expect(read).toBeVisible();
  await expect(talk.getByText("mcp__coldwave__world_get")).toBeHidden();
  // A red x in place of the step's kind, and no "Failed" after the words; no engine code on the line.
  await expect(line.getByLabel("Failed")).toHaveCount(0);
  const mark = await line
    .locator("svg")
    .first()
    .evaluate((el) => getComputedStyle(el).color);
  const red = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--red, var(--danger))";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(mark).toBe(red);
  await expect(talk.getByText(/^E0447/)).toBeHidden();
  await shots(page, "modes-refused");
  // The tool's own name and the engine's own sentence are the step's title.
  await expect(line).toHaveAttribute("title", /^mcp__coldwave__game_seek\nE0447: game\.seek with step 240 is refused/);
  await expect(read.locator("xpath=..")).toHaveAttribute("title", /^mcp__coldwave__world_get\n/);
  // 14 in from the fold's head, 18 high, 11.5 in the third ink.
  const [head, step] = [(await talk.getByText("5 steps", { exact: true }).boundingBox())!, (await line.boundingBox())!];
  expect(Math.round(step.x - head.x)).toBe(14);
  expect(Math.round(step.height)).toBe(18);
  expect(await size(once)).toBe("11.5px");
});

test("with an engine that gives no hand its own token, Plans only says only what stays true", async ({
  workbench: page,
}) => {
  // An engine from before: every conversation joins by the session's file, as its status says.
  await page.setViewportSize(FRAME);
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    window.__studio.handsShareAFile = true;
  });
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await page.evaluate(async () => {
    const mode = {
      id: "mode",
      name: "mode",
      category: "mode",
      description: null,
      current: "default",
      via: "option",
      values: ["default", "plan"].map((value) => ({ value, name: value, description: null })),
    };
    const provider = {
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
      config: [mode],
    };
    window.__ipc.handlers.agent_providers = () => [provider];
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    store.useAgents.setState({ loaded: true, providers: [provider] });
    store.updateDraft({ provider: "claude", config: {}, routeId: null });
  });
  const talk = conversation(page);
  const plans = page.getByRole("listbox", { name: "Mode" }).getByRole("option", { name: /^Plans only/ });
  // Not "Changes nothing.": a planning agent could still reach the token that writes
  // (column.spec.ts holds the sentence of an engine that gives each hand its own).
  await talk.getByRole("button", { name: "Mode", exact: true }).click();
  await expect(plans).toContainText("Plans onlyReads the game and plans. The game refuses its changes.");
});
