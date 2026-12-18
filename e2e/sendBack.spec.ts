/**
 * Send back (agents frame 9): a third answer beside Keep and Not this one. On the change on trial
 * and on a copy's card in Party, chips (the common reasons, and the thing, the moment and the
 * place you are looking at) go back to the hand's conversation, in its composer, where your own
 * words are written and sent. The change on trial comes off it; a copy's change does not land.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConversation, stubHands } from "./handsFixture";
import { changeOnTrial, detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.GEN_SHOTS;
const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');

test.use({ viewport: { width: 1442, height: 862 } });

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

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );

/** The form stands whole at 1442 × 862: inside the window, and nothing over any of its corners. */
async function whole(form: Locator) {
  const seen = await form.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const corners = [
      // Inside its rounded corners.
      [r.left + 6, r.top + 6],
      [r.right - 6, r.top + 6],
      [r.left + 6, r.bottom - 6],
      [r.right - 6, r.bottom - 6],
    ];
    const hit = corners.map(([x, y]) => {
      const e = document.elementFromPoint(x!, y!);
      return el.contains(e) ? "form" : `${e?.tagName}.${String(e?.className).slice(0, 50)}`;
    });
    return { hit, top: r.top, bottom: r.bottom, height: innerHeight };
  });
  expect(seen.hit).toEqual(["form", "form", "form", "form"]);
  expect(seen.top).toBeGreaterThanOrEqual(0);
  expect(seen.bottom).toBeLessThanOrEqual(seen.height);
}

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubConversation(page, { id: "t1", asked: "Add a bat that swoops at the hero", status: "ready", steps: [] });
  await page.evaluate(() => {
    window.__ipc.handlers.agent_prompt = () => null;
  });
}

/** What the composer of the conversation `task` holds: the one place words to an agent are written. */
async function drafted(page: Page, task: string): Promise<string> {
  let text = "";
  await expect
    .poll(async () => {
      text = await page.evaluate(async (task) => {
        const path = "/src/features/agents/store.ts";
        const { useAgents } = await import(/* @vite-ignore */ path);
        return (useAgents.getState().composers.get(task)?.text as string | undefined) ?? "";
      }, task);
      return text.startsWith("Sent back");
    })
    .toBe(true);
  return text;
}

test("Send back on the agent's change on trial: your words go as its next turn with the thing and the moment, and the change comes off trial", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.selectEntity", "e8.0");
  await page.evaluate(async () => {
    const path = "/src/workbench/agentTurns.ts";
    (await import(/* @vite-ignore */ path)).noteAgentTask("t1", true);
  });
  await changeOnTrial(page, ["demo.luau"]);
  const trial = conversation(page).getByRole("group", { name: "A change on trial" });
  // With nothing written, the agent's change is answered as frame 1 draws it: Not this one or Keep.
  await expect(trial).toContainText("1 change on trial");
  await expect(trial.getByRole("button", { name: "Not this one" })).toBeVisible();
  await expect(trial.getByRole("button", { name: "Send back" })).toHaveCount(0);
  await shots(page, "a9-offer");
  // Words in its composer make Send back the answer (frame 9): "On trial", Compare, Keep, Send back.
  const words =
    "Not in the first three seconds: a new player has to see the bat before it can hit. Swoop only once the hero is past crate_a.";
  await conversation(page).getByRole("textbox", { name: "Message" }).fill(words);
  await expect(trial).toContainText("On trial");
  await expect(trial.getByRole("button", { name: "Not this one" })).toHaveCount(0);
  const send = trial.getByRole("button", { name: "Send back" });
  await expect(send).toBeEnabled();
  await shots(page, "a9-trial");
  await send.click();
  // It went as the agent's next turn: the words, with chips of the thing picked and the moment.
  await expect.poll(async () => (await ipcCalls(page, "agent_prompt")).length).toBe(1);
  const [prompt] = await ipcCalls(page, "agent_prompt");
  const sent = JSON.stringify(prompt);
  expect(sent).toContain("Not in the first three seconds");
  expect(sent).toContain("thing:e8.0");
  expect(sent).toContain("moment:0");
  // Off trial, as Not this one takes it off; nothing was kept.
  expect(await ipcCalls(page, "engine_trial_discard")).toHaveLength(1);
  expect(await ipcCalls(page, "engine_trial_keep")).toHaveLength(0);
  const said = conversation(page).getByTestId("send-back-said");
  await expect(said).toContainText("Sent back, with 2 chips");
  await expect(trial).toHaveCount(0);
  await shots(page, "a9-sent-trial");
  // Back on trial is Undo of that step.
  await said.getByRole("button", { name: "Back on trial" }).click();
  await expect.poll(async () => (await ipcCalls(page, "engine_trial_undo")).length).toBeGreaterThan(0);
});

test("Send back on a copy's card in Party: nothing lands, a chip taken off is left out, and its conversation opens with the rest", async ({
  workbench: page,
}) => {
  await openGame(page);
  await stubHands(page, [{ hand: 1, who: "Codex 2", kind: "agent", tag: "t1" }]);
  await page.evaluate(async () => {
    const h = window.__ipc.handlers;
    h.engine_copies = () => ({
      landing: 3,
      keeps: true,
      queued: [],
      copies: [
        {
          copy: "bat",
          hand: 1,
          who: "Codex 2",
          about: "A bat that swoops at the hero",
          state: "live",
          step: 131,
          behind: 0,
          busy: false,
          files: [{ path: "level.toml", line: 40, added: 12, removed: 0 }],
          says: ["bat.Transform.y"],
          test: null,
          base: { landing: 3, step: 0 },
        },
      ],
    });
    h.engine_copy_landed = () => ({ landing: 3, entries: [] });
    h.engine_copy_land = () => {
      throw new Error("Send back must not land anything");
    };
    const party = "/src/features/studio/party.ts";
    (await import(/* @vite-ignore */ party)).showParty();
  });
  const card = page.getByRole("group", { name: "The copy of Claude" });
  await card.getByRole("button", { name: "Send back" }).click();
  const form = card.getByTestId("send-back");
  await expect(form).toContainText("Nothing lands; its composer opens with these for your words.");
  await whole(form);
  const looking = form.getByRole("group", { name: "What you are looking at" });
  // Nothing picked: the place is the copy's first changed line.
  await expect(looking.getByRole("button", { name: /place level.toml:40/ })).toBeVisible();
  await looking.getByRole("button", { name: /place/ }).click();
  await expect(looking.getByRole("button", { name: /place/ })).toHaveAttribute("aria-pressed", "false");
  await form.getByRole("button", { name: "Not what I asked" }).click();
  await shots(page, "a9-copy");
  await form.getByRole("button", { name: "Send back" }).click();
  const text = await drafted(page, "t1");
  expect(text).toContain("Sent back: Not what I asked");
  expect(text).toContain("The moment: step 0");
  expect(text).not.toContain("level.toml");
  expect(text).toContain("Nothing of your copy landed.");
  await expect(card.getByTestId("send-back-said")).toContainText("Nothing landed. In Claude's composer");
  // The conversation is open, its composer holding the chips for your words.
  await expect(conversation(page).getByRole("textbox", { name: "Message" })).toContainText(
    "Sent back: Not what I asked",
  );
  await shots(page, "a9-sent");
});
