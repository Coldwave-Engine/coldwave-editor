/** The left column's Find field, as the frame's .vx-in: the find mark before the words, in the quietest ink. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
}

test("the left column's Find has the find mark before its words, in Things and in Layers", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const things = page.getByRole("region", { name: "Things" });
  for (const tab of ["Things", "Layers"]) {
    await things.getByRole("tab", { name: tab }).click();
    const find = things.getByRole("searchbox", { name: "Find a thing" });
    await expect(find).toBeVisible();
    const field = find.locator("xpath=..");
    const mark = field.locator('svg[data-icon="find"]');
    await expect(mark).toBeVisible();
    // The mark first, 14 wide, then the words; the field 24 high, 8 in from the column's edge, which
    // stands 1 in from the window's as the frame's does.
    const [m, f, box] = [(await mark.boundingBox())!, (await find.boundingBox())!, (await field.boundingBox())!];
    expect(m.width).toBe(14);
    expect(m.x).toBeLessThan(f.x);
    expect(Math.round(box.height)).toBe(24);
    expect(Math.round(box.x)).toBe(9);
    // The mark is in the quietest ink, as the hint.
    const ink = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ink4").trim());
    expect(await mark.evaluate((el) => getComputedStyle(el).color)).toBe(
      await page.evaluate((c) => {
        const probe = document.createElement("span");
        probe.style.color = c;
        document.body.append(probe);
        const rgb = getComputedStyle(probe).color;
        probe.remove();
        return rgb;
      }, ink),
    );
  }
  await things.getByRole("tab", { name: "Things" }).click();
  await page.mouse.move(700, 400);
  await shots(page, "find-field");
});
