/**
 * The search in the title bar over a narrow centre column: under 700 across it is its mark and
 * its key alone, as the frame's (.vx-nar), and stands in the middle of the bar's two ends still.
 */
import { expect, stubDesktop, test } from "./fixtures";
import { stubGameRepository } from "./gameRepo";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

async function opened(page: import("@playwright/test").Page, width: number) {
  await page.setViewportSize({ width, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const field = page.locator("[data-find-field]");
  await expect(field).toBeVisible();
  return field;
}

async function middleOfTheEnds(page: import("@playwright/test").Page) {
  const left = (await page.locator('[data-title-item="studio.layout"]').boundingBox())!;
  const right = (await page.locator('[data-title-item="studio.steps"]').boundingBox())!;
  return (left.x + left.width + right.x) / 2;
}

test("over a centre column 700 or wider the search says its words, 320 across", async ({ workbench: page }) => {
  const field = await opened(page, 1442);
  await expect(field.getByText("Search things, assets and actions")).toBeVisible();
  const box = (await field.boundingBox())!;
  expect(box.width).toBe(320);
  await expect(field).toHaveAttribute("title", /^Find anything {2}/);
});

test("over a centre column under 700 the search is its mark and key alone, in the middle of the bar's ends", async ({
  workbench: page,
}) => {
  // 1200 wide: the picture's column is 610, as the frame's at 1200.
  const field = await opened(page, 1200);
  await expect(field).toHaveAttribute("data-narrow", "true");
  await expect(field.getByText("Search things, assets and actions")).toBeHidden();
  await expect(field).toHaveAccessibleName("Search things, assets and actions");
  const box = (await field.boundingBox())!;
  expect(box.width).toBeLessThan(80);
  await expect
    .poll(async () => {
      const at = (await field.boundingBox())!;
      return Math.abs(at.x + at.width / 2 - (await middleOfTheEnds(page)));
    })
    .toBeLessThanOrEqual(1);
  // Wider again, its words come back.
  await page.setViewportSize({ width: 1442, height: 862 });
  await expect(field.getByText("Search things, assets and actions")).toBeVisible();
});

/**
 * What the frame's bar gives the search at a window this wide (frame.js `layout`, frame.css
 * `.vx-find`): by the centre column, which is the window without the right column and its line,
 * and without the left column and its line or, under 1180, the rail (whose line is inside its 36).
 */
function searchAt(width: number): number | "mark" {
  const centre = width - (width < 1180 ? 36 + 1 : 248 + 1) - (width < 1040 ? 300 : 340) - 1;
  if (centre < 700) return "mark";
  return width < 1040 ? 150 : width < 1180 ? 220 : 320;
}

for (const name of ["acme-api", "the-lantern-keepers-long-night"])
  test(`from 900 to 1442 wide the search follows the centre column, and nothing in the bar overlaps, for a game named ${name}`, async ({
    workbench: page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1442, height: 862 });
    await stubDesktop(page);
    await page.evaluate(async (name) => {
      const path = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ path);
      useProject.setState({ project: { ...useProject.getState().project, name } });
    }, name);
    await stubStudioEngine(page);
    // A game in a repository: the bar's left end with every crumb it can have here.
    await stubGameRepository(page, {});
    await detectStudioProject(page);
    const field = page.locator("[data-find-field]");
    await expect(field).toBeVisible();
    await expect(page.getByTestId("studio-repo")).toBeVisible();
    const widths = [1442, 1290, 1289, 1180, 1179, 1078, 1077, 1076, 1040, 1039, 1038, 1037, 1036, 1020, 1001];
    for (let w = 1440; w >= 900; w -= 20) widths.push(w);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 862 });
      const want = searchAt(width);
      // Where the bar's two ends leave less than that (a long name), it is as wide as fits, 12 clear each side.
      const fits = async () => {
        const left = (await page.locator('[data-title-item="studio.layout"]').boundingBox())!;
        const right = (await page.locator('[data-title-item="studio.steps"]').boundingBox())!;
        return Math.floor(right.x - (left.x + left.width) - 2 * 4 - 2 * 12);
      };
      await expect
        .poll(async () => {
          if ((await field.getAttribute("data-narrow")) === "true") return "mark";
          const across = Math.round((await field.boundingBox())!.width);
          const room = await fits();
          return want !== "mark" && room < want && Math.abs(across - room) <= 1 ? want : across;
        }, `the search at ${width} wide`)
        .toBe(want);
      if (name === "acme-api" && want !== "mark") expect(await fits()).toBeGreaterThanOrEqual(want);
      // The picture's tools fold at the same width as the search does: one measure of the column.
      const tools = page.getByRole("toolbar", { name: "Tools" });
      if (want === "mark") await expect(tools).toHaveAttribute("data-tight", "");
      else await expect(tools).not.toHaveAttribute("data-tight", "");
      if (want === "mark") {
        await expect(field.getByText("Search things, assets and actions")).toBeHidden();
        expect((await field.boundingBox())!.width, `the mark at ${width} wide`).toBeLessThan(80);
      }
      // Every button of the bar, left to right: each ends before the next begins, inside the window.
      const boxes = await page.evaluate(() => {
        const bar = document.querySelector("[data-title-item]")!.parentElement!;
        return [...bar.querySelectorAll("button")]
          .filter((b) => b.getClientRects().length > 0)
          .map((b) => {
            const r = b.getBoundingClientRect();
            return { name: b.getAttribute("aria-label") ?? b.textContent ?? "", left: r.left, right: r.right };
          })
          .sort((a, b) => a.left - b.left);
      });
      expect(boxes.length).toBeGreaterThanOrEqual(10);
      for (let i = 0; i < boxes.length; i++) {
        const at = boxes[i]!;
        const next = boxes[i + 1];
        expect(at.left, `${at.name} at ${width} wide`).toBeGreaterThanOrEqual(0);
        expect(at.right, `${at.name} at ${width} wide`).toBeLessThanOrEqual(width);
        if (next)
          expect(at.right, `${at.name} before ${next.name} at ${width} wide`).toBeLessThanOrEqual(next.left + 0.5);
      }
      // The search in the middle of what the bar's two ends leave.
      const box = (await field.boundingBox())!;
      expect(
        Math.abs(box.x + box.width / 2 - (await middleOfTheEnds(page))),
        `the middle at ${width} wide`,
      ).toBeLessThanOrEqual(1);
    }
  });
