/**
 * Party as the left column's tab (agents frame 6, at 1442 by 862): everyone on the game in two
 * groups, People and Agents, with their counts; each row its name, its state in a word, what it
 * was asked, and a mono line of where it last wrote, the tokens its conversation holds and its
 * minutes at work; the foot's Today and "Bring in an agent". From the engine's `session.hands`
 * (r198) and the editor's conversations, stubbed in their shapes.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.GEN_SHOTS;
const FRAME = { width: 1442, height: 862 };

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

/**
 * The game with You and two of the editor's agents in it, as frame 6 has them; their
 * conversations, one on Codex that has not said its model and one on Claude on Opus 5.5. Each
 * agent's hand joined by the name the editor gave it (`frost mcp --who`).
 */
async function openParty(page: Page) {
  await page.setViewportSize(FRAME);
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await page.evaluate(async () => {
    const change = (name: string, line: number, step: number) => ({ what: "script", name, line, step, n: 1 });
    const hands = {
      step: 132,
      hands: [
        {
          hand: 1,
          who: "You",
          kind: "person",
          connected: true,
          writes: 1,
          last_write: null,
          last_change: change("hero.luau", 3, 12),
        },
        {
          hand: 2,
          who: "Frost",
          kind: "agent",
          connected: true,
          tag: "c1",
          writes: 2,
          last_write: null,
          last_change: change("lift.luau", 12, 40),
        },
        {
          hand: 3,
          who: "Frost 2",
          kind: "agent",
          connected: true,
          tag: "c2",
          writes: 5,
          last_write: null,
          last_change: change("slime.luau", 9, 96),
        },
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
    const opus = {
      id: "model",
      name: "Model",
      category: "model",
      description: null,
      current: "opus",
      via: "option",
      values: [{ value: "opus", name: "Opus 5.5", description: null }],
    };
    const task = (id: string, provider: string, status: string, title: string, used: number, config: unknown[]) => ({
      id,
      provider,
      status,
      title,
      model: null,
      projectRoot: null,
      createdMs: Date.now(),
      updatedMs: Date.now(),
      config,
      commands: [],
      queue: [],
      background: [],
      capabilities: {},
      usage: { used, size: 200_000 },
    });
    // A user entry as the host sends one: `attachments` is always there (AgentEntry).
    const asked = (text: string, minutes: number) => [
      { type: "user", text, attachments: [], sentMs: Date.now() - minutes * 60_000, doneMs: null },
    ];
    const providers = [provider("codex", "Codex"), provider("claude", "Claude")];
    window.__ipc.handlers.agent_providers = () => providers;
    store.useAgents.setState({
      providers,
      tasks: new Map([
        ["c1", task("c1", "codex", "needsInput", "A thud when the lift lands", 96_000, [])],
        ["c2", task("c2", "claude", "running", "Slimes turn back at ledges", 141_000, [opus])],
      ]),
      entries: new Map([
        ["c1", asked("A thud when the lift lands", 9)],
        ["c2", asked("Slimes turn back at ledges", 11)],
      ]),
    });
  });
  const column = page.getByRole("region", { name: "Things" });
  await column.getByRole("tab", { name: "Party" }).click();
  return column;
}

test("Party is the left column's tab: People and Agents, each row its state, what it was asked and where it wrote", async ({
  workbench: page,
}) => {
  const column = await openParty(page);
  await expect(column.getByRole("tab", { name: "Party" })).toHaveAttribute("aria-selected", "true");
  await expect(column.getByText("3 on this game")).toBeVisible();
  // Frame 6's head: Party and Things, and everyone on the game, on one line.
  await expect(column.getByRole("tab")).toHaveText(["Party", "Things"]);
  const head = (await column.getByText("3 on this game").boundingBox())!;
  expect(head.height).toBeLessThanOrEqual(16);
  const list = column.getByRole("listbox", { name: "Everyone on this game" });
  const people = list.getByRole("group", { name: "People" });
  const agents = list.getByRole("group", { name: "Agents" });
  await expect(people.locator("p")).toHaveText("People1");
  await expect(agents.locator("p")).toHaveText("Agents2");
  // What waits for the person first: the one on Codex needs you, then the one on Claude at work.
  // Each by the name it goes by, numbered in the order they started, and always what runs
  // underneath it: the harness and the model, or that the model was not said.
  await expect(agents.getByRole("option").locator("b")).toHaveText(["Frost · Codex", "Frost 2 · Claude · Opus 5.5"]);
  // A model that was not said is left out of the narrow row, and said in its title.
  await expect(agents.getByRole("option").nth(0).locator("b")).toHaveAttribute(
    "title",
    "Frost · Codex · model not said",
  );
  const codex = agents.getByRole("option").nth(0);
  await expect(codex).toContainText("Needs you");
  await expect(codex).toContainText("A thud when the lift lands");
  await expect(codex).toContainText("lift.luau:12 · 96k · 9 min");
  const claude = agents.getByRole("option").nth(1);
  await expect(claude).toContainText("Working");
  await expect(claude).toContainText("slime.luau:9 · 141k · 11 min");
  const you = people.getByRole("option");
  await expect(you).toContainText("You");
  await expect(you).toContainText("Here");
  await expect(you).toContainText("hero.luau:3 · in Game mode");
  // The foot: what today's conversations spent; and the way to bring one in.
  await expect(column.getByTestId("party-today")).toHaveText("237k tokens · 20 min");
  await expect(column.getByRole("button", { name: "Bring in an agent" })).toHaveCount(2);

  // Frame 6's measures: a row 60 high, the pane 248 wide, the state's word at the row's right.
  const rowBox = (await claude.boundingBox())!;
  expect(rowBox.height).toBe(60);
  const pane = (await column.boundingBox())!;
  expect(Math.abs(pane.width - 248)).toBeLessThanOrEqual(1);
  const state = (await claude.getByText("Working").boundingBox())!;
  expect(Math.abs(state.x + state.width - 237)).toBeLessThanOrEqual(2);
  // A long name and what runs under it give way: the first row's state keeps the same place.
  const needs = (await codex.getByText("Needs you").boundingBox())!;
  expect(Math.abs(needs.x + needs.width - 237)).toBeLessThanOrEqual(2);
  // Pressed, a row is picked: its card is the right pane's (Party's one door is this column), and
  // its conversation opens; nothing in the window fails to draw.
  await claude.click();
  await expect(claude).toHaveAttribute("aria-selected", "true");
  const card = page.getByRole("region", { name: "Frost 2, picked in Party" });
  await expect(card).toContainText("Working");
  await expect(card).toContainText("Slimes turn back at ledges");
  await expect(card).toContainText("Frost 2 · Claude · Opus 5.5");
  await expect(card.getByLabel("What is known of Frost 2")).toContainText("Last wrote");
  await expect(page.getByText("This view could not be displayed")).toHaveCount(0);
  // The right pane has no Party tab of its own: one door.
  await expect(page.getByRole("tab", { name: "Party" })).toHaveCount(1);
  await shots(page, "a6-party");
});
