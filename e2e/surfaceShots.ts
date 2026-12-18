import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect } from "./fixtures";
import { testLineSettled } from "./studioFixture";
import { studioPicturesReady } from "./steadyFixture";
const SHOTS = process.env.STUDIO_SHOTS;

async function theme(page: Page, theme: "dark" | "light") {
  await page.evaluate(async (theme) => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

export async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const [mode, label] of [
    ["dark", "dusk"],
    ["light", "dawn"],
  ] as const) {
    await theme(page, mode);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${label}.png`, animations: "disabled" });
  }
  await theme(page, "dark");
}
