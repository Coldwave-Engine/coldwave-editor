import { expect, ipcCalls, picturesReady, stubDesktop, test } from "./fixtures";

const SHOTS = process.env.ABOUT_SHOTS;
const ENGINE = "0.0.1 r59 (commit 0502bda95149, source 314accc5e6f13a62)";

/** About over a stubbed desktop: a debug build of the editor, and an engine tool that says `engine` (null: none). */
async function about(page: import("@playwright/test").Page, engine: string | null) {
  await stubDesktop(page);
  await page.evaluate(async (engine) => {
    const h = window.__ipc.handlers;
    h.app_build_info = () => ({
      version: "0.1.48",
      build: "dev",
      profile: "debug",
      os: "macos",
      arch: "aarch64",
      tauri: "2.12.4",
      updates: false,
    });
    h.app_info = () => ({
      version: "0.1.48",
      platform: "macos",
      configDir: "/Users/dev/Library/Application Support/coldwave-dev",
      wayland: false,
    });
    h.engine_status = () => ({
      project: null,
      frost: engine ? "/usr/local/bin/frost" : null,
      frostProblem: engine ? null : "The engine tool was not found",
      frostVersion: engine,
      running: false,
      playing: false,
    });
    const actions = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ actions);
    void executeAction("app.about");
  }, engine);
  return page.getByRole("dialog", { name: "About Coldwave" });
}

test("About names Coldwave, its editor's version and its engine's, and nothing it is built on", async ({
  workbench: page,
}) => {
  const dialog = await about(page, ENGINE);
  await expect(dialog.getByTestId("about")).toContainText(`Engine:${ENGINE}`);
  await expect(dialog.getByTestId("about")).toContainText("Editor:0.1.48, build dev (debug)");
  await expect(dialog).toContainText(
    "A game engine and its editor. Games are text, scripted in Luau, and test themselves.",
  );
  await expect(dialog).toContainText(
    "Coldwave is source available. The editor is licensed under Apache-2.0, the engine under the Coldwave License.",
  );
  expect(await dialog.innerText()).not.toMatch(/open\s?idea|intellij|jetbrains|\bIDE\b/i);
  // The tool is asked with the path the settings name: none here, so the one on PATH.
  expect((await ipcCalls(page, "engine_status")).at(-1)).toEqual({ frostPath: null });
  // The mark is in the dialog before any picture of it is taken: a missing icon is a red test.
  await expect(dialog.locator("img")).toHaveCount(1);
  await picturesReady(dialog, "About's mark");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/about.png`, animations: "disabled" });
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/about-dialog.png`, animations: "disabled" });

  // What it is built on is one link away, and comes back.
  await dialog.getByRole("button", { name: "Acknowledgements" }).click();
  const notices = page.getByRole("dialog", { name: "Acknowledgements" });
  await expect(notices).toContainText(/Copyright © 2026 \w+ contributors/);
  await expect(notices).toContainText("Not affiliated with JetBrains.");
  await expect(notices).toContainText("Copyright 2000-2026 JetBrains s.r.o. and contributors.");
  await expect(notices).toContainText("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION");
  await picturesReady(notices, "Acknowledgements");
  if (SHOTS) await notices.screenshot({ path: `${SHOTS}/acknowledgements.png`, animations: "disabled" });
  await notices.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("dialog", { name: "About Coldwave" })).toBeVisible();
});

test("About says so when there is no engine", async ({ workbench: page }) => {
  const dialog = await about(page, null);
  await expect(dialog.getByTestId("about")).toContainText("Engine:no engine found");
  await expect(dialog.locator("img")).toHaveCount(1);
  await picturesReady(dialog, "About's mark");
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/about-no-engine.png`, animations: "disabled" });
});
