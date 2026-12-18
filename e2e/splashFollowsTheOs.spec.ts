/**
 * The launch splash is light or dark as the system is while the editor follows it (Sync with OS,
 * on in a fresh profile): public/coldwave-boot.js, after upstream's boot.js. The app's entry is
 * held back, so what shows is the splash as it first paints, before settings can be read. With
 * HOME_SHOTS naming a folder, it shoots the splash at the frames' size on a dark and a light system.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const SHOTS = process.env.HOME_SHOTS;
const DARK = "rgb(10, 14, 19)";
const LIGHT = "rgb(238, 242, 244)";
/** What upstream's boot.js puts back: the theme the last window showed, in its own colours. */
const LAST_LIGHT = JSON.stringify({ theme: "light", frame: "#eef2f4", fg: "#56636f", accent: "#1f6378" });

async function splash(page: Page, system: "dark" | "light", kept: Record<string, string> = {}) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await page.emulateMedia({ colorScheme: system });
  await page.route("**/src/main.tsx", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  await page.addInitScript((items) => {
    for (const [key, value] of Object.entries(items)) localStorage.setItem(key, value);
  }, kept);
  await page.goto("/");
  const shown = page.locator("#splash");
  await expect(shown).toBeVisible();
  return shown;
}

for (const system of ["dark", "light"] as const) {
  test(`the first start's splash is ${system} on a ${system} system`, async ({ page }) => {
    const shown = await splash(page, system);
    await expect(page.locator("html")).toHaveAttribute("data-theme", system);
    await expect(shown).toHaveCSS("background-color", system === "dark" ? DARK : LIGHT);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/splash-first-start-${system}.png`, animations: "disabled" });
  });
}

test("the splash follows a system that went dark since the last window", async ({ page }) => {
  const shown = await splash(page, "dark", { "openidea.theme": LAST_LIGHT, "coldwave.themeFollowsOs": "true" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  // The last window's colours were the light mode's: the dark base's own stand in.
  await expect(page.locator("#openidea-boot-colors")).toHaveCount(0);
  await expect(shown).toHaveCSS("background-color", DARK);
});

test("the splash keeps a theme picked by hand whatever the system is", async ({ page }) => {
  const shown = await splash(page, "dark", { "openidea.theme": LAST_LIGHT, "coldwave.themeFollowsOs": "false" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(shown).toHaveCSS("background-color", LIGHT);
});
