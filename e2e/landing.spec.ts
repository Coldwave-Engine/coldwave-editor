/**
 * The dock's Landing tab and the landing card (agents frame 7), on the engine's own answers
 * (r289, `copiesFixture.ts`): the change landing now with its first stage under way, what landed
 * and was held today with the seven cells of each test, who landed it or why it was held, and Undo
 * on the last that stands; the card at the right pane's top for the picked agent's landing. The
 * line that orders the copies and runs by itself is not drawn: each copy lands when it is landed.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { RECORDED_AT, stubCopies } from "./copiesFixture";
import { stubHands } from "./handsFixture";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

/** A synthetic diff for cut-line coverage, separate from the pin's real recording. */
const ask = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/studio/copy-diff-ask.json"), "utf8"),
) as { landing: unknown };
const landingAnswer = ask.landing;

const SHOTS = process.env.LANDING_SHOTS;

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

async function openGame(page: Page) {
  await page.clock.setFixedTime(new Date((RECORDED_AT + 3600) * 1000));
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await stubHands(page, [
    { hand: 1, who: "agent-a", kind: "agent", tag: "agent-a" },
    { hand: 2, who: "agent-b", kind: "agent", tag: "agent-b" },
    { hand: 3, who: "agent-c", kind: "agent", tag: "agent-c" },
  ]);
  await stubCopies(page);
  await page.evaluate(async () => {
    const path = "/src/features/studio/party.ts";
    (await import(/* @vite-ignore */ path)).showParty();
  });
}

/** Holds the engine's next landing (that one only) until the function given back is called: the change is seen landing. */
async function holdLanding(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const land = h.engine_copy_land!;
    h.engine_copy_land = async (args: Record<string, unknown>) => {
      h.engine_copy_land = land;
      await new Promise<void>((go) => (window.__landingGo = go));
      return land(args);
    };
  });
  return () => page.evaluate(() => window.__landingGo?.());
}

const copyRow = (page: Page, name: string) => page.getByTestId("copies").locator(`[data-copy="${name}"]`);
const cells = (row: ReturnType<Page["locator"]>) => row.locator("[data-cells]");

test("the Landing tab shows the change landing now, then what landed and was held today, each with its seven cells", async ({
  workbench: page,
}) => {
  await openGame(page);
  // The tab is first in the dock line, with the copies whose change has not landed.
  const tab = page.getByTestId("landing-tab");
  await expect(tab).toHaveText("Landing 3");
  const tabs = await page
    .locator("[data-dock-end]")
    .evaluate((end) =>
      [...end.parentElement!.querySelectorAll("button")].map((b) => b.textContent?.trim()).slice(0, 2),
    );
  expect(tabs).toEqual(["Landing 3", "Output"]);
  await tab.click();
  const panel = page.getByTestId("studio-landing");
  await expect(panel).toBeVisible();
  await expect(page.getByTestId("landing-count")).toHaveText("r 0 · 0 today");
  await expect(page.getByTestId("landing-quiet")).toHaveText("Each copy lands when you land it.");
  await expect(panel).toContainText("Nothing yet.");
  await expect(panel).not.toContainText(/in line|queue/i);

  // Landing: its row says so in green, the first stage under way, the rest not run.
  const go = await holdLanding(page);
  await copyRow(page, "lip").getByRole("button", { name: "Land" }).click();
  const now = panel.locator('[data-row="now"]');
  await expect(now).toContainText("Landing");
  await expect(now).toContainText("agent-a");
  await expect(now).toContainText("A wider last note");
  await expect(now).toContainText("demo.toml:45 +1 −1");
  await expect(cells(now)).toHaveAttribute("data-cells", "run none none none none none none");
  // Under way, as the frame's: a green ring with a ring of half green inside it, not filled; the rest an outline.
  const look = (i: number) =>
    now
      .locator("[data-cells] i")
      .nth(i)
      .evaluate((el) => {
        const css = getComputedStyle(el);
        return [css.borderTopWidth, css.borderTopColor, css.outlineWidth, css.outlineOffset, css.backgroundColor];
      });
  const green = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--grn)";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(await look(0)).toEqual(["1px", green, "1px", "-2px", "rgba(0, 0, 0, 0)"]);
  expect((await look(1))[0]).toBe("1px");
  await expect(page.getByTestId("landing-quiet")).toHaveCount(0);
  await shots(page, "landing-now");
  await go();

  // The recording has six passed, Within budget empty, who kept it, and Undo.
  const first = panel.locator('[data-entry="1"]');
  await expect(first).toHaveAttribute("data-verdict", "landed");
  await expect(cells(first)).toHaveAttribute("data-cells", "ok ok ok ok ok ok none");
  await expect(first.locator("i").first()).toHaveAttribute("title", "Loads: the change loads");
  await expect(first.locator("i").last()).toHaveAttribute("title", "Within budget: no budget to hold it to");
  await expect(first).toContainText("landed: you kept it");
  // Its files with the lines added and taken out, as the copy listed them before it landed.
  await expect(first).toContainText("demo.toml:45 +1 −1");
  await expect(first.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(page.getByTestId("landing-count")).toHaveText("r 1 · 1 today");
  await expect(tab).toHaveText("Landing 2");

  // Held on top of it: the log keeps the stages up to the failure, shown in red.
  await copyRow(page, "paint").getByRole("button", { name: "Land" }).click();
  const second = panel.locator('[data-entry="2"]');
  await expect(second).toHaveAttribute("data-verdict", "held");
  await expect(cells(second)).toHaveAttribute("data-cells", "ok no none none none none none");
  await expect(second).toContainText("demo.toml:15 +1 −1");
  await expect(second.locator("i").nth(1)).toHaveAttribute("title", /^Plays the recording: at step 0 note_5\.Rect\.w/);
  const end = second.locator("[data-state]").last();
  await expect(end).toHaveText("held: note_5.Rect.w is 16.0 with landing 1 under it, 14.0 alone");
  const red = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--red)";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(await end.evaluate((el) => getComputedStyle(el).color)).toBe(red);
  // Newest first; Undo only on the last landing that stands.
  expect(
    await panel.locator("[data-entry]").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-entry"))),
  ).toEqual(["2", "1"]);
  await expect(second.getByRole("button", { name: "Undo" })).toHaveCount(0);

  // Lines changed on both sides: refused, nothing logged.
  await copyRow(page, "wider").getByRole("button", { name: "Land" }).click();
  await expect(copyRow(page, "wider").getByRole("status")).toContainText("Not landed");
  await expect(panel.locator("[data-entry]")).toHaveCount(2);

  // Measured against frame 7: the head 22, rows of 24, the columns, the cells, the word's right edge.
  const box = (await panel.boundingBox())!;
  const head = (await panel.locator("div").first().boundingBox())!;
  expect(Math.round(head.height)).toBe(22);
  const row = (await first.boundingBox())!;
  expect(Math.round(row.height)).toBe(24);
  const above = (await second.boundingBox())!;
  expect(Math.round(row.y - above.y)).toBe(24);
  const cell = (await first.locator("i").first().boundingBox())!;
  // The frame's panel is 852 wide at 249, its first cell at 806 and 8 square, 3 apart.
  expect([Math.round(box.width), Math.round(cell.x - box.x), Math.round(cell.width)]).toEqual([852, 557, 8]);
  const next = (await first.locator("i").nth(1).boundingBox())!;
  expect(Math.round(next.x - cell.x)).toBe(11);
  const words = (await first.locator("[data-state]").last().boundingBox())!;
  expect(Math.round(box.x + box.width - (words.x + words.width))).toBe(10);
  // Nothing in a row is cut but the held sentence, whose whole is its title.
  const cut = await panel.evaluate((el) =>
    [...el.querySelectorAll("[data-entry] > *, [data-entry] [data-state] > span, [data-row] > *, div > b")]
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.textContent),
  );
  expect(cut).toEqual(["held: note_5.Rect.w is 16.0 with landing 1 under it, 14.0 alone"]);
  await expect(second).toHaveAttribute("title", /^Not landed: on top of landing 1/);
  await shots(page, "landing");

  // Undo takes the landing back: the entry says so, and no Undo is left.
  await first.getByRole("button", { name: "Undo" }).click();
  await expect(first).toHaveAttribute("data-verdict", "undone");
  await expect(first).toContainText("taken back");
  await expect(first.getByRole("button", { name: "Undo" })).toHaveCount(0);
  expect((await page.evaluate(() => window.__copies.asked)).map((a) => a.method)).toEqual([
    "copy.land",
    "copy.land",
    "copy.land",
    "project.undo",
  ]);
});

test("the landing card stands at the right pane's top for the picked agent's landing: its stages, what came of it, what to do", async ({
  workbench: page,
}) => {
  await openGame(page);
  const agent = (who: string) => page.getByRole("option").filter({ hasText: who });
  // An agent whose copy has not landed keeps its own card.
  await agent("agent-a").click();
  await expect(page.getByTestId("landing-card")).toHaveCount(0);

  // Landing now: the state in green, the first stage under way, what it said it changes.
  const go = await holdLanding(page);
  await copyRow(page, "lip").getByRole("button", { name: "Land" }).click();
  const card = page.getByTestId("landing-card");
  await expect(card).toBeVisible();
  await expect(card.locator("div").first()).toHaveText(/agent-a\s*A wider last note\s*Landing/);
  await expect(card.locator("[data-stage]")).toHaveCount(7);
  await expect(card.locator('[data-stage="loads"]')).toHaveAttribute("data-state", "run");
  await expect(card).toContainText(
    "It said it changes Rect; the run is held to everything else, checkpoint by checkpoint.",
  );
  // The pin answers the copy's own lines even while the landing is under way.
  await expect(page.getByTestId("landing-lines")).toContainText("w = 16");
  await expect(page.getByTestId("landing-lines-wait")).toHaveCount(0);
  await go();

  // Landed: every stage with the engine's line, the sentence true of the other copies, Take it back.
  await expect(card.locator("div").first()).toContainText("Landed");
  const stages = card.locator("[data-stage]");
  await expect(stages.nth(0)).toHaveText("Loadsthe change loads");
  await expect(stages.nth(1)).toHaveText("Plays the recording360 steps, none failed");
  await expect(stages.nth(5)).toHaveText("Saved testsno saved test of the game");
  await expect(stages.nth(5)).toHaveAttribute("data-state", "ok");
  await expect(stages.nth(6)).toHaveAttribute("data-state", "none");
  await expect(stages.nth(6)).toHaveText("Within budget");
  await expect(card).toContainText("Landed. Each other copy plays it once it is put on what has landed.");
  // Measured against frame 7: the head 32, a stage a row of 24, the name after a sign of 16.
  const headBox = (await card.locator("div").first().boundingBox())!;
  expect(Math.round(headBox.height)).toBe(32);
  const [a, b] = [(await stages.nth(0).boundingBox())!, (await stages.nth(1).boundingBox())!];
  expect([Math.round(a.height), Math.round(b.y - a.y)]).toEqual([24, 24]);
  const name = (await stages.nth(0).locator("b").boundingBox())!;
  expect(Math.round(name.x - a.x)).toBe(12 + 16 + 6);
  await shots(page, "landing-card");

  // Held: the stage that failed in red with its line; the engine's sentence; Land again.
  await copyRow(page, "paint").getByRole("button", { name: "Land" }).click();
  await agent("agent-b").click();
  await expect(card.locator("div").first()).toContainText("Held");
  await expect(card.locator('[data-stage="plays"]')).toHaveAttribute("data-state", "no");
  await expect(card.locator('[data-stage="said"]')).toHaveAttribute("data-state", "none");
  await expect(card).toContainText("Held: note_5.Rect.w is 16.0 with landing 1 under it, 14.0 alone.");
  await expect(card).not.toContainText(/copy\.|E04/);
  await card.getByRole("button", { name: "Why" }).click();
  await expect(card).toContainText("Not landed: on top of landing 1");
  await card.getByRole("button", { name: "Why" }).click();
  await expect(card.getByRole("button", { name: "Land again" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Take it back" })).toHaveCount(0);
  await shots(page, "landing-card-held");

  // Back on agent-a: Take it back is one undo of the engine's.
  await agent("agent-a").click();
  await card.getByRole("button", { name: "Take it back" }).click();
  await expect(card.locator("div").first()).toContainText("Taken back");
  await expect(card).toContainText("Taken back: every file it wrote is as it was before.");
});

test("the card draws the change's lines from copy.diff's answer, as frame 7 draws them, including a cut line", async ({
  workbench: page,
}) => {
  await openGame(page);
  // A synthetic long line tests truncation; the default stub already answers r251's real diff.
  await page.evaluate((answer) => {
    const h = window.__ipc.handlers;
    h.engine_copy_diff = ({ copy, landing }: Record<string, unknown>) => {
      window.__copies.asked.push({ method: "copy.diff", copy, landing });
      return answer;
    };
  }, landingAnswer);
  await page.getByRole("option").filter({ hasText: "agent-a" }).click();
  await copyRow(page, "lip").getByRole("button", { name: "Land" }).click();
  const lines = page.getByTestId("landing-lines");
  const rows = lines.locator("[data-op]");
  await expect(rows).toHaveCount(3);
  // A landing's lines are asked of the landing, never of the copy that has moved on since.
  const asked = (await page.evaluate(() => window.__copies.asked)).filter((a) => a.method === "copy.diff");
  expect(asked.at(-1)).toEqual({ method: "copy.diff", copy: null, landing: 1 });
  expect(await rows.evaluateAll((all) => all.map((r) => r.getAttribute("data-op")))).toEqual(["del", "add", "add"]);
  expect(await rows.locator("i").allTextContents()).toEqual(["14", "14", "15"]);
  expect(await rows.locator("u").allTextContents()).toEqual(["−", "+", "+"]);
  await expect(rows.nth(0).locator("span")).toHaveText('set(ball, "Transform", "x", x + state.vx * dt)');
  // A line the engine cut short ends in its mark, quiet, the reason its title.
  await expect(rows.nth(2).locator("b")).toHaveText("…");
  await expect(rows.nth(2).locator("b")).toHaveAttribute("title", "The engine cut this line short.");
  await expect(rows.nth(1).locator("b")).toHaveCount(0);
  await expect(page.getByTestId("landing-lines-wait")).toHaveCount(0);
  // Measured against frame 7: 10 in from the card, the number 22 and the sign 14 after a pad of
  // 4, lines of 15, a line too long wrapped under its own text.
  const card = (await page.getByTestId("landing-card").boundingBox())!;
  const first = (await rows.nth(0).boundingBox())!;
  const text = (await rows.nth(0).locator("span").boundingBox())!;
  expect([Math.round(first.x - card.x), Math.round(text.x - first.x)]).toEqual([10, 4 + 22 + 14]);
  const one = (await rows.nth(1).boundingBox())!;
  expect(Math.round(one.height) % 15).toBe(0);
  const last = (await rows.nth(2).boundingBox())!;
  expect(last.height).toBeGreaterThanOrEqual(30);
  const look = (i: number) =>
    rows.nth(i).evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  expect(await look(0)).not.toEqual(await look(1));
  await shots(page, "landing-card-lines");

  // Taken back since: the lines stay, said to be taken back.
  const answerWith = async (answer: unknown) => {
    await page.evaluate(async (answer) => {
      window.__ipc.handlers.engine_copy_diff = () => {
        if (typeof answer === "string") throw { kind: "invalid", message: answer, detail: null };
        return answer;
      };
      const path = "/src/features/studio/copies.ts";
      (await import(/* @vite-ignore */ path)).useCopies.setState({ diffs: {} });
    }, answer);
  };
  await answerWith({ ...(landingAnswer as object), undone: true });
  await expect(lines).toContainText("Taken back since: these are the lines it wrote.");
  // Not kept any more (E0551) is the engine's refusal, not an engine without lines.
  await answerWith("E0551: copy.diff of landing 1: its kept texts are gone.");
  await expect(page.getByTestId("landing-lines-gone")).toHaveText("Its lines are not kept any more.");
  await expect(page.getByTestId("landing-lines-gone")).toHaveAttribute("title", /^E0551: copy\.diff of landing 1/);
  await expect(page.getByTestId("landing-lines-wait")).toHaveCount(0);
});

test("r289 shows all six recorded stages in the panel and card, including saved tests", async ({ workbench: page }) => {
  await openGame(page);
  await page.getByRole("option").filter({ hasText: "agent-a" }).click();
  await copyRow(page, "lip").getByRole("button", { name: "Land" }).click();
  const panel = page.getByTestId("studio-landing");
  await page.getByTestId("landing-tab").click();
  const entry = panel.locator('[data-entry="1"]');
  await expect(cells(entry)).toHaveAttribute("data-cells", "ok ok ok ok ok ok none");
  await expect(entry.locator("i").nth(5)).toHaveAttribute("title", "Saved tests: no saved test of the game");
  const card = page.getByTestId("landing-card");
  expect(
    await card.locator("[data-stage]").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-stage"))),
  ).toEqual(["loads", "plays", "said", "pictures", "put_back", "tests", "budget"]);
  await expect(card.locator('[data-stage="tests"]')).toHaveAttribute("data-state", "ok");
  await expect(card.locator('[data-stage="tests"]')).toHaveText("Saved testsno saved test of the game");
  await expect(page.getByTestId("landing-lines")).toContainText("w = 16");
  await shots(page, "landing-r289");
});

test("an older engine without copy.diff keeps the explanation instead of invented lines", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    window.__ipc.handlers.engine_copy_diff = () => null;
  });
  await page.getByRole("option").filter({ hasText: "agent-a" }).click();
  await copyRow(page, "lip").getByRole("button", { name: "Land" }).click();
  await expect(page.getByTestId("landing-lines-wait")).toHaveText(
    "The lines it changed show here once the engine gives them.",
  );
  await expect(page.getByTestId("landing-lines")).toHaveCount(0);
});

test("a game with no copy and nothing landed has no Landing tab", async ({ workbench: page }) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await expect(page.getByText("Output", { exact: true })).toBeVisible();
  await expect(page.getByTestId("landing-tab")).toHaveCount(0);
});

declare global {
  interface Window {
    __landingGo?: () => void;
  }
}
