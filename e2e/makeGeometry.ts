/** Make's rows and previews leave the stage's tools and rulers unobstructed. */
import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures";

async function separate(a: Locator, b: Locator) {
  await expect(a).toBeVisible();
  await expect(b).toBeVisible();
  await expect
    .poll(
      async () => {
        const [one, two] = await Promise.all([a.boundingBox(), b.boundingBox()]);
        if (!one || !two) return false;
        return (
          one.x + one.width <= two.x ||
          two.x + two.width <= one.x ||
          one.y + one.height <= two.y ||
          two.y + two.height <= one.y
        );
      },
      { message: "Make and the stage control must have disjoint bounding boxes" },
    )
    .toBe(true);
}

/** Called after each theme has settled, even when no screenshots were requested. */
export async function expectMakeGeometry(page: Page) {
  const tools = page.getByRole("toolbar", { name: "Tools", exact: true });
  const rulers = page.locator('[data-testid="studio-ruler-x"], [data-testid="studio-ruler-y"]');
  for (const overlay of await page.locator('[data-testid="make-steps"], [data-testid="make-seen"]').all()) {
    if (!(await overlay.isVisible())) continue;
    await separate(overlay, tools);
    for (const ruler of await rulers.all()) {
      if (await ruler.isVisible()) await separate(overlay, ruler);
    }
    const camera = page.getByTestId("studio-picture-tag");
    if (await camera.isVisible()) await separate(overlay, camera);
  }
  const picked = page.getByTestId("make-steps").locator('[aria-selected="true"]');
  if (await picked.count()) {
    const ink = await picked.evaluate((el) => getComputedStyle(el).getPropertyValue("--ink").trim());
    // G9 marks the card by its ink outline, in both themes; its surface stays the card's.
    const expected = await picked.evaluate((el, ink) => {
      const sample = document.createElement("span");
      sample.style.color = ink;
      el.append(sample);
      const colour = getComputedStyle(sample).color;
      sample.remove();
      return colour;
    }, ink);
    await expect(picked).toHaveCSS("border-top-color", expected);
    await expect(picked).toHaveCSS("border-top-width", "1px");
    const stage = page.getByTestId("make-chain-stage");
    await expect(stage.locator("..")).toHaveAttribute("data-stage", "");
    await expect(picked.locator("img")).toBeVisible();
  }
}
