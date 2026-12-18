/**
 * Party's Copies group and the line, on the engine's own answers (r289, `copiesFixture.ts`):
 * each agent's copy with its hand, what it is about, where it stands, what it changed with line
 * counts, what it said, its last test and how far behind it is; Test, Land, Rebase and Drop,
 * each saying the engine's answer in its words (a held landing with the step and both values,
 * a clash naming the file and its lines); and the line, now the dock's Landing tab (landing.spec.ts
 * holds its cells and measures), with Undo on a landing that stands.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { RECORDED_AT, stubCopies } from "./copiesFixture";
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

async function openParty(page: Page) {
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
  // The line is the dock's Landing tab.
  await page.getByTestId("landing-tab").click();
}

/** A copy's row, by its hand (the hand of the copy named in `data-copy`). */
const COPIES: Record<string, string> = { "agent-a": "lip", "agent-b": "paint", "agent-c": "wider" };
const copyOf = (page: Page, who: string) => page.locator(`[data-copy="${COPIES[who]}"]`);

/** No code, command name, undo command or path is what a person reads in the group or the line. */
async function inProductWords(page: Page) {
  for (const id of ["copies", "studio-landing"]) {
    const text = (await page.getByTestId(id).textContent()) ?? "";
    expect(text, id).not.toMatch(/E04|copy\.|project\.undo|(^|\s)\//);
  }
}

/** Nothing in the right pane's Copies group or the line is cut at 1442 by 862. */
async function nothingCut(page: Page) {
  const cut = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '[data-testid="copies"] *, [data-testid="studio-landing"] [data-entry] > :not([data-cells]):not([data-state])',
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible")
      .map((el) => `${el.className}: ${el.textContent}`),
  );
  expect(cut).toEqual([]);
}

test("Party lists each agent's copy as the engine says it, and lands, holds, refuses and takes back in the product's words", async ({
  workbench: page,
}) => {
  await openParty(page);
  const copies = page.getByTestId("copies");
  await expect(copies.locator("[data-copy]")).toHaveCount(3);
  await expect(page.getByRole("group", { name: "The copy of agent-a" })).toHaveAttribute("data-copy", "lip");
  const lip = copyOf(page, "agent-a");
  // Its hand, what it is about, where its game stands, what it changed, what it said, its test.
  await expect(lip).toContainText("A wider last note");
  await expect(lip).toContainText("its own copy at step 360, from landing 0");
  await expect(lip).toContainText("demo.toml:45 +1 −1");
  await expect(lip.locator("dd").nth(2)).toHaveText("Rect");
  await expect(lip.locator("dd").nth(3)).toHaveText("Passes · differs only where it said: Rect from step 0");
  // The engine's sentence is the fact's title, never its text.
  await expect(lip.locator("dd").nth(3)).toHaveAttribute(
    "title",
    /^differs from the game as served only where it said/,
  );
  await expect(lip.locator("[data-state]").first()).toHaveText("passes");
  // A copy the person has not had tested says so, not a guess.
  const wider = copyOf(page, "agent-c");
  await expect(wider.locator("dd").nth(3)).toHaveText("none yet");
  await expect(page.getByTestId("studio-landing")).toContainText("Nothing yet.");
  await inProductWords(page);
  await nothingCut(page);
  await shots(page, "copies");

  // Land: said on its row; the line has the landing with Undo; the other copy is behind.
  await lip.getByRole("button", { name: "Land" }).click();
  await expect(lip.getByRole("status")).toContainText("Landed · landing 1: demo.toml, game.toml");
  await expect(lip.getByRole("status")).toHaveAttribute("data-state", "landed");
  const line = page.getByTestId("studio-landing");
  const first = line.locator('[data-entry="1"]');
  await expect(first).toContainText("agent-a");
  await expect(first).toContainText("landed: you kept it");
  await expect(first).toContainText("demo.toml:45");
  await expect(first.getByRole("button", { name: "Undo" })).toBeVisible();
  const paint = copyOf(page, "agent-b");
  await expect(paint.locator("[data-state]").first()).toHaveText("behind by 1");
  await expect(paint.getByRole("button", { name: "Rebase" })).toBeVisible();
  const asked = await page.evaluate(() => window.__copies.asked);
  expect(asked[0]).toEqual({ method: "copy.land", copy: "lip", says: ["Rect"] });
  // Party's foot counts the line (agents frame 6): one landed and standing, the first time it asked.
  await expect(page.getByTestId("party-landed")).toHaveText("1 · sent back 0 · held 0");
  await expect(page.getByTestId("party-first")).toHaveText("1 of 1");

  // Held on top of the landing: a calm state, the part and both values; Rebase is on its row.
  await paint.getByRole("button", { name: "Land" }).click();
  const held = paint.getByRole("status");
  await expect(held).toHaveAttribute("data-state", "held");
  await expect(held).toContainText("Held · note_5.Rect.w is 16.0 with landing 1 under it, 14.0 alone");
  const ink = await held.locator("p").evaluate((el) => getComputedStyle(el).color);
  const ink2 = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--ink2)";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(ink).toBe(ink2);
  await expect(paint.getByRole("button", { name: "Rebase" })).toBeVisible();
  // Why opens the engine's own sentence, quiet, three lines at most.
  await held.getByRole("button", { name: "Why" }).click();
  await expect(held).toContainText("It said Rect, and so did a change under it");
  const because = await held
    .locator("p")
    .nth(1)
    .evaluate((el) => ({ size: getComputedStyle(el).fontSize, high: el.clientHeight }));
  expect(because).toEqual({ size: "11.5px", high: 48 });
  await held.getByRole("button", { name: "Why" }).click();
  const second = line.locator('[data-entry="2"]');
  await expect(second).toHaveAttribute("data-verdict", "held");
  await expect(second).toContainText("held: note_5.Rect.w is 16.0");
  await expect(second).toHaveAttribute("title", /note_5\.Rect\.w is 16\.0 and was 14\.0/);
  await expect(page.getByTestId("party-landed")).toHaveText("1 · sent back 0 · held 1");

  // Lines changed on both sides: not landed, naming the file and its line; Rebase is on its row.
  await wider.getByRole("button", { name: "Land" }).click();
  await expect(wider.getByRole("status")).toContainText(
    "Not landed · line 45 of demo.toml changed on both sides since this copy began",
  );
  await wider.getByRole("status").getByRole("button", { name: "Why" }).click();
  await expect(wider.getByRole("status")).toContainText(
    "note_5.Rect.w is 18 (line 45) in this copy and 16 (line 45) in the game as it is now, 14 at the copy's base",
  );
  await wider.getByRole("status").getByRole("button", { name: "Why" }).click();
  await expect(wider.getByRole("button", { name: "Rebase" })).toBeVisible();
  await expect(line.locator("[data-entry]")).toHaveCount(2);
  await inProductWords(page);
  await nothingCut(page);

  // Rebase puts the copy on what has landed: it is behind no more.
  await paint.getByRole("button", { name: "Rebase" }).click();
  await expect(paint.getByRole("status")).toHaveText("Rebased · on landing 1: demo.toml, game.toml merged");
  await expect(paint.getByRole("button", { name: "Rebase" })).toHaveCount(0);
  await shots(page, "copies-line", line);

  // Undo takes the landing back, one undo of the engine's; said on the entry pressed.
  await first.getByRole("button", { name: "Undo" }).click();
  await expect(first).toHaveAttribute("data-verdict", "undone");
  await expect(first).toContainText("taken back");
  await expect(first.getByRole("button", { name: "Undo" })).toHaveCount(0);
  // Taken back, the landing is one sent back: none stands.
  await expect(page.getByTestId("party-landed")).toHaveText("0 · sent back 1 · held 1");
  await expect(page.getByTestId("party-first")).toHaveText("0 of 0");

  // Drop: the copy is gone from the list.
  await wider.getByRole("button", { name: "Drop" }).click();
  await expect(copies.locator("[data-copy]")).toHaveCount(2);
  expect((await page.evaluate(() => window.__copies.asked)).map((a) => a.method)).toEqual([
    "copy.land",
    "copy.land",
    "copy.land",
    "copy.rebase",
    "project.undo",
    "copy.drop",
  ]);
  await inProductWords(page);
});

test("Test asks the engine with what the copy said, and the group and the line read in Chinese", async ({
  workbench: page,
}) => {
  await openParty(page);
  const lip = copyOf(page, "agent-a");
  await lip.getByRole("button", { name: "Test" }).click();
  await expect(lip.getByRole("status")).toContainText("Passes · differs only where it said: Rect from step 0");
  expect(await page.evaluate(() => window.__copies.asked)).toEqual([
    { method: "change.test", copy: "lip", says: ["Rect"], with: [] },
  ]);
  await page.evaluate(async () => {
    const path = "/src/platform/i18n.ts";
    await (await import(/* @vite-ignore */ path)).setLocale("zh");
  });
  await expect(page.getByTestId("copies").locator("b").first()).toHaveText("副本");
  await expect(page.getByTestId("studio-landing").locator("b").first()).toHaveText("落地");
  await expect(lip.getByRole("button", { name: "落地" })).toBeVisible();
  // An answer is said in the language it was asked in.
  await lip.getByRole("button", { name: "测试" }).click();
  await expect(lip.getByRole("status")).toContainText("通过 · 只在声明处不同：Rect，自第 0 步");
  await expect(lip.getByRole("status").getByRole("button", { name: "原因" })).toBeVisible();
});

test("a game with no copy and nothing landed draws no Copies group: Party is as it was", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await stubHands(page, [{ hand: 1, who: "agent-a", kind: "agent", tag: "agent-a" }]);
  await page.evaluate(async () => {
    const path = "/src/features/studio/party.ts";
    (await import(/* @vite-ignore */ path)).showParty();
  });
  await expect(page.getByRole("listbox", { name: "Everyone on this game" })).toBeVisible();
  await expect(page.getByTestId("copies")).toHaveCount(0);
  await expect(page.getByTestId("landing-tab")).toHaveCount(0);
});
