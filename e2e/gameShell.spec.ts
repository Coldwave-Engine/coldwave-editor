/**
 * "!" in the composer, in a game (agents frame R8): a line that starts with "!" is not sent to
 * the agent; the composer says so quietly while it is typed ("runs in demo/ · your step, not
 * Claude's"), and ↵ runs it in the game's folder. It shows in the conversation as a step: its
 * state, the command in mono, who ran it, its exit code and its time; pressed, it opens on its
 * last lines with Show all; a failed one is red with its exit code and opens by itself.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConversation } from "./handsFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.GEN_SHOTS;
const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');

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

/** The host's answer to a `!` line: a step of the person's, as ide-agent's shell writes it. */
async function hostRuns(page: Page, steps: { status: string; output: string; title: string }[]) {
  await page.evaluate(async (steps) => {
    const path = "/src/features/agents/store.ts";
    const { useAgents } = await import(/* @vite-ignore */ path);
    window.__ipc.handlers.agent_shell = ({ task }) => {
      const entries = new Map<string, unknown[]>(useAgents.getState().entries);
      const now = Date.now();
      const added = steps.map((s, i) => ({
        type: "tool",
        id: `shell-${i}`,
        kind: "execute",
        locations: [],
        diffs: [],
        startedMs: now - 1400,
        endedMs: now,
        ...s,
      }));
      entries.set(task as string, [...(entries.get(task as string) ?? []), ...added]);
      useAgents.setState({ entries });
      return null;
    };
  }, steps);
}

test("a ! line says it runs in the game's folder as your step, and ↵ runs it there, not as a message", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, { id: "t1", asked: "Make the walker turn at the edge", status: "ready", steps: [] });
  const out = Array.from({ length: 12 }, (_, i) => `demo.luau:${i + 1}: line ${i + 1}`).join("\n");
  await hostRuns(page, [{ title: "! frost check game.toml", status: "failed", output: `${out}\nExit code 2` }]);
  const box = conversation(page).getByRole("textbox", { name: "Message" });
  await box.click();
  await page.keyboard.type("!frost check game.toml");
  const line = conversation(page).getByTestId("studio-shell-line");
  await expect(line).toHaveText(/^Runs in [^/]+\/ · your step, not Claude's↵$/);
  await shots(page, "r8-typing");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await ipcCalls(page, "agent_shell")).map((c) => [c.task, c.command]))
    .toEqual([["t1", "frost check game.toml"]]);
  // Not a message to the agent.
  expect(await ipcCalls(page, "agent_prompt")).toEqual([]);
  await expect(line).toHaveCount(0);

  // The step: failed, so red with its exit code, and open by itself on its last eight lines.
  const step = conversation(page).locator("[data-shell-step]");
  await expect(step).toHaveAttribute("data-state", "failed");
  const row = step.getByRole("button", { name: /frost check game\.toml/ });
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(row).toContainText("!frost check game.toml");
  await expect(row).toContainText(/you · exit 2 · \d/);
  await expect(step.locator("pre")).toHaveText(
    Array.from({ length: 8 }, (_, i) => `demo.luau:${i + 5}: line ${i + 5}`).join("\n"),
  );
  await expect(step).toContainText("… 4 lines before");
  await shots(page, "r8-failed");
  await step.getByRole("button", { name: "Show all 12 lines" }).click();
  await expect(step.locator("pre")).toContainText("demo.luau:1: line 1");
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(step.locator("pre")).toHaveCount(0);
});

test("a ! command that passed is a closed step with exit code 0; pressed, it opens on what it wrote", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, { id: "t1", asked: "Make the walker turn at the edge", status: "ready", steps: [] });
  await hostRuns(page, [{ title: "! ls", status: "completed", output: "demo.luau\ngame.toml" }]);
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await page.keyboard.type("!ls");
  await page.keyboard.press("Enter");
  const step = conversation(page).locator("[data-shell-step]");
  await expect(step).toHaveAttribute("data-state", "done");
  const row = step.getByRole("button", { name: /ls/ });
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(row).toContainText(/you · exit 0/);
  await row.click();
  await expect(step.locator("pre")).toHaveText("demo.luau\ngame.toml");
});
