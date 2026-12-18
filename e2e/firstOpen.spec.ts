/**
 * A game opened for the first time, only to read. Upstream's default layout shows its
 * Project view, which reads the clipboard as it mounts and whenever the window is focused; in a
 * folder that may not run, the page stopped on that read. A folder with no layout of its own now
 * shows nothing until it is known to be a game, so that view is never in a game's window.
 */
import { expect, ipcCalls, test } from "./fixtures";
import { openToRead } from "./unrunFixture";

test("a game opened for the first time has none of upstream's Project view in its window, and the clipboard is not read", async ({
  workbench: page,
}) => {
  await openToRead(page);
  // The same game in a folder this window has never opened, as the start screen opens one.
  await page.evaluate(async () => {
    const projectPath = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ projectPath);
    const project = { ...useProject.getState().project, root: "/games/from-elsewhere", trusted: false };
    window.__ipc.handlers.project_current = () => project;
    window.__ipc.calls.length = 0;
    useProject.setState({ project });
  });
  await expect(page.locator('html[data-studio-layout="studio"]')).toHaveCount(1);
  await expect(page.getByTestId("studio-not-run")).toBeVisible();
  await expect(page.locator('[data-toolwindow="studio.inspector"]')).toBeVisible();
  // Not hidden: not there. A window shown once stays mounted when a layout hides it.
  await expect(page.locator('[data-toolwindow="project"]')).toHaveCount(0);
  expect(await ipcCalls(page, "clipboard_text")).toEqual([]);
});
