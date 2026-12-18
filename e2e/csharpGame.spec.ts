/**
 * A game whose scripts are C# on an engine built without it (a 3D game in C# on the app's
 * plain engine): the window opens on its files all the same, its things listed from its text,
 * and where the timeline would be it says plainly what plays it, with the way to that engine.
 * The engine's refusal is r289's own words (E0482), as `frost serve` gives them.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { theme } from "./homeFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

const E0482 =
  "game/Anim/AnimSystem.cs: E0482: the project names the C# script game/Anim/AnimSystem.cs, and this program was built without C# (the `dotnet` feature): take Coldwave's download with C#, whose name ends in `-csharp`, which needs the .NET SDK 10 or later, or build `frost` with `--features dotnet`; or write the script in Luau. See `frost reference csharp`.";

async function openCsharp(page: Page) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((message) => {
    window.__ipc.handlers.engine_project_files = () => ({
      files: [{ file: "game.toml", space: "2d", scenes: 1 }],
      open: "game.toml",
    });
    window.__studio.startProblem = `frost serve: ${message}`;
    // What `frost check` finds, as r289 says it of each C# script the project names.
    window.__studio.problems = [{ file: "game/Anim/AnimSystem.cs", line: null, message, code: "E0482", error: true }];
  }, E0482);
  await detectStudioProject(page);
}

test("a C# game on an engine without C# opens on its files and says what plays it", async ({ workbench: page }) => {
  await openCsharp(page);
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  await expect(stop.getByRole("heading")).toHaveText(
    "This game's scripts are C#. This build's engine plays Luau games.",
  );
  await expect(stop).toContainText("ends in -csharp; it needs the .NET SDK 10 or later");
  // The engine's own words stand under it; its code is the tip, not drawn.
  await expect(stop.getByTestId("studio-stop-engine")).toContainText("this program was built without C#");
  await expect(stop.getByTestId("studio-stop-read")).toHaveAttribute("title", "E0482");
  // The window is open on the game's text: its things are listed.
  await expect(page.getByTestId("studio-read-things").locator("[data-thing]").first()).toBeVisible();
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    for (const mode of ["dark", "light"] as const) {
      await theme(page, mode);
      await page.screenshot({ path: `${SHOTS}/csharp-game-${mode}.png`, animations: "disabled" });
    }
  }
  // The way on: the engine's chooser, to choose the one with C#.
  await stop.getByRole("button", { name: "Choose the engine…" }).click();
  await expect.poll(async () => (await ipcCalls(page, "plugin:dialog|open")).length).toBe(1);
});

const E0310 =
  "main.cs: E0310 main.cs: no `dotnet` was found on the path. C# scripts need the .NET SDK, version 10 or later: install it, or set `DOTNET_ROOT` to where it is.";

test("a C# game on a computer without the .NET SDK says where to get it, and checks again", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((message) => {
    window.__ipc.handlers.engine_project_files = () => ({
      files: [{ file: "game.toml", space: "2d", scenes: 1 }],
      open: "game.toml",
    });
    window.__studio.startProblem = `frost serve: ${message}`;
    window.__studio.problems = [{ file: "main.cs", line: null, message, code: "E0310", error: true }];
  }, E0310);
  await detectStudioProject(page);
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  await expect(stop.getByRole("heading")).toHaveText("This game's scripts are C#, and this computer has no .NET SDK.");
  await expect(stop.getByRole("button", { name: "Get the .NET SDK" })).toBeVisible();
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    for (const mode of ["dark", "light"] as const) {
      await theme(page, mode);
      await page.screenshot({ path: `${SHOTS}/csharp-no-dotnet-${mode}.png`, animations: "disabled" });
    }
  }
  // Installed meanwhile: checking again starts the game.
  await page.evaluate(() => {
    window.__studio.startProblem = null;
    window.__studio.problems = [];
  });
  const starts = (await ipcCalls(page, "engine_start")).length;
  await stop.getByRole("button", { name: "Check again" }).click();
  await expect.poll(async () => (await ipcCalls(page, "engine_start")).length).toBeGreaterThan(starts);
  await expect(stop).toHaveCount(0);
});

test("a C# game starting says what the engine is doing and for how long", async ({ workbench: page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    for (const path of Object.keys(files))
      if (path.endsWith("/game.toml"))
        files[path] = files[path]!.replace(/scripts = \[[^\]]*\]/, 'scripts = ["Game.cs"]');
    // The engine takes its time to answer, as it does compiling a big game's C#.
    const start = window.__ipc.handlers.engine_start!;
    window.__ipc.handlers.engine_start = (args) => new Promise((done) => setTimeout(() => done(start(args)), 4000));
  });
  // Not waited for: the game is found and starts while the line is read.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    void (await import(/* @vite-ignore */ path)).executeAction("studio.game.detect");
  });
  const line = page.getByTestId("studio-starting");
  await expect(line).toContainText("Compiling its C# scripts and cooking its models and pictures");
  await expect(line).toContainText(/ · [2-9] s$/);
  if (SHOTS)
    for (const mode of ["dark", "light"] as const) {
      await theme(page, mode);
      await page.screenshot({ path: `${SHOTS}/csharp-starting-${mode}.png`, animations: "disabled" });
    }
  await expect(line).toHaveCount(0, { timeout: 15_000 });
});
