/**
 * The engine's answers as cards in a game's conversation: change.prove's proof (the run's ending
 * before and after, every part it did not say, the verdict, the next calls as buttons, Land as
 * the person's), profile.summary (what bounds the frame, the largest costs) and optimize.try's
 * verdict (accepted, a trade, rejected). Beside the game and with the conversation alone.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConversation } from "./handsFixture";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;
const FRAME = { width: 1442, height: 862 };
const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');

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
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

/** What frost r358 really answered, and how it was asked (the file says). */
const REAL = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/studio/engine-answers-r358.json"), "utf8"),
) as Record<string, unknown>;

async function answers(page: Page, tools: { tool: string; answer: unknown }[]) {
  await page.evaluate(async (tools) => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const { docked, entries } = store.useAgents.getState();
    const now = Date.now();
    const added = tools.map(({ tool, answer }, i) => ({
      type: "tool",
      id: `answer-${i}`,
      title: `mcp__coldwave__${tool}`,
      kind: "other",
      status: "completed",
      locations: [],
      output: JSON.stringify(answer),
      diffs: [],
      startedMs: now - 4000,
      endedMs: now - 1000,
    }));
    store.useAgents.setState({ entries: new Map(entries).set(docked, [...entries.get(docked), ...added]) });
  }, tools);
}

test.use({ viewport: FRAME });

test("a change's proof is a card under its step: the run's end before and after, the parts, the next calls", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, {
    id: "t1",
    asked: "Make the walker jump higher, and prove nothing else changed.",
    status: "ready",
    steps: [{ title: "Changed demo.luau: the jump is 6 tiles", status: "completed", at: "demo.luau" }],
  });
  await answers(page, [{ tool: "change_prove", answer: REAL.proveFails }]);
  const card = conversation(page).getByTestId("engine-proof");
  await expect(card).toBeVisible();
  // Under the turn's folded steps, in view; opened, the step says what it did in words, and the
  // card is drawn once, under the fold.
  await conversation(page).getByText("2 steps", { exact: true }).click();
  await expect(conversation(page)).toContainText("Asked for proof of a change on the recorded run");
  await expect(conversation(page).getByTestId("engine-proof")).toHaveCount(1);
  await conversation(page).getByText("2 steps", { exact: true }).click();
  await expect(card).toContainText("Not proved");
  await expect(card).toContainText("The recorded run ends otherwise at step 2124");
  const rows = card.getByRole("table", { name: "How the run ends" }).getByRole("row");
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1)).toHaveText(/Match\.score0\s*5\s*1/);
  await expect(rows.nth(2)).toHaveText(/Match\.score1\s*1\s*5/);
  await expect(card).toContainText("paddle_0.Transform");
  await expect(card).toContainText("from step 61");
  // A proof that does not hold has no Land: the engine's next calls are its buttons.
  await expect(card.getByRole("button", { name: "Land" })).toHaveCount(0);
  // The newest card opens on its verdict: its head is not under the pane's head.
  const head = await card.getByText("Not proved").boundingBox();
  const top = await conversation(page).locator("header").first().boundingBox();
  expect(head!.y).toBeGreaterThanOrEqual(top!.y + top!.height);
  await shots(page, "proof-open");
  // Nothing is over its buttons, the conversation's arrow to its end included.
  for (const button of await card.getByRole("button").all()) {
    await button.scrollIntoViewIfNeeded();
    expect(
      await button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el.contains(hit)
          ? "self"
          : `${el.textContent} under ${hit?.tagName}.${hit?.className} ${JSON.stringify(r)}`;
      }),
    ).toBe("self");
  }
  await card.getByRole("button", { name: "Who wrote the first difference" }).click();
  // The next call reads as a person's ask, with the moment as its tag; no JSON. (The stub's game has no glow_0;
  // partyCopies.spec.ts sees a thing's tag.)
  const message = conversation(page).getByRole("textbox", { name: "Message" });
  await expect(message).toContainText("Find who wrote glow_0.Transform.y at step 61");
  await expect(message).not.toContainText("{");
  const tags = await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const draft = store.useAgents.getState().composers.get("t1");
    return (draft?.references ?? []).map((r: { id: string }) => r.id);
  });
  expect(tags).toEqual(["moment:61"]);
  await shots(page, "proof-not-proved");

  // A proof that holds in a copy: Land is the person's, and lands that copy through the engine.
  await answers(page, [{ tool: "change_prove", answer: REAL.proveHoldsInCopy }]);
  const held = conversation(page).getByTestId("engine-proof").last();
  await expect(held).toContainText("Proved");
  // Nothing differed, so the engine did not play the two runs out: the card says the test's words alone.
  await expect(held).toContainText("differs from the game as served nowhere; 2124 steps, 2 shots");
  await expect(held).not.toContainText("The recorded run ends as it did");
  await expect(held).not.toContainText("Also differs");
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    h.engine_copies = () => ({
      landing: 0,
      keeps: true,
      copies: [{ copy: "slower", who: "Claude", hand: "claude", step: 0, says: ["walker.Transform"], files: [] }],
    });
    h.engine_copy_land = () => ({ landed: false, waits: true, line: "It waits for you." });
  });
  await held.getByRole("button", { name: "Land", exact: true }).click();
  await expect.poll(async () => (await ipcCalls(page, "engine_copy_land")).length).toBe(1);
});

test("why frames are slow and the engine's verdict on a faster copy are cards too", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, {
    id: "t1",
    asked: "The walker's room stutters. Make it faster without changing the game.",
    status: "ready",
    steps: [],
  });
  await answers(page, [
    { tool: "profile_summary", answer: REAL.summary },
    { tool: "optimize_try", answer: REAL.optimizeAccepted },
  ]);
  const summary = conversation(page).getByTestId("engine-summary");
  await expect(summary).toContainText("Bound by the processor");
  await expect(summary).toContainText("median 7.15 ms");
  await expect(summary.getByRole("row").first()).toHaveText(/step\(\)\s*pong\.luau:260\s*6\.89 ms\s*96 %/);
  const verdict = conversation(page).getByTestId("engine-verdict");
  await expect(verdict).toHaveAttribute("data-verdict", "accepted");
  await expect(verdict).toContainText("Accepted");
  await expect(verdict).toContainText("copy thrift");
  await expect(verdict).toContainText("90 % faster at the median step");
  await expect(verdict).toContainText("the same world at every step");
  await expect(verdict.getByRole("button", { name: "Land", exact: true })).toBeVisible();
  await shots(page, "profile-verdict");
  // With the conversation alone, the same cards in its one measure.
  await page.getByRole("banner").getByRole("button", { name: "Only the conversation" }).click();
  await expect(page.getByTestId("studio-surface")).toBeHidden();
  await expect(verdict).toBeVisible();
  await shots(page, "profile-verdict-alone");
});
