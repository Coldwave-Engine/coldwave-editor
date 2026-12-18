/**
 * An agent started in its own copy of the game: where the engine makes copies (r195), the new
 * conversation's row offers where it works beside its mode, in the game or in its own copy; the
 * choice is told to the host, which starts the next conversation in a copy of its own
 * (ide-host ops/engine/own_copy.rs, held there against the real engine). Its copy is listed in
 * Party by its conversation's agent. No agent runs: the conversation is put in the store.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubCopies } from "./copiesFixture";
import { stubHands } from "./handsFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

async function openGame(page: Page, copies = true) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  if (!copies)
    // An engine from before copies, as it refuses a command it does not have.
    await page.evaluate(() => {
      window.__ipc.handlers.engine_copies = () => {
        throw { kind: "unavailable", message: 'E0412: there is no command or method named "copy.list".' };
      };
    });
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await page.evaluate(async () => {
    const option = (id: string, category: string, current: string, values: [string, string][]) => ({
      id,
      name: id,
      category,
      description: null,
      current,
      via: "option",
      values: values.map(([value, name]) => ({ value, name, description: null })),
    });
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
      config: [
        option("model", "model", "big", [["big", "Big Pickle"]]),
        option("mode", "mode", "ask", [["ask", "Ask"]]),
      ],
      thoughtLevels: {},
    };
    window.__ipc.handlers.agent_providers = () => [provider];
    window.__ipc.handlers.engine_agent_in_copy = () => null;
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    store.useAgents.setState({ loaded: true, providers: [provider] });
    store.updateDraft({ provider: "opencode", config: {}, routeId: null });
  });
}

test("a new conversation may work in its own copy: chosen in its mode list, told to the host, and its copy is listed by its agent", async ({
  workbench: page,
}) => {
  await openGame(page);
  const mode = page.getByRole("button", { name: "Mode", exact: true });
  await mode.click();
  const where = page.getByRole("radiogroup", { name: "Where it works" });
  await expect(where.getByRole("radio", { name: /^In your game/ })).toHaveAttribute("aria-checked", "true");
  await where.getByRole("radio", { name: /^In its own copy/ }).click();
  await expect(where.getByRole("radio", { name: /^In its own copy/ })).toHaveAttribute("aria-checked", "true");
  const shots = process.env.COPIES_SHOTS;
  for (const theme of shots ? (["dark", "light"] as const) : []) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await page.screenshot({ path: `${shots}/own-copy-${theme}.png`, animations: "disabled" });
  }
  expect((await ipcCalls(page, "engine_agent_in_copy")).map((args) => args.on)).toEqual([true]);

  // Its conversation joined its copy: the copy's hand is the conversation's (its tag), and Party
  // names the copy by the conversation's agent.
  await stubHands(page, [{ hand: 1, who: "agent-a", kind: "agent", tag: "c1" }]);
  await stubCopies(page);
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const projectPath = "/src/platform/project.ts";
    const root: string = (await import(/* @vite-ignore */ projectPath)).useProject.getState().project.root;
    const task = {
      id: "c1",
      provider: "opencode",
      status: "running",
      title: "A wider last note",
      cwd: `${root}/.frost/copies/agent-1`,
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
    store.useAgents.setState({ tasks: new Map([["c1", task]]) });
    const party = "/src/features/studio/party.ts";
    (await import(/* @vite-ignore */ party)).showParty();
  });
  await expect(page.getByRole("group", { name: "The copy of OpenCode" })).toHaveAttribute("data-copy", "lip");
  // A press on its name opens its conversation, whose head says quietly where it works.
  await page.getByRole("group", { name: "The copy of OpenCode" }).getByRole("button", { name: "OpenCode" }).click();
  const head = page.getByRole("group", { name: "Agents on this game" });
  // The conversation by the name it goes by, what runs underneath it, and that it is in its own copy.
  await expect(head.getByRole("button", { pressed: true })).toHaveText(
    "Frost · OpenCode · model not said · its own copy",
  );
});

test("an engine that makes no copies offers no choice of where a conversation works", async ({ workbench: page }) => {
  await openGame(page, false);
  await page.getByRole("button", { name: "Mode", exact: true }).click();
  await expect(page.getByRole("listbox", { name: "Mode" })).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "Where it works" })).toHaveCount(0);
});
