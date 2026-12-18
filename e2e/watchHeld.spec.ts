/**
 * A value watched on the timeline while a script is held at a line: the engine refuses to read
 * the run then (E0441), and the lane says in the person's words that it waits for the step to
 * finish, never the engine's refusal. The stubbed engine refuses
 * `world.series` as r289 does while its debugger holds a script.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

const E0441 =
  "E0441: world.series was refused: the debugger holds a script stopped at main.luau:392, inside step 4552. Continue or step it first.";

async function action(page: Page, id: string, arg?: unknown) {
  await page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    [id, arg] as const,
  );
}

test("while a script is held, the watched lane waits for the step to finish in words, not the engine's refusal", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(60));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  // Held from here on: the run cannot be read.
  await page.evaluate((refusal) => {
    const h = window.__ipc.handlers;
    const read = h.engine_read!;
    h.engine_read = (args) => {
      if ((args as { method?: string }).method === "world.series") throw { kind: "unavailable", message: refusal };
      return read(args);
    };
  }, E0441);
  await action(page, "studio.watch.value", { entity: "player", component: "Transform", field: "x" });
  const row = page.getByRole("group", { name: "player.x" });
  await expect(row).toContainText("Waits for the step to finish");
  await expect(row).not.toContainText("E0441");
  await expect(row).not.toContainText("debugger");
});
