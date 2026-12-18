/**
 * T3 in a game with nothing accepted and no git: the engine's test places the difference only in
 * a stretch (as r289 says it), so the editor asks `game.diff` (engine branch testbase, 8804d226),
 * which names the first step, the value the recording has and the value now, and the line that
 * wrote it. The card then reads as the frame draws it ("the run differs at step 80: player.x is
 * 131.5 where the recording has 111.5 · demo.luau:2", Go there, Accept), and both runs are drawn
 * on the timeline from the recording's own values (`world.series {against: "recording"}`), the
 * run red from the step they part at. The stubbed engine answers in that commit's shapes.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, saveStudioFile, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.GEN_SHOTS;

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

/** As r289 says a run it can place only between two checkpoints: nothing accepted, no repository. */
const STRETCH = {
  passed: false,
  runs: 1,
  failed: 1,
  run: "demo.toml",
  own: true,
  said: "the game first goes another way between step 0 and step 256",
  line: "the game first goes another way between step 0 and step 256",
  step: null,
  steps: 600,
  until: null,
  against: "checkpoints",
  stretch: { from: 0, to: 256 },
  reason: "No earlier game is kept to play beside this one: nothing was accepted and the folder is not a repository.",
  problem: { file: null, line: null, code: null, error: true, message: "The test fails" },
};

/** `game.diff` as testbase 8804d226 answers it: the step, the value, the line that wrote it. */
function serveDiff(page: Page, differs: Record<string, unknown> | null) {
  return page.evaluate((differs) => {
    const h = window.__ipc.handlers;
    const read = h.engine_read!;
    h.engine_read = (args) => {
      if (args.method !== "game.diff") return read(args);
      (window as unknown as { __diffs: number }).__diffs =
        ((window as unknown as { __diffs?: number }).__diffs ?? 0) + 1;
      return JSON.stringify({ differs, stretch: { from: 0, to: 256 }, reason: null });
    };
  }, differs);
}

const DIFFERS = {
  step: 80,
  entity: "player",
  component: "Transform",
  field: "x",
  recorded: 111.5,
  now: 131.5,
  file: "demo.luau",
  line: 2,
  written: { kind: "script", file: "demo.luau", line: 2, function: "step" },
  what: "player.Transform.x is 131.5 and was 111.5",
  more: 0,
  exact: true,
  thing: "player",
  part: "Transform",
  was: 111.5,
  until: null,
};

async function failing(page: Page, differs: Record<string, unknown> | null) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await serveDiff(page, differs);
  await page.evaluate((stretch) => {
    window.__studio.test = stretch;
  }, STRETCH);
  // A change to the game's files: tested again once they are quiet.
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 4\n");
}

test("a run placed only in a stretch is named from its recording: the step, the value, the line, Go there", async ({
  workbench: page,
}) => {
  await failing(page, DIFFERS);
  const card = page.getByTestId("studio-test-card");
  // Its words are spaced by the card's gap, not by spaces.
  await expect(card).toContainText(
    /the run\s*differs at step 80:\s*player\.x\s*is\s*131\.5\s*where the recording has\s*111\.5\s*·\s*demo\.luau:2/,
  );
  await expect(card.getByRole("button", { name: "Go there" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Accept" })).toBeVisible();
  // The transport says the step, not the stretch.
  await expect(
    page.getByRole("group", { name: "The game's test" }).getByRole("button", { name: "The run differs from step 80" }),
  ).toBeVisible();

  // Both runs on the timeline: the recording's values beside the run now, read from its evidence.
  await expect(page.getByRole("group", { name: "player.x" })).toContainText("both runs");
  const recorded = (await ipcCalls(page, "engine_read")).filter(
    (c) => c.method === "world.series" && JSON.parse(c.params as string).against === "recording",
  );
  expect(recorded.length).toBeGreaterThan(0);
  // Nothing was accepted: no accepted game is asked for, and the recording keeps no events.
  const accepted = (await ipcCalls(page, "engine_read")).filter(
    (c) => JSON.parse((c.params as string) || "{}").against === "accepted",
  );
  expect(accepted).toEqual([]);
  await expect(page.getByRole("group", { name: "Differs" })).toContainText("from step 80");
  await expect(page.getByTestId("studio-test-differs")).toContainText("step 80");
  await shots(page, "t3-recording");

  // Go there: to that step of the recorded run.
  await card.getByRole("button", { name: "Go there" }).click();
  expect((await ipcCalls(page, "engine_seek_recorded")).at(-1)).toMatchObject({ step: 80 });
  // The failure is one row in Problems, at the line that wrote it.
  await page.getByRole("list", { name: "Checks" }).getByRole("button", { name: "1 problem" }).click();
  await expect(page.getByTestId("studio-problems").getByRole("listitem")).toHaveText(
    "player.Transform.x is 131.5 and was 111.5 demo.luau:2",
  );
});

test("with no evidence for the run, the engine names no step: the stretch and its reason stand", async ({
  workbench: page,
}) => {
  await failing(page, null);
  const card = page.getByTestId("studio-test-card");
  await expect(card).toContainText(/the run\s*differs somewhere between step 0 and step 256/);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __diffs?: number }).__diffs ?? 0))
    .toBeGreaterThan(0);
  await expect(card).toHaveAttribute("data-stretch", "");
});
