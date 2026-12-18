import { studioPicturesReady } from "./steadyFixture";
/**
 * The narrow window, built to the published frame (F14, and Make's "A narrow window"): under
 * 1180 the left column folds to a rail whose panes slide over the picture. With STUDIO_SHOTS
 * set, pictures at each width, dark and light.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { changeOnTrial, detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import { stubTrialTexts } from "./trialFixture";

const SHOTS = process.env.STUDIO_SHOTS;

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
}

async function openAt(page: Page, width: number) {
  await page.setViewportSize({ width, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
}

test("under 1180 the left column folds to a rail whose panes slide over the picture", async ({ workbench: page }) => {
  await openAt(page, 1442);
  const column = page.locator('[data-toolwindow="studio.scene"]');
  await expect(column).toBeVisible();
  await expect(page.getByTestId("studio-rail")).toHaveCount(0);

  await page.setViewportSize({ width: 1100, height: 862 });
  const rail = page.getByRole("toolbar", { name: "Panes" });
  await expect(rail).toBeVisible();
  await expect(column).toBeHidden();
  // 36 and the 1 the frame's window has as its edge: the picture starts at 37, as the frame's.
  expect(Math.round((await rail.boundingBox())!.width)).toBe(37);
  await expect(rail.getByRole("button")).toHaveCount(3);
  await shots(page, "narrow-1100");

  // A mark slides its view of the column over the picture; a press elsewhere puts it away.
  await rail.getByRole("button", { name: "Things" }).click();
  const pane = page.getByRole("dialog", { name: "Things" });
  await expect(pane).toBeVisible();
  expect(Math.round((await pane.boundingBox())!.width)).toBe(248);
  await expect(pane.getByRole("tab", { name: "Things" })).toHaveAttribute("aria-selected", "true");
  await shots(page, "narrow-1100-things");
  await rail.getByRole("button", { name: "Layers" }).click();
  await expect(page.getByRole("dialog", { name: "Layers" }).getByRole("tab", { name: "Layers" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Wide again: the column is back where it was.
  await page.setViewportSize({ width: 1442, height: 862 });
  await expect(column).toBeVisible();
  await expect(page.getByTestId("studio-rail")).toHaveCount(0);
});

test("a picture column under 700 keeps the tool in hand and the moment; the others are one press away", async ({
  workbench: page,
}) => {
  await openAt(page, 900);
  const tools = page.getByRole("toolbar", { name: "Tools" });
  await expect(tools).toHaveAttribute("data-tight", "");
  await expect(tools.getByRole("button", { name: "Move", exact: true })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Turn", exact: true })).toBeHidden();
  const counter = page.getByLabel("Step counter");
  await expect.poll(() => counter.evaluate((e) => (e as HTMLElement).innerText.trim())).toBe("0:00.0");
  await shots(page, "narrow-900");
  await tools.getByRole("button", { name: "The other tools" }).click();
  await expect(tools.getByRole("button", { name: "Turn", exact: true })).toBeVisible();
  // Wide again, nothing is folded.
  await page.setViewportSize({ width: 1442, height: 862 });
  await expect(tools).not.toHaveAttribute("data-tight", "");
  await expect.poll(() => counter.evaluate((e) => (e as HTMLElement).innerText)).toContain("of 0:10.0");
});

test("under 1040 the inspector and the conversation share one column of 300", async ({ workbench: page }) => {
  await openAt(page, 1442);
  const inspector = page.locator('[data-toolwindow="studio.inspector"]');
  await expect(inspector).toBeVisible();
  await page.setViewportSize({ width: 1000, height: 862 });
  await expect(inspector).toBeHidden();
  const conversation = page.locator('[data-toolwindow="agents"]').first();
  await expect.poll(async () => Math.round((await conversation.boundingBox())?.width ?? 0)).toBeLessThanOrEqual(301);
  await shots(page, "narrow-1000");
  await page.setViewportSize({ width: 1442, height: 862 });
  await expect(inspector).toBeVisible();
});

test("Escape puts a slid pane away, with the focus back on its mark and the pick kept", async ({ workbench: page }) => {
  await openAt(page, 1100);
  const rail = page.getByRole("toolbar", { name: "Panes" });
  await rail.getByRole("button", { name: "Things" }).click();
  const pane = page.getByRole("dialog", { name: "Things" });
  await pane.getByRole("option", { name: /score/i }).click();
  await expect(pane.getByRole("option", { name: /score/i })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(rail.getByRole("button", { name: "Things" })).toBeFocused();
  // The pane is what Escape put away: the thing is still the one picked.
  await expect(page.locator('[data-toolwindow="studio.inspector"]')).toContainText("score");
});

test("in the shared pane the conversation's head has the Inspector's tab, and a pick does not switch the pane", async ({
  workbench: page,
}) => {
  await openAt(page, 1000);
  const column = page.locator('[data-toolwindow="agents"]').first();
  const inspector = page.locator('[data-toolwindow="studio.inspector"]');
  const tab = column.getByRole("button", { name: /^Inspector/ });
  const agent = column.getByRole("group", { name: "Agents on this game" }).getByRole("button", { name: "Agent" });
  const composer = page.locator("[data-agent-composer]").first();
  await expect(tab).toHaveText("Inspector");
  await expect(tab).toHaveAttribute("aria-pressed", "false");
  await expect(agent).toHaveAttribute("aria-pressed", "true");

  // A pick takes while the conversation shows: the pane stays, and the tab names what is picked.
  await page.getByRole("toolbar", { name: "Panes" }).getByRole("button", { name: "Things" }).click();
  await page.getByRole("dialog", { name: "Things" }).getByRole("option", { name: /score/i }).click();
  await page.keyboard.press("Escape");
  await expect(tab).toHaveText("Inspector · score");
  await expect(tab.locator("span")).toHaveCSS(
    "color",
    await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = "var(--ink3)";
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }),
  );
  await expect(inspector).toBeHidden();
  await expect(page.getByText("Or point at something in the game.")).toBeVisible();

  // The tab shows the inspector between the head and the composer; the conversation's words leave.
  await tab.click();
  await expect(tab).toHaveText("Inspector");
  await expect(tab).toHaveAttribute("aria-pressed", "true");
  await expect(agent).toHaveAttribute("aria-pressed", "false");
  await expect(inspector).toBeVisible();
  await expect(inspector).toContainText("score");
  await expect(page.getByText("Or point at something in the game.")).toBeHidden();
  await expect(composer).toBeVisible();
  const [head, insp, comp] = await Promise.all([
    column.locator("header").boundingBox(),
    inspector.boundingBox(),
    composer.boundingBox(),
  ]);
  expect(Math.round(head!.y)).toBe(37);
  expect(Math.round(insp!.y)).toBe(Math.round(head!.y + head!.height));
  expect(Math.round(insp!.width)).toBe(300);
  expect(insp!.y + insp!.height).toBeLessThanOrEqual(comp!.y);
  expect(comp!.y + comp!.height).toBeGreaterThan(862 - 24);
  await shots(page, "narrow-1000-inspector");

  // The agent's name brings the conversation back.
  await agent.click();
  await expect(inspector).toBeHidden();
  await expect(agent).toHaveAttribute("aria-pressed", "true");
  await expect(tab).toHaveText("Inspector · score");
  // Wide again there is no such tab, and the inspector has its own pane.
  await page.setViewportSize({ width: 1442, height: 862 });
  await expect(tab).toHaveCount(0);
  await expect(inspector).toBeVisible();
});

test("the bar's search is 220 beside the rail and 150 over the shared pane; under a 700 picture the target is its mark, the test its mark, and the dock line has no counts", async ({
  workbench: page,
}) => {
  await openAt(page, 1100);
  const find = page.locator("[data-find-field]");
  const width = async () => Math.round((await find.boundingBox())!.width);
  await expect.poll(width).toBe(220);
  const target = page.getByTestId("studio-target");
  await expect(target).toContainText("Desktop");
  const said = page.getByText("The run is the test, and it passes");
  expect((await said.boundingBox())!.width).toBeGreaterThan(150);
  // The shared pane with a centre column still 700 across: from 1037 to 1039 wide.
  await page.setViewportSize({ width: 1039, height: 862 });
  await expect.poll(width).toBe(150);
  await page.setViewportSize({ width: 1030, height: 862 });
  await expect.poll(width).toBe(62);
  await page.setViewportSize({ width: 900, height: 862 });
  await expect.poll(width).toBe(62);
  await expect(target.getByText("Desktop")).toBeHidden();
  // The words stay the text and the title; what is drawn is the mark.
  expect((await said.boundingBox())!.width).toBeLessThan(2);
  await expect(page.getByTestId("studio-stats")).toBeHidden();
});

/** A conversation at work on the game, as the agents' store holds one. */
async function agentAtWork(page: Page) {
  // A press in the conversation ends the editor's looking for a place to write, which would
  // otherwise open a new conversation over the one set below.
  await page.locator('[data-toolwindow="agents"]').getByRole("textbox", { name: "Message" }).click();
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const now = Date.now();
    const task = {
      projectRoot: null,
      id: "t1",
      title: "Keep the ball inside",
      provider: "claude",
      model: null,
      status: "running",
      isolation: "local",
      cwd: "/dev/acme-api",
      branch: null,
      base: null,
      baseCommit: null,
      error: null,
      createdMs: now - 42_000,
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
    const step = (title: string, status: string) => ({
      type: "tool",
      id: title,
      title,
      kind: "edit",
      status,
      locations: [],
      output: null,
      diffs: [],
    });
    const entries = [
      { type: "user", text: "Keep the ball inside.", attachments: [], sentMs: now - 42_000, doneMs: null },
      step("Played to where it leaves", "completed"),
      step("ball.luau: it bounces", "completed"),
      step("A body for crate_a", "running"),
    ];
    // A subscription answers what the conversation holds by then.
    window.__ipc.handlers.agent_subscribe = () => ({
      task,
      entries: store.useAgents.getState().entries.get("t1") ?? entries,
    });
    const agent = {
      id: "claude",
      name: "Agent",
      command: "agent",
      program: "agent",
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
    window.__ipc.handlers.agent_providers = () => [agent];
    window.__ipc.handlers.agent_prompt = () => null;
    store.useAgents.setState({
      providers: [agent],
      tasks: new Map([["t1", task]]),
      entries: new Map([["t1", entries]]),
      docked: "t1",
      homeOpen: false,
    });
  });
}

/** The step at work finishes and another begins, as the agent's stream brings it. */
async function nextStep(page: Page, title: string) {
  await page.evaluate(async (title) => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    const now: { status?: string }[] = store.useAgents.getState().entries.get("t1");
    const done = now.map((e) => (e.status === "running" ? { ...e, status: "completed" } : e));
    const next = { ...done.at(-1), id: title, title, status: "running" };
    store.useAgents.setState((s: { entries: Map<string, unknown[]> }) => ({
      entries: new Map(s.entries).set("t1", [...done, next]),
    }));
  }, title);
}

test("the shared pane's conversation is the live one: its steps arrive, the changes on trial stand whole on both tabs, and the composer sends", async ({
  workbench: page,
}) => {
  await openAt(page, 1000);
  await agentAtWork(page);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: "x = 1\n", after: "x = 2\n", added: 1, removed: 1 },
    "demo.toml": { kind: "changed", text: true, before: "a = 1\n", after: "a = 1\nb = 2\n", added: 1, removed: 0 },
  });
  await changeOnTrial(page, ["demo.luau", "demo.toml"]);

  const column = page.locator('[data-anchor="right"]');
  const talk = page.locator('[data-toolwindow="agents"]').first();
  const inspector = page.locator('[data-toolwindow="studio.inspector"]');
  const composer = page.locator("[data-agent-composer]").first();
  const bar = talk.getByRole("group", { name: "A change on trial" });
  const right = async () => {
    const c = (await column.boundingBox())!;
    return c.x + c.width;
  };

  // The conversation: the finished steps as one line, the step at work, and the next as it arrives.
  const fold = talk.locator("summary[data-steps]");
  await expect(fold).toHaveText("2 steps");
  await expect(talk.getByText("A body for crate_a")).toBeVisible();
  await nextStep(page, "Testing the run");
  await expect(fold).toHaveText(/^3 steps/);
  await expect(talk.getByText("Testing the run")).toBeVisible();
  await expect(talk.getByRole("button", { name: "Stop", exact: true })).toBeVisible();

  // The change shows itself before and after, and its files open under the bar.
  const drawer = talk.getByRole("group", { name: "The changes on trial" });
  await expect(bar.getByRole("button", { name: "Compare", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("x = 2");
  await expect(drawer).toContainText("b = 2");
  // The bar in the pane's 300: the frame's short count, and every button whole inside it.
  await expect(bar.getByText("2 on trial", { exact: true })).toBeVisible();
  for (const name of ["Compare", "Not these", "Keep"]) {
    const button = bar.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    const at = (await button.boundingBox())!;
    expect(at.x + at.width).toBeLessThanOrEqual((await right()) - 10);
  }
  const words = bar.getByText("2 on trial", { exact: true });
  expect(await words.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await shots(page, "shared-conversation");

  // On the inspector's tab the bar stays on the composer, under the inspector.
  await talk.getByRole("button", { name: /^Inspector/ }).click();
  await expect(inspector).toBeVisible();
  await expect(talk.getByText("Testing the run")).toBeHidden();
  await expect(bar).toBeVisible();
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("x = 2");
  await expect(drawer).toContainText("b = 2");
  const boxes = async () => ({
    insp: (await inspector.boundingBox())!,
    line: (await bar.boundingBox())!,
    comp: (await composer.boundingBox())!,
  });
  const open = { ...(await boxes()), files: (await drawer.boundingBox())! };
  expect(open.insp.y + open.insp.height).toBeLessThanOrEqual(open.line.y);
  expect(Math.round(open.line.height)).toBe(30);
  expect(Math.abs(open.line.y + open.line.height - open.files.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(open.files.y + open.files.height - open.comp.y)).toBeLessThanOrEqual(1);
  expect(Math.round(open.line.x)).toBe(Math.round(open.comp.x));
  expect(Math.round(open.line.width)).toBe(Math.round(open.comp.width));
  await expect(composer).toHaveCSS("border-top-left-radius", "0px");
  await shots(page, "shared-inspector");

  // A step that arrives while the inspector shows is in the conversation when it is back.
  await nextStep(page, "Giving the crate a body");
  // The composer sends from here: the words go to the agent at work.
  await composer.getByRole("textbox", { name: "Message" }).click();
  await page.keyboard.type("and the crate too");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await ipcCalls(page, "agent_prompt")).length).toBe(1);
  expect(JSON.stringify((await ipcCalls(page, "agent_prompt"))[0])).toContain("and the crate too");

  // Compare put away: the files leave and the bar is on the composer.
  await bar.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  const shut = await boxes();
  expect(shut.insp.y + shut.insp.height).toBeLessThanOrEqual(shut.line.y);
  expect(Math.abs(shut.line.y + shut.line.height - shut.comp.y)).toBeLessThanOrEqual(1);
  await expect(composer).toHaveCSS("border-top-left-radius", "0px");

  // Keep, from the inspector's tab, keeps the changes: the bar leaves and the composer is whole.
  await bar.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(bar).toHaveCount(0);
  expect(await page.evaluate(() => window.__studio.trialEnded)).toBe("kept");
  await expect(composer).toHaveCSS("border-top-left-radius", "8px");

  await talk.getByRole("group", { name: "Agents on this game" }).getByRole("button", { name: "Agent" }).click();
  await expect(inspector).toBeHidden();
  await expect(fold).toHaveText(/^4 steps/);
  await expect(talk.getByText("Giving the crate a body")).toBeVisible();
});
