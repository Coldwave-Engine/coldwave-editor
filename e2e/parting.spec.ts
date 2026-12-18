/**
 * Compare, as frame F7 draws it: a thing that stands elsewhere in the kept game is outlined
 * there, dashed, as "player before", and the dock says where the two runs part, the moment a
 * press that goes back there. The kept game is asked through `engine_trial_read`, the running
 * one through `engine_read`; here both answer as the engine does for a change that moves the
 * player from step 361 on.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { changeOnTrial, detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import { stubTrialTexts } from "./trialFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

/** The player's x in each run: the same to step 360, then the change walks it right a unit a step. */
async function stubRuns(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const x = (kept: boolean, step: number) => (kept ? 80 : 80 + Math.max(0, step - 360));
    const answer = (kept: boolean, method: unknown, params: unknown) => {
      const asked = JSON.parse((params as string) || "{}") as Record<string, unknown>;
      const step = window.__studio.step;
      if (method === "world.query")
        return JSON.stringify({
          entities: [
            { id: "e3.0", name: "player", components: { Transform: { x: x(kept, step), y: 118 } } },
            { id: "e4.0", name: null, components: { Transform: { x: 260, y: 118 } } },
          ],
          step,
          total: 2,
        });
      if (method === "world.series" && asked.component === "Transform") {
        const [from, to] = [Number(asked.from), Number(asked.to)];
        const values = Array.from({ length: to - from + 1 }, (_, i) => {
          const at = from + i;
          const value =
            asked.entity !== "e3.0" ? (asked.field === "x" ? 260 : 118) : asked.field === "x" ? x(kept, at) : 118;
          return { step: at, value };
        });
        return JSON.stringify({ from, to, step, values });
      }
      return null;
    };
    const read = h.engine_read!;
    h.engine_read = (args) => answer(false, args.method, args.params) ?? read(args);
    h.engine_trial_read = (args) => {
      const said = answer(true, args.method, args.params);
      if (said === null) throw { kind: "invalid", message: `${String(args.method)} is not stubbed`, detail: null };
      return said;
    };
  });
}

/** Compare on, once the change is on trial. */
async function compare(page: Page) {
  const trial = () =>
    page.evaluate(async () => {
      const path = "/src/features/studio/trial.ts";
      const s = (await import(/* @vite-ignore */ path)).useTrial.getState();
      return { changes: s.changes.length, comparing: s.comparing, busy: s.busy };
    });
  await expect.poll(async () => (await trial()).changes).toBeGreaterThan(0);
  await expect.poll(async () => (await trial()).busy).toBe(false);
  if (!(await trial()).comparing)
    await page.evaluate(async () => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction("studio.trial.compare");
    });
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

test("in Compare a thing that stands elsewhere before is outlined there, and the dock says where the runs part", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await stubRuns(page);
  // Played to 0:06.4, and held there.
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(384));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await stubTrialTexts(page, {
    "demo.luau": {
      kind: "changed",
      text: true,
      before: "local speed = 4\n",
      after: "local speed = 5\n",
      added: 1,
      removed: 1,
    },
  });
  await changeOnTrial(page, ["demo.luau"]);
  const before = page.getByTestId("studio-before");
  await compare(page);
  await expect(before).toBeVisible();

  // The player stood 24 to the left in the kept game: outlined there, named, the size it is drawn now.
  const ghost = page.getByTestId("studio-compare-ghosts").locator('[data-ghost="e3.0"]');
  await expect(ghost).toContainText("player before");
  await expect(page.getByTestId("studio-compare-ghosts").locator("[data-ghost]")).toHaveCount(1);
  // The dock: where the runs part, the first step the player's place differs.
  const parting = page.getByTestId("studio-parting");
  await expect(parting).toHaveText(
    "The two runs part at 0:06.0, where player's x is 81 and was 80; the rail is at 0:06.4",
  );
  await expect(parting).toHaveAttribute("data-step", "361");
  expect((await ipcCalls(page, "engine_trial_read")).length).toBeGreaterThanOrEqual(3);
  await shoot(page, "f7-parting");
  // Its moment goes back there.
  await parting.getByRole("button", { name: "0:06.0" }).click();
  await expect.poll(() => ipcCalls(page, "engine_seek").then((c) => c.at(-1)?.step)).toBe(361);
});

test("two runs that stand the same say so, and nothing is outlined", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await stubRuns(page);
  await stubTrialTexts(page, {
    "demo.luau": {
      kind: "changed",
      text: true,
      before: "local speed = 4\n",
      after: "local speed = 5\n",
      added: 1,
      removed: 1,
    },
  });
  await changeOnTrial(page, ["demo.luau"]);
  const before = page.getByTestId("studio-before");
  await compare(page);
  await expect(before).toBeVisible();
  await expect(page.getByTestId("studio-parting")).toHaveText("The two runs stand the same at 0:00.0");
  await expect(page.getByTestId("studio-compare-ghosts")).toHaveCount(0);
});
