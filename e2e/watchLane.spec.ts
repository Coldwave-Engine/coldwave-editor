/**
 * A value watched over the whole run (time frame 2): its lane is 124 high where Input was,
 * read from the engine's series to the rail's end, with the value where the game stands
 * ("360.0 at 80") under its name and beside its point. A point of the lane names its step;
 * pressed, the game goes there and Why? answers on the lane: who wrote it, who called that,
 * and the value one step before. The stubbed engine answers as r185 does (`world.series`
 * with each column's steps, `blame.value` where the game stands).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

const display = (page: Page) => page.getByRole("img", { name: "The game" });

/** The stub's player walks: x 120 from the start, 200 from step 40, 360 from 80, 520 from 120. */
const walked = (step: number) => (step >= 120 ? 520 : step >= 80 ? 360 : step >= 40 ? 200 : 120);

async function action(page: Page, id: string, arg?: unknown) {
  await page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    [id, arg] as const,
  );
}

/** The game played to step 120, then back at `at`, with the player's x watched. */
async function watching(page: Page, at: number) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(120));
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "120");
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  if (at !== 120) {
    await action(page, "studio.game.seek", at);
    await expect(display(page)).toHaveAttribute("data-step", String(at));
  }
  await action(page, "studio.watch.value", { entity: "player", component: "Transform", field: "x" });
  const row = page.getByRole("group", { name: "player.x" });
  await expect(row).toBeVisible();
  return row;
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const look of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, look);
    await expect(page.locator("html")).toHaveAttribute("data-theme", look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
}

test("a watched value is the whole run's lane: 124 high where Input was, its value at the step, the run read to its end", async ({
  workbench: page,
}) => {
  const row = await watching(page, 80);
  // Timeline, Events, the value, Step cost: Input gives its place to the value, as the frame draws it.
  const rows = await page.locator("[data-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-row")));
  expect(rows).not.toContain("input");
  expect(rows.indexOf("watch")).toBe(rows.indexOf("events") + 1);
  expect(rows.indexOf("cost")).toBe(rows.indexOf("watch") + 1);
  const height = (name: string) =>
    page.locator(`[data-row="${name}"]`).evaluate((el) => el.firstElementChild!.getBoundingClientRect().height);
  expect([await height("watch"), await height("cost")]).toEqual([124, 40]);
  // Under the name, the value where the game stands and the step: "360.0 at 80".
  await expect(row.getByText("360.0 at 80", { exact: true })).toBeVisible();
  // Beside the point where the game stands, the value in the code face.
  await expect(row.locator("svg text[data-here]")).toHaveText("360.0");
  // The whole run is read, past where the game stands, to the rail's end.
  const reads = (await ipcCalls(page, "engine_read"))
    .filter((c) => c.method === "world.series")
    .map((c) => JSON.parse(c.params as string) as { from: number; to: number; buckets?: number });
  // Up to where the game stands, then the run kept past it: the whole run, never past its end.
  expect(reads.at(-2)).toMatchObject({ from: 0, to: 80 });
  expect(reads.at(-1)).toMatchObject({ from: 81, to: 120 });
  expect(reads.at(-1)!.buckets).toBeGreaterThan(0);
  expect(reads.every((r) => r.to <= 120)).toBe(true);
  // The dock says what the lane is.
  await expect(
    page.getByText("player.x over 120 steps · min, max and last of each column, from the engine's series"),
  ).toBeVisible();
  await shoot(page, "T2-lane");
});

test("a point of the lane names its step; pressed, the game goes there and Why? answers on the lane", async ({
  workbench: page,
}) => {
  const row = await watching(page, 120);
  const track = row.locator("[data-watch-point]");
  const box = (await track.boundingBox())!;
  // A tenth of the way along (the run is the rail's first fifth), at the line's height: the tag names the point.
  const tag = row.getByTestId("studio-watch-point");
  let step = -1;
  for (const y of [box.height / 2, 12, box.height - 12]) {
    await page.mouse.move(box.x + box.width / 10, box.y + y);
    if (await tag.isVisible()) break;
  }
  await expect(tag).toHaveText(
    /^(?:(?:highest|lowest|last) of [\d,]+–[\d,]+: )?\d+\.\d at step [\d,]+ · press for Why\?$/,
  );
  step = Number(/at step ([\d,]+)/.exec((await tag.textContent())!)![1]!.replace(/,/g, ""));
  expect(step).toBeGreaterThan(0);
  expect(step).toBeLessThan(120);
  await expect(tag).toContainText(`${walked(step).toFixed(1)} at step ${step}`);
  // The tag stands in the lane, not over the Events row above it.
  const events = (await page.locator('[data-row="events"]').boundingBox())!;
  expect((await tag.boundingBox())!.y).toBeGreaterThanOrEqual(events.y + events.height);
  const point = await tag.evaluate((el) => (el as HTMLElement).dataset.x);
  await page.mouse.down();
  await page.mouse.up();
  // The engine says who wrote a value only where the game stands: the game goes to the point of the recorded run.
  await expect.poll(async () => (await ipcCalls(page, "engine_seek_recorded")).at(-1)).toEqual({ step });
  await expect(display(page)).toHaveAttribute("data-step", String(step));
  const card = page.getByRole("dialog", { name: "Why this value" });
  await expect(card).toBeVisible();
  await expect(card.getByTestId("studio-lane-why-head")).toHaveText(
    `player.x is ${walked(step).toFixed(1)}step ${step}`,
  );
  // Who wrote it: the script's line after step 40, the scene's before.
  const written = card.locator('[data-why="written"]');
  if (step >= 40) {
    await expect(written).toHaveText(/^Written bydemo\.luau:2: walk$/);
    await expect(card.locator('[data-why="called"]')).toHaveText("Called bystep · demo.luau:9");
  } else {
    await expect(written).toHaveText(/^Written bydemo\.toml:5$/);
    await expect(card.locator('[data-why="called"]')).toHaveCount(0);
  }
  // The value one step before, from the engine's series, and a way there.
  const before = card.locator('[data-why="before"]');
  await expect(before).toContainText(`${walked(step - 1).toFixed(1)} at step ${step - 1}`);
  await expect(before.getByRole("button", { name: `Go to step ${step - 1}` })).toBeVisible();
  // It hangs beside the point it answers, 360 wide.
  const at = (await card.boundingBox())!;
  expect(at.width).toBe(360);
  expect(Math.abs(at.x - (box.x + Number(point) + 14))).toBeLessThanOrEqual(1);
  await shoot(page, "T2-why");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
});

test("the Why? card of a point speaks of the recorded run at its step only, though the game played here went another way", async ({
  workbench: page,
}) => {
  const row = await watching(page, 120);
  // What was played here: the player stood at 120 all along (no input), while the recording walked.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    let live = true;
    const [seek, recorded, value] = [h.engine_seek!, h.engine_seek_recorded!, h.engine_blame_value!];
    h.engine_seek = (args) => ((live = true), seek(args));
    h.engine_seek_recorded = (args) => ((live = false), recorded(args));
    h.engine_blame_value = (args) => {
      const said = value(args) as { value: unknown; writer: Record<string, unknown> };
      if (!live) return said;
      return {
        ...said,
        value: { kind: "number", value: 120 },
        writer: { ...said.writer, kind: "scene", file: "demo.toml", line: 5 },
      };
    };
  });
  const track = row.locator("[data-watch-point]");
  const box = (await track.boundingBox())!;
  const tag = row.getByTestId("studio-watch-point");
  for (const x of [0.5, 0.55, 0.6, 0.45]) {
    await page.mouse.move(box.x + box.width * x * 0.2, box.y + box.height / 2);
    if (await tag.isVisible()) break;
  }
  await expect(tag).toBeVisible();
  const step = Number(/at step ([\d,]+)/.exec((await tag.textContent())!)![1]!.replace(/,/g, ""));
  expect(step).toBeGreaterThan(40);
  await page.mouse.down();
  await page.mouse.up();
  const card = page.getByRole("dialog", { name: "Why this value" });
  // The head is the point's value at its step; Before is the run's one step earlier; the writer the run's.
  await expect(card.getByTestId("studio-lane-why-head")).toHaveText(
    `player.x is ${walked(step).toFixed(1)}step ${step}`,
  );
  await expect(card.locator('[data-why="before"]')).toContainText(`${walked(step - 1).toFixed(1)} at step ${step - 1}`);
  await expect(card.locator('[data-why="written"]')).toHaveText(/^Written bydemo\.luau:2: walk$/);
  expect(await ipcCalls(page, "engine_seek_recorded")).toEqual([{ step }]);
});
