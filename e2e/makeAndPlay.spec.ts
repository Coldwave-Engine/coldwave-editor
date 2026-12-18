/**
 * Make it and play, past the moment it starts playing: a folder just made is
 * reported by the file watcher, every file in it "created", about a tenth of a second after
 * the game began to play from those very files (the host's test against the real engine,
 * `make_it_and_play_keeps_playing`, logs it). That report is no change: the game plays on.
 */
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test("a game made to be played plays on when the watcher reports its files made", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  const root = await page.evaluate(async () => {
    const projectPath = "/src/platform/project.ts";
    const actionsPath = "/src/platform/actions.ts";
    const { useProject } = await import(/* @vite-ignore */ projectPath);
    const { executeAction } = await import(/* @vite-ignore */ actionsPath);
    const root: string = useProject.getState().project.root;
    await executeAction("studio.game.playWhenOpened", root);
    return root;
  });
  await detectStudioProject(page);
  await expect.poll(() => ipcCalls(page, "engine_play").then((c) => c.length)).toBe(1);
  const bar = page.getByRole("toolbar", { name: "Game" });
  await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  // The made folder, as the watcher reports it after Play: the same text the game started with.
  await page.evaluate((root) => {
    const created = ["game.toml", "demo.toml", "demo.luau"].map((name) => `${root}/${name}`);
    window.__ipc.emit({ type: "fsChanged", created, modified: [], removed: [] });
  }, root);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 600)));
  expect(await ipcCalls(page, "engine_reset")).toEqual([]);
  expect(await ipcCalls(page, "engine_pause")).toEqual([]);
  await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});
