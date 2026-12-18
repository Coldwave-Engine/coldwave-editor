/**
 * The conversation a game showed last is in its column again when the game opens. After
 * the app started again the column stood on the page a new conversation starts from, and the
 * one the person had been in had to be opened again from Party.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { stubConversation } from "./handsFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const ASKED = "Make the wooden crate in room 1 half as big again.";
const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');

test("a game opened again shows the conversation it showed last, not the page a new one starts from", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  // The game's conversations have loaded: none yet, so the column is on the new page.
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    (await import(/* @vite-ignore */ path)).useAgents.setState({ loaded: true });
  });
  await expect(conversation(page).getByRole("textbox", { name: "Message" })).toBeVisible();
  // The person asks for something: that conversation is the one in the column.
  await stubConversation(page, {
    id: "t1",
    asked: ASKED,
    status: "ready",
    steps: [{ title: "Changed room1.toml: the crate is 24 high", status: "completed", at: "demo.toml" }],
  });
  await expect(conversation(page).getByText(ASKED).first()).toBeVisible();
  // The app starts again: the window knows no open conversation, and the game's load anew.
  const kept = await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const { useAgents } = await import(/* @vite-ignore */ path);
    const { tasks, entries } = useAgents.getState();
    useAgents.setState({ loaded: false, tasks: new Map(), entries: new Map(), docked: null, homeOpen: false });
    return { tasks: [...tasks], entries: [...entries] };
  });
  await detectStudioProject(page);
  await expect(conversation(page).getByText(ASKED)).toHaveCount(0);
  await page.evaluate(async (kept) => {
    const path = "/src/features/agents/store.ts";
    const { useAgents } = await import(/* @vite-ignore */ path);
    useAgents.setState({ loaded: true, tasks: new Map(kept.tasks), entries: new Map(kept.entries) });
  }, kept);
  await expect(conversation(page).getByText(ASKED).first()).toBeVisible();
  await expect(conversation(page).getByRole("textbox", { name: "Message" })).toBeVisible();
});
