import { studioPicturesReady } from "./steadyFixture";
/** An agent at work, seen: its name on the thing it holds, its lane and playhead on the timeline. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import { stubConversation, stubHands } from "./handsFixture";

const SHOTS = process.env.STUDIO_SHOTS;
const FRAME = { width: 1442, height: 862 };

async function openGame(page: Page) {
  await page.setViewportSize(FRAME);
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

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
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');

test("an agent at work is seen: its name on the thing it holds, its lane and playhead beside yours", async ({
  workbench: page,
}) => {
  await openGame(page);
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubHands(
    page,
    [
      { hand: 1, who: "You", kind: "person", tag: null },
      { hand: 2, who: "Claude", kind: "agent", tag: "t1" },
    ],
    [
      { hand: 1, what: "world.set", name: "player", line: null, step: 132, n: 1 },
      { hand: 2, what: "world.set", name: "platform", line: null, step: 300, n: 3 },
      { hand: 2, what: "script.reload", name: "demo.luau", line: 14, step: 384, n: 4 },
      { hand: 2, what: "world.set", name: "walker", line: null, step: 504, n: 6 },
    ],
    { hand: 2, step: 504, what: "game.step", n: 5 },
  );
  await stubConversation(page, {
    id: "t1",
    asked: "Keep the walker inside, and make the platform something the player can push.",
    status: "running",
    steps: [
      { title: "Played the run to where the walker leaves", status: "completed" },
      { title: "Changed demo.luau: it turns at the edge", status: "completed", at: "demo.luau" },
      { title: "Giving walker a moving body", status: "running", at: "demo.toml" },
    ],
  });
  // A lane a hand under the timeline's own: yours with its count, the agent's with its eye.
  const yours = page.getByRole("group", { name: "Your changes" });
  const claude = page.getByRole("group", { name: "Claude's changes" });
  await expect(yours).toContainText("You");
  await expect(yours).toContainText("1 edit");
  const rows = await page.locator("[data-row]").evaluateAll((all) => all.map((r) => r.getAttribute("data-row")));
  expect(rows.slice(-3)).toEqual(["cost", "hand", "hand"]);
  expect(Math.round((await claude.boundingBox())!.height)).toBe(26);
  // Its name in its colour, the frame's 500 weight; yours in ink.
  const name = claude.getByRole("button", { name: "Claude", exact: true });
  const blue = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = "var(--blu)";
    const said = getComputedStyle(probe).color;
    probe.remove();
    return said;
  });
  expect(await name.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).fontWeight])).toEqual([
    blue,
    "500",
  ]);
  // A mark a change, at its step and named as the engine names it; the one it is on now is open.
  const marks = claude.locator("button[data-step]");
  await expect(marks).toHaveCount(3);
  await expect(marks.nth(1)).toHaveAttribute("title", "0:06.4 · demo.luau:14");
  await expect(marks.nth(1)).toContainText("demo.luau:14");
  await expect(marks.nth(2)).toContainText("walker");
  await expect(marks.nth(2)).toHaveAttribute("data-at-work", "true");
  await expect(yours.locator("button[data-step]")).toHaveAttribute("title", "0:02.2 · player");
  // Its own playhead stands where the engine last saw it act, from the ruler down to its lane.
  const head = claude.locator("[data-hand-head]");
  await expect(head).toHaveAttribute("data-hand-head", "504");
  await expect(head).toHaveAttribute("title", "Claude is at 0:08.4");
  const [line, lane, ruler] = [
    (await head.boundingBox())!,
    (await claude.boundingBox())!,
    (await page.locator('[data-row="time"]').boundingBox())!,
  ];
  expect(Math.abs(line.y + line.height - (lane.y + lane.height))).toBeLessThanOrEqual(1.5);
  expect(line.y).toBeLessThan(ruler.y + ruler.height);
  const markAt = (await marks.nth(2).boundingBox())!;
  expect(Math.abs(markAt.x + markAt.width / 2 - line.x)).toBeLessThanOrEqual(1.5);

  // In the picture: its name on the thing its hand is on, filled while it works, and quiet
  // corners on what it changed before; in the tree, its name at that thing's row.
  const stage = page.locator("[data-stage]");
  const tag = stage.locator('[data-hand-tag="e8.0"]');
  await expect(tag).toHaveText("Claude · walker");
  expect(await tag.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(143, 183, 255)");
  const [tagAt, onAt] = [(await tag.boundingBox())!, (await stage.locator('[data-hand-on="e8.0"]').boundingBox())!];
  expect(Math.round(onAt.y - (tagAt.y + tagAt.height))).toBeGreaterThanOrEqual(2);
  expect(Math.round(onAt.y - (tagAt.y + tagAt.height))).toBeLessThanOrEqual(4);
  await expect(stage.locator('[data-hand-earlier="e2.0"]')).toBeVisible();
  const row = page.locator('[data-thing="e8.0"]');
  await expect(row).toContainText("Claude");
  expect(await row.locator("[data-hand-row]").evaluate((el) => getComputedStyle(el).color)).toBe(blue);
  await shots(page, "a1-working");

  // The eye on its lane: the picture goes where its hand is.
  const eye = claude.getByRole("button", { name: "Follow Claude" });
  await expect(eye).toHaveAttribute("aria-pressed", "false");
  const before = (await stage.locator('[data-hand-on="e8.0"]').boundingBox())!;
  await eye.focus();
  await page.keyboard.press("Enter");
  await expect(eye).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => (await stage.locator('[data-hand-on="e8.0"]').boundingBox())!.width)
    .toBeGreaterThan(before.width * 1.5);
  await eye.click();
  await expect(eye).toHaveAttribute("aria-pressed", "false");

  // Its turn over, the tag is outlined: what it changed, no longer what it is on.
  await page.evaluate(async () => {
    const path = "/src/features/agents/store.ts";
    const store = await import(/* @vite-ignore */ path);
    store.useAgents.setState((s: { tasks: Map<string, { status: string }> }) => ({
      tasks: new Map([...s.tasks].map(([id, t]) => [id, { ...t, status: "ready" }])),
    }));
  });
  await expect(tag).toHaveAttribute("data-mark", "changed");
  expect(await tag.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(18, 21, 27)");
  await expect(marks.nth(2)).not.toHaveAttribute("data-at-work", "true");
  // And its lane says how much it changed, where the eye was.
  await expect(claude).toContainText("3 edits");
  await expect(eye).toHaveCount(0);
  await expect(head).toHaveCount(0);
  await shots(page, "a1-done");
  // A press on a mark goes to its step in the run played, by the keyboard too.
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(240));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await yours.locator("button[data-step]").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "132");
});

test("with only you in the game the timeline has no hands' lanes, and an older engine draws none", async ({
  workbench: page,
}) => {
  await openGame(page);
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubHands(
    page,
    [{ hand: 1, who: "You", kind: "person", tag: null }],
    [{ hand: 1, what: "world.set", name: "player", line: null, step: 132, n: 1 }],
  );
  await page.evaluate(async () => {
    const path = "/src/features/studio/party.ts";
    await (await import(/* @vite-ignore */ path)).readHands();
  });
  await expect(page.locator('[data-row="cost"]')).toBeVisible();
  await expect(page.locator('[data-row="hand"]')).toHaveCount(0);
});

test("Party's picked agent has its card in the right pane: the game where it is, and the way to its conversation", async ({
  workbench: page,
}) => {
  await openGame(page);
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubHands(
    page,
    [
      { hand: 1, who: "You", kind: "person", tag: null },
      {
        hand: 2,
        // The name the editor gave its conversation's hand (frost mcp --who).
        who: "Frost",
        kind: "agent",
        tag: "t1",
        last_write: { entity: "walker", component: "Transform", field: "x", step: 504 },
      },
    ],
    [
      { hand: 2, what: "script.reload", name: "demo.luau", line: 14, step: 384, n: 4 },
      { hand: 2, what: "world.set", name: "walker", line: null, step: 504, n: 6 },
    ],
    { hand: 2, step: 504, what: "game.step", n: 5 },
  );
  await stubConversation(page, {
    id: "t1",
    asked: "Keep the walker inside.",
    status: "running",
    steps: [{ title: "Giving walker a moving body", status: "running", at: "demo.toml" }],
    agoMs: 64_000,
  });
  // Party's one door is the left column (agents frame 6): the right pane's Party tab and its
  // rows, which this test held to agents frame 4, are gone. What only they had, the game where
  // the hand is and the way to its conversation, is the picked agent's card in the right pane.
  await conversation(page).locator("header").getByRole("button", { name: "Everyone working on this game" }).click();
  const party = page.getByRole("listbox", { name: "Everyone on this game" });
  const claude = party.getByRole("group", { name: "Agents" }).getByRole("option");
  await expect(claude).toHaveCount(1);
  await expect(claude).toContainText("Keep the walker inside.");
  const ink = (name: string) =>
    page.evaluate((name) => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = `var(${name})`;
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }, name);
  // Picked by the keyboard: its card, with the game where it is, its name on the thing as in the picture.
  await claude.focus();
  await page.keyboard.press("Enter");
  await expect(claude).toHaveAttribute("aria-selected", "true");
  const card = page.getByRole("region", { name: "Frost, picked in Party" });
  const peek = card.getByRole("img", { name: "The game where Frost is: walker" });
  await expect(peek).toBeVisible();
  await expect(peek).toContainText("Frost · walker");
  await expect
    .poll(() =>
      peek.locator("canvas").evaluate((el: HTMLCanvasElement) => {
        const data = el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data;
        return data.some((v, i) => i % 4 !== 3 && v > 40);
      }),
    )
    .toBe(true);
  await expect(card.getByLabel("What is known of Frost")).toContainText("walker.Transform.x at step 504");
  // The way to its conversation is a quiet link in mono, as the frame's (.vxa-go).
  const go = card.getByLabel("What is known of Frost").getByRole("button", { name: "Open its conversation" });
  expect(
    await go.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.fontSize, style.lineHeight, style.color, style.textDecorationLine, style.borderTopWidth];
    }),
  ).toEqual(["10.5px", "14px", await ink("--ink3"), "underline", "0px"]);
  await expect(page.getByText("This view could not be displayed")).toHaveCount(0);
  await shots(page, "a4-party");
});

test("a lane's name stands whole at 1442: a hand's name of 13 letters, a longer one cut with all of it in its title", async ({
  workbench: page,
}) => {
  await openGame(page);
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubHands(
    page,
    [
      { hand: 1, who: "You", kind: "person", tag: null },
      { hand: 2, who: "agent-a", kind: "agent", tag: null },
      { hand: 3, who: "Claude Sonnet", kind: "agent", tag: null },
      { hand: 4, who: "A hand with a very long name", kind: "agent", tag: null },
    ],
    [{ hand: 3, what: "world.set", name: "player", line: null, step: 132, n: 1 }],
  );
  await page.evaluate(async () => {
    const path = "/src/features/studio/party.ts";
    await (await import(/* @vite-ignore */ path)).readHands();
  });
  await expect(page.locator('[data-row="hand"]')).toHaveCount(4);
  const names = await page.locator('[data-row="hand"] [data-name]').evaluateAll((all) =>
    all.map((el) => ({
      name: el.getAttribute("data-name"),
      whole: el.scrollWidth <= el.clientWidth,
      title: el.getAttribute("title"),
    })),
  );
  expect(names.map((n) => [n.name, n.whole])).toEqual([
    ["You", true],
    ["agent-a", true],
    ["Claude Sonnet", true],
    ["A hand with a very long name", false],
  ]);
  // Every name is whole in its title; a lane with no change says nothing more beside its name.
  expect(names.every((n) => n.title === n.name)).toBe(true);
  await expect(page.locator('[data-hand="2"]')).not.toContainText("edit");
  await expect(page.locator('[data-hand="3"]')).toContainText("1 edit");
  await shots(page, "lanes-names");
});
