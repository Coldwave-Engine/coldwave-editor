/**
 * Open and run on a game opened only to read: the host says the folder's trust changed
 * before its answer comes back, so the game is looked at twice at once. The window stays the
 * game's, with its picture and transport, and never falls back to the editor underneath.
 */
import { expect, ipcCalls, test } from "./fixtures";
import { openToRead } from "./unrunFixture";

test("Open and run keeps the game's window while the trust's news and the press both open it", async ({
  workbench: page,
}) => {
  await openToRead(page);
  await page.evaluate(async () => {
    const h = window.__ipc.handlers;
    const set = h.project_trust_set!;
    const ipcModule = "/src/platform/ipc.ts";
    const { emitLocalIdeEvent } = await import(/* @vite-ignore */ ipcModule);
    // As the host does: the news of the change comes before the command's answer.
    h.project_trust_set = (args) => {
      const answer = set(args);
      emitLocalIdeEvent({ type: "projectTrustChanged", root: String(args.path), trusted: Boolean(args.trusted) });
      return answer;
    };
    // The first start is slow, as a real engine's is: the second look overtakes it.
    const start = h.engine_start!;
    let first = true;
    h.engine_start = async (args) => {
      if (first) {
        first = false;
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
      return start(args);
    };
  });
  await page.getByRole("button", { name: "Open and run" }).click();
  await expect.poll(() => ipcCalls(page, "project_trust_set")).toHaveLength(1);
  await expect.poll(() => ipcCalls(page, "engine_start").then((calls) => calls.length)).toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(900);
  await expect(page.locator("html[data-studio-layout]")).toHaveCount(1);
  await expect(page.getByTestId("studio-not-run")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Pause" })).toBeEnabled();
});
