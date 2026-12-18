/**
 * "The editor's own speed" as a person reads it while a game plays: the page's redraws and
 * where, the pictures drawn, the memory of the app, its page and the engine, and a report to
 * paste into an issue with nothing of the person's in it. The count is the app's own: the
 * same script the app puts in every page before React, put here the same way.
 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, ipcCalls, stubDesktop, test as plain } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

/** Set to a folder to save the screenshots of both themes there. */
const SHOTS = process.env.STUDIO_SHOTS;
const COUNT = fileURLToPath(new URL("../src-tauri/src/measure_probe.js", import.meta.url));
const MB = 1048576;

/** The workbench with the count in its page before anything else, as the app puts it. */
const test = plain.extend({
  page: async ({ page }, provide) => {
    await page.addInitScript({ path: COUNT });
    await provide(page);
  },
});

test("the editor's own speed counts the page, the pictures and the memory, and copies a plain report", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((mb) => {
    const row = (category: string, label: string, size: number) => ({
      category,
      label,
      detail: "/Users/someone/Games/Secret",
      pid: 1,
      processes: 1,
      bytes: size * mb,
      cpuPercent: null,
    });
    // The process began 2.6 s before the page's clock did.
    window.__ipc.handlers.app_metrics = () => ({
      uptimeMs: 2600 + performance.now(),
      startup: { processToMainMs: 40, processToSetupMs: 300, setupMs: 50, firstIpcMs: 2900 },
      memory: [row("app", "Backend", 210), row("app", "Web content", 512), row("process", "frost", 380)],
    });
    (window as unknown as { copied: string }).copied = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void ((window as unknown as { copied: string }).copied = text) },
    });
  }, MB);
  await detectStudioProject(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.self.show");
  });
  const panel = page.getByTestId("studio-self-panel");
  await expect(panel).toBeVisible();
  // Pictures come while it is open, a few seconds of them.
  for (let step = 10; step < 130; step += 2) {
    await page.evaluate((s) => window.__studio.frame(s), step);
    await page.waitForTimeout(40);
  }
  await expect(panel.getByTestId("studio-self-pictures")).not.toContainText("—");
  await expect(panel.getByTestId("studio-self-commits")).toContainText("redraws a second");
  await expect(panel.getByTestId("studio-self-commits")).toContainText("parts each");
  // The places in plain words, from the parts' own labels: the build's names are never read.
  await expect(panel.getByRole("region", { name: "Redraws" })).toContainText("the timeline");
  await expect(panel.getByTestId("studio-self-memory")).toContainText("1102");
  await expect(panel.getByRole("region", { name: "Memory" })).toContainText("engine");
  await expect(panel.getByTestId("studio-self-startup")).toContainText("the app loaded 40 ms");

  if (SHOTS) {
    await testLineSettled(page);
    mkdirSync(SHOTS, { recursive: true });
    for (const mode of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, mode);
      await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
      await page.screenshot({ path: `${SHOTS}/self-speed-${mode}.png`, animations: "disabled" });
    }
  }

  await panel.getByRole("button", { name: "Copy report" }).click();
  const copied = await page.evaluate(() => (window as unknown as { copied: string }).copied);
  expect(copied).toContain("The editor's own speed");
  expect(copied).toContain("engine 380 MB");
  expect(copied).toMatch(/pictures came \d/);
  expect(copied).not.toMatch(/Users|someone|Secret/);
});
