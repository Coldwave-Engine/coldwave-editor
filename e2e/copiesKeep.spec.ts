/**
 * Copies kept, as an engine from r196 on answers them (`copiesFixture.ts`, stubKeptCopies; r289
 * supports keeping copies): a copy parked and woken where it
 * was, a copy handed to another of the editor's conversations, and what a game served again
 * shows: its copies parked with no hand, and its landings with no undo.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { RECORDED_AT, stubCopies, stubKeptCopies } from "./copiesFixture";
import { stubHands } from "./handsFixture";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

const SHOTS = process.env.COPIES_SHOTS;

async function shots(page: Page, name: string, shown?: Locator) {
  if (!SHOTS) return;
  await testLineSettled(page);
  await shown?.scrollIntoViewIfNeeded();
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

async function openParty(page: Page, keeps: boolean) {
  await page.clock.setFixedTime(new Date((RECORDED_AT + 3600) * 1000));
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await stubHands(page, [
    { hand: 1, who: "agent-a", kind: "agent", tag: "agent-a" },
    { hand: 2, who: "agent-b", kind: "agent", tag: "agent-b" },
  ]);
  if (keeps) await stubKeptCopies(page);
  else await stubCopies(page, false);
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const task = {
      id: "c2",
      provider: "opencode",
      status: "ready",
      title: "Paint it blue",
      cwd: "/x",
      config: [],
      commands: [],
      queue: [],
      background: [],
      capabilities: {},
      createdMs: 0,
      updatedMs: 0,
      model: null,
      projectRoot: null,
    };
    const provider = {
      id: "opencode",
      name: "OpenCode",
      installed: true,
      config: [],
      commands: [],
      source: { kind: "custom" },
    };
    window.__ipc.handlers.agent_providers = () => [provider];
    store.useAgents.setState({ providers: [provider], tasks: new Map([["c2", task]]) });
    const party = "/src/features/studio/party.ts";
    (await import(/* @vite-ignore */ party)).showParty();
  });
}

/** The line, in the dock's Landing tab: it is opened once there is something in it. */
async function openLine(page: Page) {
  if ((await page.getByTestId("studio-landing").count()) === 0) await page.getByTestId("landing-tab").click();
  return page.getByTestId("studio-landing");
}

async function inProductWords(page: Page) {
  await openLine(page);
  for (const id of ["copies", "studio-landing"]) {
    const text = (await page.getByTestId(id).textContent()) ?? "";
    expect(text, id).not.toMatch(/E04|copy\.|project\.undo|(^|\s)\//);
  }
}

test("a copy is parked and woken where it was, and handed to another conversation, as r196 answers", async ({
  workbench: page,
}) => {
  await openParty(page, true);
  const lip = page.locator('[data-copy="lip"]');
  const paint = page.locator('[data-copy="paint"]');
  await expect(lip).toContainText("its own copy at step 30, from landing 0");

  await lip.getByRole("button", { name: "Park" }).click();
  await expect(lip.getByRole("status")).toContainText("Parked · kept at step 30");
  await expect(lip.locator("[data-state]").first()).toHaveText("parked");
  await expect(lip).toContainText("parked at step 30, from landing 0");
  await shots(page, "copies-parked", lip);
  await lip.getByRole("button", { name: "Wake" }).click();
  await expect(lip.getByRole("status")).toContainText("Woken · where it was, step 30");
  await expect(lip.getByRole("button", { name: "Park" })).toBeVisible();

  await paint.getByRole("button", { name: "Hand over" }).click();
  await page.getByRole("menuitem", { name: "OpenCode · Paint it blue" }).click();
  await expect(paint.getByRole("status")).toContainText("Handed over · to OpenCode, from its next session");
  expect((await page.evaluate(() => window.__copies.asked)).map((a) => [a.method, a.copy, a.task])).toEqual([
    ["copy.park", "lip", undefined],
    ["copy.wake", "lip", undefined],
    ["copy.give", "paint", "c2"],
  ]);
  await inProductWords(page);
});

test("a game served again shows its copies parked with no hand, and its landings with no undo", async ({
  workbench: page,
}) => {
  await openParty(page, true);
  const lip = page.locator('[data-copy="lip"]');
  await lip.getByRole("button", { name: "Land" }).click();
  await expect(lip.getByRole("status")).toContainText("Landed");
  await expect((await openLine(page)).getByRole("button", { name: "Undo" })).toBeVisible();
  // A new engine serves the game: what it found.
  await stubKeptCopies(page, true);
  await page.evaluate(async () => {
    const path = "/src/features/studio/copies.ts";
    const copies = await import(/* @vite-ignore */ path);
    copies.useCopies.setState({ said: {}, landing: -1 });
    await copies.readCopies();
  });
  const paint = page.locator('[data-copy="paint"]');
  await expect(paint.locator("[data-state]").first()).toHaveText("parked · behind by 1");
  await expect(paint).toContainText("parked at step 0, from landing 0");
  await expect(paint).toContainText("no one's: Hand over gives it to a conversation");
  const first = (await openLine(page)).locator('[data-entry="1"]');
  await expect(first).toHaveAttribute("data-verdict", "landed");
  await expect(first).toContainText("landed in an earlier session");
  await expect(first.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await inProductWords(page);
  await shots(page, "copies-served-again", page.getByTestId("copies"));
});

test("an older engine that keeps no copies offers no Park, Wake or Hand over", async ({ workbench: page }) => {
  await openParty(page, false);
  const lip = page.locator('[data-copy="lip"]');
  await expect(lip.getByRole("button", { name: "Land" })).toBeVisible();
  for (const name of ["Park", "Wake", "Hand over"]) await expect(lip.getByRole("button", { name })).toHaveCount(0);
});
