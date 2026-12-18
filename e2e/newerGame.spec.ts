/**
 * A game made with a newer engine than the editor's: its project file writes what that engine
 * added, and the editor's older engine refuses it. The window opens on its files all the same,
 * and where the timeline would be it says plainly that the game needs a newer engine, which
 * ones, and the way to one. The refusal is r457's own words (E0404), as `frost serve` gives them.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, PINNED_ENGINE, stubStudioEngine } from "./studioFixture";

const NOW = Number(/\br(\d+)\b/.exec(PINNED_ENGINE)![1]);
const MADE = NOW + 24;

const E0404 =
  "game.toml: E0404 line 7: `pictures.sprites` is not known here. What can be written here: use, plain, ktx2.";

async function openNewer(page: Page, made: number) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    ({ message, made }) => {
      const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
      for (const path of Object.keys(files))
        if (path.endsWith("/game.toml"))
          files[path] =
            `${files[path]}replay = { steps = 240, checksum = "ff0283dbd0b41813", engine = "0.0.1 r${made}" }\n\n[pictures]\nsprites = "blocks"\n`;
      window.__ipc.handlers.engine_project_files = () => ({
        files: [{ file: "game.toml", space: "2d", scenes: 1 }],
        open: "game.toml",
      });
      window.__studio.startProblem = `frost serve: ${message}`;
      window.__studio.problems = [{ file: "game.toml", line: 6, message, code: "E0404", error: true }];
    },
    { message: E0404, made },
  );
  await detectStudioProject(page);
}

test("a game made with a newer engine opens on its files and says it needs that engine", async ({
  workbench: page,
}) => {
  await openNewer(page, MADE);
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  await expect(stop.getByRole("heading")).toHaveText(
    `This game needs a newer engine: it was made with r${MADE}, and the editor's is r${NOW}.`,
  );
  await expect(stop).toContainText(`To play it, choose engine r${MADE} or later, or update the editor`);
  // The engine's own words stand under it, with the line; its code is the tip, not drawn.
  await expect(stop.getByTestId("studio-stop-engine")).toHaveText(
    "game.toml, line 7: `pictures.sprites` is not known here. What can be written here: use, plain, ktx2.",
  );
  await expect(stop.getByTestId("studio-stop-read")).toHaveAttribute("title", "E0404");
  // The window is open on the game's text: its things are listed.
  await expect(page.getByTestId("studio-read-things").locator("[data-thing]").first()).toBeVisible();
  await expect(stop.getByRole("button")).toHaveText(["Choose the engine…", "Open game.toml at line 7"]);
  // The way on: the engine's chooser.
  await stop.getByRole("button", { name: "Choose the engine…" }).click();
  await expect.poll(async () => (await ipcCalls(page, "plugin:dialog|open")).length).toBe(1);
});

test("a game made with this engine or an older one keeps the line it stopped on as its headline", async ({
  workbench: page,
}) => {
  await openNewer(page, NOW);
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  await expect(stop.getByRole("heading")).toHaveText("game.toml, line 7: `pictures.sprites` is not known here.");
  await expect(stop).not.toHaveAttribute("data-newer");
});
