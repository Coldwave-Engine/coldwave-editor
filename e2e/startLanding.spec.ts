/**
 * The landing as it opens (the default; home.html section 2, "The landing, at rest, and
 * working", frames w1 and w9), measured against the drawing at its 1442 by 862: your last
 * session at the left with its states and Continue, the game at that step on the stage with the
 * session's rail under it, your games as a row of covers with their state lines, and at the right
 * the finished games over the composer at the column's foot. While you were away, what the
 * agents did on the session's game since it was left, under it. With LANDING_SHOTS naming a
 * folder it shoots the landing at each size, dark, and light at 1442.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, picturesReady, test } from "./fixtures";
import { GAMES, stubHome, theme, type HomeOptions } from "./homeFixture";
import { FOUND, FOUND_NOW } from "./foundFixture";

const SHOTS = process.env.LANDING_SHOTS;

/**
 * What the editor holds of ballast's agents: what the game's window kept when it was left (the
 * change on trial, Claude's; the things Claude's and Codex's hands were on, where they were
 * drawn), and Codex's conversation on the game, waiting on the person with an edit to approve.
 */
async function ballastAgents(page: Page) {
  await page.evaluate((folder) => {
    localStorage.setItem(
      `coldwave.notes:${folder}`,
      JSON.stringify({
        trialBy: "Claude",
        trial: [
          { path: "ball.luau", added: 2, removed: 1 },
          { path: "room1.toml", added: null, removed: null },
        ],
        holds: [
          { who: "Claude", thing: "crate_a", mark: "now", tone: "blu", left: 34, top: 66 },
          { who: "Codex", thing: "slime_2", mark: "now", tone: "ag2", left: 85, top: 44 },
        ],
        // The engine's records the window heard while the person was away (in #238's shape).
        records: [
          {
            kind: "landed",
            at: Date.now() - 8 * 60_000,
            who: "Claude",
            copy: "claude",
            step: null,
            file: "ball.luau",
            says: "landed: the crate is heavier",
            n: 3,
          },
          {
            kind: "verdict",
            verdict: "held",
            at: Date.now() - 6 * 60_000,
            who: "Codex",
            copy: "codex",
            step: 220,
            file: "slime.luau",
            says: "slime.luau differs at step 220",
            n: 4,
          },
          {
            kind: "failingSince",
            at: Date.now() - 40 * 60_000,
            who: null,
            copy: null,
            step: 131,
            file: "game.toml",
            says: "ball.x is 131.5",
            n: null,
          },
        ],
        at: Date.now(),
      }),
    );
  }, `${GAMES}/ballast`);
}

async function codexWaits(page: Page) {
  await page.evaluate(async (folder) => {
    const path = "/src/features/agents/store.ts";
    const { useAgents } = await import(/* @vite-ignore */ path);
    const s = useAgents.getState();
    const task = {
      id: "codex-1",
      title: "Slimes",
      provider: "codex",
      model: null,
      status: "needsInput",
      isolation: "local",
      cwd: folder,
      projectRoot: folder,
      branch: null,
      base: null,
      baseCommit: null,
      error: null,
      createdMs: null,
      updatedMs: Date.now() - 5 * 60_000,
      config: [],
      commands: [],
      usage: null,
      queue: [],
    };
    // Claude finished a turn on the game ten minutes ago: what it was asked, what it changed, its context.
    const done = {
      ...task,
      id: "claude-1",
      title: "Crate",
      provider: "claude",
      status: "ready",
      updatedMs: Date.now() - 10 * 60_000,
      usage: { used: 18_400, size: 200_000, cost: null },
    };
    const turn = [
      {
        type: "user",
        text: "Make the crate heavier",
        attachments: [],
        sentMs: Date.now() - 13 * 60_000,
        doneMs: Date.now() - 10 * 60_000,
      },
      {
        type: "tool",
        id: "e1",
        title: "Edit",
        kind: "edit",
        status: "completed",
        locations: [],
        output: null,
        diffs: [{ path: `${folder}/ball.luau` }],
        endedMs: Date.now() - 11 * 60_000,
      },
    ];
    const ask = { type: "permission", id: 1, title: "Edit slime.luau", options: [], chosen: null };
    // Codex's name, as the agents' list knows it.
    useAgents.setState({
      providers: [...s.providers, { ...(s.providers[0] ?? {}), id: "codex", name: "Codex", installed: false }],
    });
    // The host answers for the landing's games (engine_game_agents): ballast is open in another
    // window, so its conversations are live there, with their newest entries.
    const h = window.__ipc.handlers;
    h.engine_game_agents = ({ roots, onEvent }) => {
      (window as unknown as { __gameAgents: unknown }).__gameAgents = onEvent;
      return (roots as string[])
        .filter((root) => root === folder)
        .map((root) => ({
          root,
          live: true,
          tasks: [task, done],
          entries: [
            { task: task.id, entries: [ask] },
            { task: done.id, entries: turn },
          ],
        }));
    };
    h.engine_game_agents_off = () => null;
    const watch = "/src/features/start/gameAgents.ts";
    (await import(/* @vite-ignore */ watch)).watchGameAgents([folder]);
  }, `${GAMES}/ballast`);
}

async function landing(page: Page, size: { width: number; height: number }, options: HomeOptions = {}) {
  await page.clock.setFixedTime(new Date(FOUND_NOW));
  await page.setViewportSize(size);
  await ballastAgents(page);
  await stubHome(page, { found: FOUND, agentSettings: true, ...options });
  await codexWaits(page);
  const land = page.getByTestId("start-landing");
  await expect(land).toHaveAttribute("data-look", "landing");
  return land;
}

const box = async (locator: ReturnType<Page["locator"]>) => {
  const at = (await locator.boundingBox())!;
  return [at.x, at.y, at.width, at.height].map(Math.round) as [number, number, number, number];
};

async function shots(page: Page, name: string, light: boolean) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of light ? (["dark", "light"] as const) : (["dark"] as const)) {
    await theme(page, mode);
    await picturesReady(page.locator("body"), "the landing's pictures");
    await page.screenshot({ path: `${SHOTS}/landing-${name}-${mode}.png`, animations: "disabled" });
  }
  await theme(page, "dark");
}

test("at 1442 by 862 the landing stands where the drawing draws it", async ({ workbench: page }) => {
  const land = await landing(page, { width: 1442, height: 862 });
  // Your last session: the game, where it was left, when, its states, and Continue.
  await expect(land.getByText("room1 · 0:06.4 · step 384")).toBeVisible();
  await expect(land.getByText("You left it 18 minutes ago")).toBeVisible();
  await expect(land.getByText("2 changes on trial")).toBeVisible();
  // Whose the change is, its files and their lines, as the game's window kept them.
  await expect(land.getByText("Claude · ball.luau +2 −1 · room1.toml")).toBeVisible();
  // Codex's conversation on the game waits on the person: said with what it asks, and on the cover.
  await expect(land.getByTestId("start-front-states").getByText("Codex needs you")).toBeVisible();
  await expect(land.getByTestId("start-front-states").getByText("Edit slime.luau")).toBeVisible();
  await expect(page.getByRole("option", { name: "ballast" }).getByText("Codex needs you")).toBeVisible();
  // The agents' names on the things their hands were on, on the kept picture.
  const holds = page.getByTestId("start-stage").getByTestId("start-hold");
  await expect(holds).toHaveText(["Claude · crate_a", "Codex · slime_2"]);
  await expect(land.getByText("The run is the test, and it passes")).toBeVisible();
  await expect(land.getByText("3 of 3 · 600 steps")).toBeVisible();
  // While you were away: since ballast was left, Codex waits on the person, and Claude finished a turn.
  const away = land.getByTestId("start-away");
  const items = away.getByTestId("start-away-item");
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText("Codexneeds youEdit slime.luau");
  await expect(items.last()).toContainText("Claude Codefinished");
  await expect(items.last()).toContainText("Make the crate heavier");
  await expect(items.last()).toContainText("ball.luau · 3 min · 18k tokens");
  // The engine's records since: held first, newest first; one from before the person left is not news.
  const records = away.getByTestId("start-away-record");
  await expect(records).toHaveCount(2);
  await expect(records.first()).toContainText("Codexheldslime.luau differs at step 220");
  await expect(records.last()).toContainText("Claudelandedlanded: the crate is heavier");
  await expect(land.getByText("replays your session to 0:06.4")).toBeVisible();
  // Your games: one row of covers, 178 wide, each with its time and its state line.
  const covers = page.getByRole("listbox", { name: "Your games" }).getByRole("option");
  await expect(covers).toHaveCount(5);
  await expect(page.getByRole("option", { name: "lantern-run" }).getByText("Files changed since")).toBeVisible();
  await expect(page.getByRole("option", { name: "brickyard" }).getByText("1 of 4 fails at step 131")).toBeVisible();
  await expect(page.getByRole("option", { name: "two-up" }).getByText("2 of 2 tests pass")).toBeVisible();
  // While the section stands, the stage gives it room: the covers stay whole over the dock.
  const cover = await box(page.getByRole("listbox", { name: "Your games" }).getByRole("option").first());
  expect(cover[1] + cover[3]).toBeLessThanOrEqual(862 - 28);
  // The rest are a press away; the games found on this computer among them.
  await expect(page.getByTestId("start-shelf-more")).toHaveText("Show all 11");
  // The column: the finished games with a line each, the note, and the composer's line and bar.
  const right = land.getByTestId("start-ask");
  await expect(right).toContainText("Start from a finished game7");
  await expect(right.getByText(/^Each is a whole small game whose test passes/)).toBeVisible();
  await expect(right.getByText(/^Or say the game you want\. An agent starts from the nearest of the 7/)).toBeVisible();
  await expect(right.getByRole("textbox", { name: "Say the game you want" })).toHaveAttribute(
    "placeholder",
    "Say the game you want",
  );
  await expect(right.getByTestId("start-composer").getByText("Claude Code")).toBeVisible();
  // What the agent's next conversation starts with: its model, its effort, its mode.
  await expect(right.getByTestId("start-composer-setting")).toHaveText(["Opus 5.5", "Medium", "On trial"]);
  await expect(right.getByRole("button", { name: "Add files" })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1442);
  await shots(page, "1442x862", true);
  // One dismissed goes; marked seen, the section goes, and does not come back until something moves.
  await items.last().getByRole("button", { name: "Dismiss" }).click();
  await expect(items).toHaveCount(1);
  // A record opens the game at its step.
  await expect(records.first().getByRole("button").first()).toHaveAttribute("title", "Open the game at step 220");
  await away.getByTestId("start-away-seen").click();
  await expect(land.getByTestId("start-away")).toHaveCount(0);
  // With nothing new, the landing stands where the drawing draws it: covers 178 wide too.
  expect((await box(page.getByRole("listbox", { name: "Your games" }).getByRole("option").first()))[2]).toBe(178);
  // The drawing's measures: the words 40 in, the stage at 353, 640 by 360 inside its line,
  // the column 414 wide at the right, its rows 66 high, the composer at its foot.
  const [stage, name, column, row, composer] = await Promise.all([
    box(page.getByTestId("start-stage")),
    box(land.getByText("ballast", { exact: true }).first()),
    box(land.getByTestId("start-ask")),
    box(page.getByRole("listbox", { name: "Finished games to start from" }).getByRole("option").first()),
    box(land.getByTestId("start-composer")),
  ]);
  expect([stage[0], stage[2], stage[3]]).toEqual([353, 642, 362]);
  expect(name[0]).toBe(40);
  expect([column[0], column[2]]).toEqual([1028, 414]);
  expect(row[3]).toBe(66);
  expect([composer[0], composer[2], composer[3]]).toEqual([1039, 393, 92]);
  expect(column[1] + column[3] - (composer[1] + composer[3])).toBe(10);
  // Continue stands on the stage's foot line; the rail under the stage.
  const go = await box(page.getByTestId("start-continue"));
  expect(Math.abs(go[1] + go[3] - (stage[1] + stage[3]))).toBeLessThanOrEqual(8);
});

test("with no session yet, the first finished game plays in front, and the games found stay under it", async ({
  workbench: page,
}) => {
  const land = await landing(page, { width: 1442, height: 862 }, { noGames: true });
  await expect(land.getByRole("textbox", { name: "The new game's name" })).toHaveValue("cinder");
  await expect(page.getByTestId("start-caption").getByText("plays here; nothing is made yet")).toBeVisible();
  await expect(page.getByRole("listbox", { name: "Your games" }).getByRole("option")).toHaveCount(5);
  await expect(page.getByTestId("start-found")).toHaveText("6 found on this computer");
  await shots(page, "first-1442x862", false);
});

for (const size of [
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
  { width: 900, height: 862 },
]) {
  test(`at ${size.width} by ${size.height} the landing keeps its parts whole and its column at the right`, async ({
    workbench: page,
  }) => {
    const land = await landing(page, size);
    const [stage, column, composer] = await Promise.all([
      box(page.getByTestId("start-stage")),
      box(land.getByTestId("start-ask")),
      box(land.getByTestId("start-composer")),
    ]);
    expect(stage[0] + stage[2]).toBeLessThan(column[0]);
    expect(column[0] + column[2]).toBe(size.width);
    expect(column[1] + column[3] - (composer[1] + composer[3])).toBe(10);
    if (size.width > 1200) {
      const card = await box(page.getByRole("listbox", { name: "Your games" }).getByRole("option").first());
      expect(card[1] + card[3]).toBeLessThanOrEqual(size.height - 28);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
    await shots(page, `${size.width}x${size.height}`, false);
  });
}
