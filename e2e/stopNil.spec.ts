/**
 * A script that fails on a value that has none, as the frame's M7 says it: the sentence names
 * the value in a person's words ("state.boss has no value, so it has no hp to read."), the
 * value is marked under its words on the stopped line, and since when it has had none is said
 * under the lines. The engine names the value for an index or a call (error data `nil`, r401,
 * crates/ide-engine/tests/real_nil.rs); for any other failure its own sentence stands.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { shots } from "./surfaceShots";
import { detectStudioProject, stubStudioEngine, type StudioProblem } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

/** A problem as the editor's command gives it, with the value the engine names (error data `nil`). */
type NilProblem = StudioProblem & {
  nil?: { name: string; how: string; key: string | null; since: number | null } | null;
};

/** The stub's game played to step 80, where its script fails with `problem`. */
async function failAt80(page: Page, problem: NilProblem) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await page.evaluate(() => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    const lines = Array.from({ length: 24 }, (_, i) => `-- line ${i + 1}`);
    lines[18] = "local boss = state.boss";
    lines[19] = "local hp = state.boss.hp";
    lines[20] = 'set(find("player"), "Player", "hp", hp)';
    for (const path of Object.keys(files)) if (path.endsWith("/demo.luau")) files[path] = lines.join("\n");
  });
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(80));
  await page.evaluate((problem) => window.__studio.stop(problem.message, problem), problem);
  return page.getByTestId("studio-stop");
}

const failed = (nil: NilProblem["nil"]): NilProblem => ({
  file: "demo.luau",
  line: 19,
  message: "E0302 demo.luau line 20: attempt to index nil with 'hp'",
  code: "E0302",
  error: true,
  entity: "player",
  nil,
});

test("a script that indexed a value with none says which, marks it on its line, and says since when", async ({
  workbench: page,
}) => {
  const stop = await failAt80(page, failed({ name: "state.boss", how: "index", key: "hp", since: 41 }));
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.luau, line 20: state.boss has no value, so it has no hp to read.",
  );
  // On the stopped line the value is marked where it is written, and only there.
  const marked = stop.locator("[data-nil]");
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveText("state.boss");
  await expect(stop.locator("[data-at] [data-nil]")).toHaveCount(1);
  await expect(marked).toHaveCSS("text-decoration-line", "underline");
  await expect(stop.getByTestId("studio-stop-since")).toHaveText("no value since step 41");
  // The engine's code and its own words are not said beside it.
  await expect(stop).not.toContainText("attempt to index nil");
  await expect(stop).not.toContainText("E0302");
  await shots(page, "stop-nil");
});

test("a call of a value with none says it cannot be called; with no step known, no since is said", async ({
  workbench: page,
}) => {
  const stop = await failAt80(page, {
    ...failed({ name: "state.boss", how: "call", key: null, since: null }),
    message: "E0302 demo.luau line 20: attempt to call a nil value",
  });
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.luau, line 20: state.boss has no value, so it cannot be called.",
  );
  await expect(stop.getByTestId("studio-stop-since")).toHaveCount(0);
});

test("a failure the engine names no value for keeps the engine's own sentence, with nothing marked", async ({
  workbench: page,
}) => {
  const stop = await failAt80(page, {
    ...failed(null),
    message: "E0302 demo.luau line 20: attempt to perform arithmetic (mul) on nil and number",
  });
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.luau, line 20: attempt to perform arithmetic (mul) on nil and number.",
  );
  await expect(stop.locator("[data-nil]")).toHaveCount(0);
  await expect(stop.getByTestId("studio-stop-since")).toHaveCount(0);
});
