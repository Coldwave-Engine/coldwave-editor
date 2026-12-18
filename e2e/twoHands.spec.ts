/** A8: real r251 and r289 test answers; roster identities are synthetic. No generation service is used. */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConversation, stubHands } from "./handsFixture";
import { theme } from "./homeFixture";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

const pin = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/studio/two-hands-r251.json"), "utf8"),
);
const r289 = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/studio/two-hands-r556.json"), "utf8"),
);
const SHOTS = process.env.A8_SHOTS ?? "test-results/a8-shots";

// origin/main places the tools at the stage's centre and the copy switch 56px from its right.
// A8 does not move either: compare the geometry before testing, after the answer and while held.
async function stageControls(page: Page) {
  const tools = page.getByRole("toolbar", { name: "Tools", exact: true });
  const copies = page.getByRole("radiogroup", { name: "What the picture shows" });
  await expect(tools).toBeVisible();
  await expect(copies).toHaveCSS("top", "28px");
  await expect(copies).toHaveCSS("right", "56px");
  await expect(tools).toHaveCSS("top", "26px");
  const toolBox = (await tools.boundingBox())!;
  const copyBox = (await copies.boundingBox())!;
  return [toolBox.x, toolBox.width, copyBox.x, copyBox.width, copyBox.x - toolBox.x - toolBox.width];
}

for (const mode of ["dark", "light"] as const) {
  test(`${mode}: two passing copies fail together at the engine's step, with three ways on`, async ({
    workbench: page,
  }) => {
    await page.setViewportSize({ width: 1442, height: 862 });
    await stubDesktop(page);
    await stubStudioEngine(page);
    await detectStudioProject(page);
    await theme(page, mode);
    await stubHands(page, [
      { hand: 1, who: "Ana", kind: "agent", tag: "a" },
      { hand: 2, who: "Bo", kind: "agent", tag: "b" },
    ]);
    await page.evaluate(async (pin) => {
      const h = window.__ipc.handlers;
      window.__twoHandsAsked = [];
      h.engine_copies = () => ({
        ...pin.list,
        keeps: true,
        copies: pin.list.copies.map((c: object, i: number) => ({ ...c, hand: i + 1, who: ["Ana", "Bo"][i] })),
      });
      h.engine_copy_landed = () => ({ landing: 0, entries: [] });
      h.engine_copy_test = ({ copy, says, withCopies }) => {
        window.__twoHandsAsked.push({ copy, says, withCopies });
        return (withCopies as string[]).length ? pin.together : pin.alone[copy as string];
      };
      h.engine_copy_land = () => {
        throw new Error("this inspection must not land anything");
      };
      const path = "/src/features/studio/party.ts";
      (await import(/* @vite-ignore */ path)).showParty();
    }, pin);
    await page.getByRole("option").filter({ hasText: "Ana" }).click();
    const card = page.getByTestId("two-hands");
    // The old landing spec's unscoped Party locator stays unique, even with the picker open.
    const bo = page.getByRole("option").filter({ hasText: "Bo" });
    await expect(bo).toHaveCount(1);
    await expect(card.getByRole("listbox")).toHaveCount(0);
    await expect(card.locator("select, option")).toHaveCount(0);
    const picker = card.getByRole("button", { name: "Test with another hand" });
    await expect(picker).toHaveText("Bo");
    await expect(picker).toHaveAttribute("aria-haspopup", "menu");
    await picker.click();
    await expect(picker).toHaveAttribute("aria-expanded", "true");
    const menu = page.getByRole("menu", { name: "Test with another hand" });
    await expect(menu.getByRole("menuitem", { name: "Bo", exact: true })).toBeVisible();
    await expect(bo).toHaveCount(1);
    await menu.getByRole("menuitem", { name: "Bo", exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await picker.click();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(picker).toBeFocused();
    await bo.click();
    await expect(picker).toHaveText("Ana");
    await page.getByRole("option").filter({ hasText: "Ana" }).click();
    const placement = await stageControls(page);
    await card.getByRole("button", { name: "Test together", exact: true }).click();
    await expect(card).toContainText("Fail together");
    await expect(card.getByText("passes alone", { exact: true })).toHaveCount(2);
    await expect(card).toContainText("at step 76 player.Player.vy is 586.0 and was 590.0");
    await expect(card).toContainText("last written by script demo.luau:52");
    await expect(card.locator("[data-hand-copy]").first()).toContainText("game.toml:22");
    await expect(card.locator("[data-hand-copy]").nth(1)).toContainText("demo.luau:30");
    await expect(card.getByRole("button", { name: /Land Ana's; Bo builds on it/ })).toBeEnabled();
    await expect(card.getByRole("button", { name: /Land Bo's; send Ana's back/ })).toBeEnabled();
    await expect(card).not.toContainText("The together picture and series are not available in this view yet.");
    await expect(card).not.toContainText("the combined picture is waiting");
    // change.test retains no combined run to capture; the live game's picture must not stand in for it.
    await expect(card.locator("img, canvas")).toHaveCount(0);
    const about = card.locator('[data-hand-copy="thud"] [data-hand-about]');
    await expect(about).toHaveText("The hero falls faster by the ledge");
    await expect(about).toHaveCSS("white-space", "normal");
    await expect(about).toHaveCSS("overflow-wrap", "anywhere");
    await expect(about).not.toHaveCSS("text-overflow", "ellipsis");
    expect(await about.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(
      true,
    );
    expect(await page.evaluate(() => window.__twoHandsAsked)).toEqual([
      { copy: "lip", says: [], withCopies: [] },
      { copy: "thud", says: [], withCopies: [] },
      { copy: "thud", says: [], withCopies: ["lip"] },
    ]);
    const lanes = page.locator('[data-row="two-hands"]');
    await expect(lanes).toHaveCount(3);
    await expect(page.locator('[data-row="input"], [data-row="events"], [data-row="cost"]')).toHaveCount(0);
    await expect(page.locator("[data-transport]")).toContainText("Together, the run fails at step 76");
    // The tag names the game the test played, and says whose picture is under it: a test keeps none.
    await expect(page.getByTestId("copies-pill")).toHaveText(
      "Together what has landed + Ana's lip + Bo's thud · step 76 · the picture is your game as landed",
    );
    // The playhead goes to the parting step of the recorded run.
    await expect.poll(() => ipcCalls(page, "engine_seek_recorded")).toEqual([{ step: 76 }]);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const path = "/src/features/studio/store.ts";
          return (await import(/* @vite-ignore */ path)).useStudio.getState().step;
        }),
      )
      .toBe(76);

    await expect(lanes.nth(0).locator("[data-step]")).toHaveAttribute("data-step", "360");
    await expect(lanes.nth(1).locator("[data-step]")).toHaveAttribute("data-step", "360");
    await expect(lanes.nth(2).locator("[data-step]")).toHaveCount(1);
    await expect(lanes.nth(2).locator("[data-step]")).toHaveAttribute("data-step", "76");
    // agents-8: a head of 32, hand rows of 44 (two 16px lines, a 1px gap, 10px padding and a rule).
    expect(Math.round((await card.locator("div").first().boundingBox())!.height)).toBe(32);
    expect(Math.round((await card.locator("[data-hand-copy]").first().boundingBox())!.height)).toBe(44);
    await testLineSettled(page);
    expect(await stageControls(page)).toEqual(placement);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/two-hands-${mode}.png`, animations: "disabled" });
    await card.getByRole("button", { name: /Hold both and look/ }).click();
    await expect(card).toContainText("Both held. Neither change has landed.");
    // "The three runs open in Compare": holding opens it over the picture; shut, nothing has moved.
    const compare = page.getByRole("region", { name: "Compare", exact: true });
    await expect(compare).toContainText("First difference at step 76");
    await expect(bo).toHaveCount(1);
    await page.screenshot({ path: `${SHOTS}/two-hands-held-${mode}.png`, animations: "disabled" });
    await compare.getByRole("button", { name: "Close", exact: true }).click();
    expect(await stageControls(page)).toEqual(placement);
    // A new landing makes this evidence stale; the old failure and lanes disappear.
    await page.evaluate(async () => {
      const path = "/src/features/studio/copies.ts";
      (await import(/* @vite-ignore */ path)).useCopies.setState({ landing: 1 });
    });
    await expect(card).not.toContainText("Fail together");
    await expect(lanes).toHaveCount(0);
  });
}
declare global {
  interface Window {
    __twoHandsAsked: Record<string, unknown>[];
  }
}

/** Recorded test answers, plus two local conversations whose sends are intercepted. */
async function openTwoHandsActions(page: Page, mode: "dark" | "light", recorded = pin) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await theme(page, mode);
  await stubHands(page, [
    { hand: 1, who: "Ana", kind: "agent", tag: "a" },
    { hand: 2, who: "Bo", kind: "agent", tag: "b" },
  ]);
  await stubConversation(page, { id: "a", asked: "A lip on the ledge, 4 px", status: "ready", steps: [] });
  await page.evaluate(async (pin) => {
    const path = "/src/features/agents/store.ts";
    const { useAgents } = await import(/* @vite-ignore */ path);
    const ana = useAgents.getState().tasks.get("a");
    useAgents.setState({
      tasks: new Map([
        ["a", ana],
        ["b", { ...ana, id: "b", title: "The hero falls faster by the ledge" }],
      ]),
    });
    const h = window.__ipc.handlers;
    h.agent_prompt = ({ task }) => {
      const tasks = new Map<string, object>(useAgents.getState().tasks);
      tasks.set(task as string, { ...tasks.get(task as string), status: "running" });
      useAgents.setState({ tasks });
      return null;
    };
    h.engine_copy_give = () => null;
    h.engine_copies = () => ({
      ...pin.list,
      keeps: true,
      copies: pin.list.copies.map((c: object, i: number) => ({ ...c, hand: i + 1, who: ["Ana", "Bo"][i] })),
    });
    h.engine_copy_landed = () => ({ landing: 0, entries: [] });
    h.engine_copy_test = ({ copy, withCopies }) =>
      (withCopies as string[]).length ? pin.together : pin.alone[copy as string];
    h.engine_copy_land = () => {
      throw new Error("this inspection must not land anything");
    };
    const party = "/src/features/studio/party.ts";
    (await import(/* @vite-ignore */ party)).showParty();
  }, recorded);
  await page.getByRole("option").filter({ hasText: "Ana" }).click();
  const card = page.getByTestId("two-hands");
  await card.getByRole("button", { name: "Test together", exact: true }).click();
  await expect(card).toContainText("Fail together");
  await expect.poll(() => ipcCalls(page, "engine_copy_test").then((c) => c.length)).toBeGreaterThanOrEqual(3);
  return card;
}

for (const mode of ["dark", "light"] as const) {
  test(`${mode}: Compare opens the three test answers at the reported difference without borrowing the live picture`, async ({
    workbench: page,
  }) => {
    const card = await openTwoHandsActions(page, mode);
    await more(page);
    await page.getByRole("button", { name: "Compare", exact: true }).click();
    const compare = page.getByRole("region", { name: "Compare", exact: true });
    await expect(compare).toBeVisible();
    await expect(compare).toContainText("First difference at step 76");
    for (const who of ["Ana", "Bo"]) {
      const alone = compare.getByRole("region", { name: `${who}'s alone` });
      await expect(alone).toContainText("passes alone");
      await expect(alone).toContainText("Value at the differing step not known.");
    }
    await expect(compare.locator("[data-differing-value] mark")).toHaveText("586.0");
    await expect(compare).toContainText("player.Player.vy");
    await expect(compare).toContainText("was 590.0");
    await expect(compare).toContainText("Pictures and value history for these test runs are not known.");
    await expect(compare).toContainText("does not identify either hand's value alone");
    await expect(page.getByRole("img", { name: "The game", exact: true })).toBeHidden();
    await expect(compare.locator("img, canvas")).toHaveCount(0);
    expect((await ipcCalls(page, "engine_trial_begin")).length).toBe(0);
    expect((await ipcCalls(page, "engine_copy_land")).length).toBe(0);
    await testLineSettled(page);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/two-hands-compare-${mode}.png`, animations: "disabled" });
    // Compare took the focus when it opened; shut, the focus is the card's again, and Escape shuts it too.
    const overflow = page.getByRole("button", { name: "More ways for two hands", exact: true });
    await expect(compare.getByRole("button", { name: "Close", exact: true })).toBeFocused();
    await compare.getByRole("button", { name: "Close", exact: true }).click();
    await expect(compare).toHaveCount(0);
    await expect(overflow).toBeFocused();
    await expect(page.getByRole("img", { name: "The game", exact: true })).toBeVisible();
    await more(page);
    await page.getByRole("button", { name: "Compare", exact: true }).click();
    await expect(compare.getByRole("button", { name: "Close", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(compare).toHaveCount(0);
    await expect(overflow).toBeFocused();
    await more(page);
    await page.getByRole("button", { name: "Compare", exact: true }).click();
    await page.evaluate(async () => {
      const path = "/src/features/studio/copies.ts";
      (await import(/* @vite-ignore */ path)).useCopies.setState({ landing: 1 });
    });
    await expect(compare).toHaveCount(0);
    // A subsequent Party refresh still answers landing 0 in this fixture. It must
    // not revive the comparison or permit either named fix to use the old answer.
    await page.evaluate(async () => {
      const copies = "/src/features/studio/copies.ts";
      await (await import(/* @vite-ignore */ copies)).readCopies();
      const actions = "/src/platform/actions.ts";
      const { executeAction } = await import(/* @vite-ignore */ actions);
      await executeAction("studio.twoHands.compare");
      await executeAction("studio.twoHands.fix", "lip");
      await executeAction("studio.twoHands.fix", "thud");
    });
    await expect(compare).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Compare", exact: true })).toHaveCount(0);
    await expect(card.getByRole("button", { name: /^Ask .* to fix$/ })).toHaveCount(0);
    await expect(page.getByRole("img", { name: "The game", exact: true })).toBeVisible();
    expect((await ipcCalls(page, "engine_copy_give")).length).toBe(0);
    expect((await ipcCalls(page, "agent_prompt")).length).toBe(0);
    await page.screenshot({ path: `${SHOTS}/two-hands-stale-${mode}.png`, animations: "disabled" });
  });

  test(`${mode}: a landing during hand-over prevents the stale fix message`, async ({ workbench: page }) => {
    const card = await openTwoHandsActions(page, mode);
    await page.evaluate(async () => {
      const path = "/src/features/studio/copies.ts";
      const { useCopies } = await import(/* @vite-ignore */ path);
      window.__ipc.handlers.engine_copy_give = () => {
        useCopies.setState({ landing: 1 });
        return null;
      };
    });
    await more(page);
    await page.getByRole("button", { name: "Ask Ana to fix", exact: true }).click();
    await expect(card.getByRole("alert")).toHaveText("The two changes moved on. Test them together again.");
    await expect(card.getByRole("button", { name: /^Ask .* to fix$/ })).toHaveCount(0);
    expect((await ipcCalls(page, "engine_copy_give")).length).toBeGreaterThanOrEqual(1);
    expect((await ipcCalls(page, "agent_prompt")).length).toBe(0);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/two-hands-stale-fix-${mode}.png`, animations: "disabled" });
  });

  test(`${mode}: each named fix uses Party hand-over and the existing sender, while a busy hand says why`, async ({
    workbench: page,
  }) => {
    await openTwoHandsActions(page, mode);
    const setBusy = (status: string) =>
      page.evaluate(async (status) => {
        const path = "/src/features/agents/store.ts";
        const { useAgents } = await import(/* @vite-ignore */ path);
        const tasks = new Map(useAgents.getState().tasks);
        tasks.set("a", { ...(tasks.get("a") as object), status });
        useAgents.setState({ tasks });
      }, status);
    await setBusy("running");
    await more(page);
    const ana = page.getByRole("button", { name: "Ask Ana to fix", exact: true });
    await expect(ana).toBeDisabled();
    await expect(ana).toHaveAttribute("title", "Ana is mid-turn.");
    await expect(page.getByRole("button", { name: "Ask Bo to fix", exact: true })).toBeEnabled();
    await testLineSettled(page);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/two-hands-busy-${mode}.png`, animations: "disabled" });
    await setBusy("ready");
    for (const [who, task, copy] of [
      ["Ana", "a", "lip"],
      ["Bo", "b", "thud"],
    ]) {
      await more(page);
      await page.getByRole("button", { name: `Ask ${who} to fix`, exact: true }).click();
      await expect
        .poll(() =>
          ipcCalls(page, "engine_copy_give").then((c) => c.filter((a) => a.copy === copy && a.task === task).length),
        )
        .toBeGreaterThanOrEqual(1);
      await expect
        .poll(() => ipcCalls(page, "agent_prompt").then((c) => c.filter((a) => a.task === task).length))
        .toBeGreaterThanOrEqual(1);
      const sent = (await ipcCalls(page, "agent_prompt")).find((a) => a.task === task)!;
      expect(sent.now).toBe(false);
      expect((sent.prompt as { text: string }).text).toBe(
        [
          `${who}, fix these two changes so they pass together.`,
          "Ana: A lip on the ledge, 4 px",
          "Bo: The hero falls faster by the ledge",
          "Together: at step 76 player.Player.vy is 586.0 and was 590.0",
          "Last written by script demo.luau:52 in move, called from demo.luau:71 in step",
        ].join("\n"),
      );
    }
    await more(page);
    await expect(ana).toBeDisabled();
    await expect(page.getByRole("button", { name: "Ask Bo to fix", exact: true })).toBeDisabled();
    await page.screenshot({ path: `${SHOTS}/two-hands-fix-${mode}.png`, animations: "disabled" });
  });
}

for (const mode of ["dark", "light"] as const) {
  test(`${mode}: r289 Compare shows each change's observed values and sends them in the fix note`, async ({
    workbench: page,
  }) => {
    await openTwoHandsActions(page, mode, r289);
    await more(page);
    await page.getByRole("button", { name: "Compare", exact: true }).click();
    const compare = page.getByRole("region", { name: "Compare", exact: true });
    await expect(compare).toContainText("First difference at step 76");
    for (const [label, value, line] of [
      ["Ana's alone", "590", "51"],
      ["Bo's alone", "590", "52"],
      ["Together", "586", "52"],
    ]) {
      const column = compare.getByRole("region", { name: label, exact: true });
      await expect(column.locator("[data-differing-value] mark")).toHaveText(value!);
      const colour = await column.evaluate((el, failing) => {
        const probe = document.createElement("span");
        probe.style.color = failing ? "var(--red)" : "var(--ink)";
        el.append(probe);
        const colour = getComputedStyle(probe).color;
        probe.remove();
        return colour;
      }, label === "Together");
      await expect(column.locator("[data-differing-value] mark")).toHaveCSS("color", colour);
      await expect(column.getByLabel("Value history", { exact: true })).toHaveCount(0);
      await expect(column).toContainText(`Last written by demo.luau:${line}`);
    }
    await expect(page.getByRole("img", { name: "Value history", exact: true }).locator("polyline")).toHaveCount(3);
    await expect(compare).not.toContainText("Value at the differing step not known.");
    await expect(compare).not.toContainText("Pictures and value history");
    await expect(compare).toContainText("Pictures for these test runs are not known.");
    await expect(compare.locator("img, canvas, svg")).toHaveCount(0);
    await testLineSettled(page);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/two-hands-r289-compare-${mode}.png`, animations: "disabled" });
    await compare.getByRole("button", { name: "Close", exact: true }).click();
    await more(page);
    await page.getByRole("button", { name: "Ask Ana to fix", exact: true }).click();
    await expect.poll(() => ipcCalls(page, "agent_prompt").then((calls) => calls.length)).toBe(1);
    const note = ((await ipcCalls(page, "agent_prompt"))[0]!.prompt as { text: string }).text;
    expect(note).toContain("Ana's alone: player.Player.vy = 590 at step 76");
    expect(note).toContain("Bo's alone: player.Player.vy = 590 at step 76");
    expect(note).toContain("Together: player.Player.vy = 586 at step 76");
    expect(note).toContain("Last written by demo.luau:51 (move), called from demo.luau:70");
    expect(note).toContain("Last written by demo.luau:52 (move), called from demo.luau:71");
    expect((await ipcCalls(page, "engine_copy_land")).length).toBe(0);
    await page.screenshot({ path: `${SHOTS}/two-hands-r289-fix-${mode}.png`, animations: "disabled" });
  });
}

/** The three ways stay on the card; additional actions are in its overflow. */
async function more(page: Page) {
  const button = page.getByRole("button", { name: "More ways for two hands", exact: true });
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
}
