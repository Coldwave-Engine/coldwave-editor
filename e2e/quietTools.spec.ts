/**
 * In a game's window an offer to install a missing tool ("Taplo (TOML) is not
 * installed · Install", sticky over the composer) is a quiet line of the dock, said once for
 * good, and nothing is installed by itself.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Upstream's offer, as features/tools/missing.ts puts it up for a server reported missing. */
const offer = (page: Page) =>
  page.evaluate(async () => {
    const path = "/src/workbench/contributions.ts";
    (await import(/* @vite-ignore */ path)).notifications().notify({
      group: "tools",
      level: "warning",
      title: "Taplo (TOML) is not installed",
      body: "Code insight for toml needs taplo. Install it via cargo?",
      key: "lsp-missing-taplo",
      sticky: true,
      actions: [{ label: "Install", run: () => {} }],
    });
  });

test("a missing tool's install offer is a quiet dock line in a game's window, said once for good", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => localStorage.removeItem("coldwave.studio.toldTools"));
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await offer(page);
  const line = page.getByText(
    "Taplo (TOML) is not installed · the text shows without its help; Settings › Language Servers installs it",
  );
  await expect(line).toBeVisible();
  // No balloon with its Install over the composer, and nothing installed.
  await expect(page.getByRole("button", { name: "Install", exact: true })).toHaveCount(0);
  expect(await ipcCalls(page, "tools_install")).toEqual([]);
  await expect(line).toHaveCount(0, { timeout: 8000 });
  // Offered again: said no more, and no balloon either.
  await offer(page);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 300)));
  await expect(line).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Install", exact: true })).toHaveCount(0);
});
