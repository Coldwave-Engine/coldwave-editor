/**
 * The landing's bar and foot measured against the frame (home.html, w1; frame.css .vx-find,
 * .vx-dock, .vx-lk), in numbers the browser gives, so that they cannot drift.
 */
import { expect, test } from "./fixtures";
import { stubHome, theme } from "./homeFixture";

/** What a kit token paints as, the way the browser says a colour. */
function ink(page: import("@playwright/test").Page, token: string) {
  return page.evaluate((name) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);
}

test("the landing's find, Open a folder… and foot stand where the frame draws them", async ({ workbench: page }) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubHome(page);
  const land = page.getByTestId("start-landing");
  await expect(land).toBeVisible();
  await theme(page, "dark");

  // The find field: 8 inside each end, so ⌘K ends 9 from its right edge (1 of it is the line).
  const find = page.getByRole("button", { name: "Find a game, a template or an action" });
  const [box, cap, radius] = await find.evaluate((el) => {
    const at = el.getBoundingClientRect();
    const key = [...el.querySelectorAll("span")].find((s) => s.textContent === "⌘K")!.getBoundingClientRect();
    return [at.right, key.right, getComputedStyle(el).borderTopLeftRadius];
  });
  expect(box - cap).toBe(9);
  expect(radius).toBe("6px");

  // Open a folder…: its figures one width as the window's, so it is the frame's 128.47 wide.
  const folder = page.getByRole("button", { name: "Open a folder…" }).first();
  const open = await folder.evaluate((el) => {
    const at = el.getBoundingClientRect();
    return { left: at.left, right: at.right, numeric: getComputedStyle(el).fontVariantNumeric };
  });
  expect(open.numeric).toBe("tabular-nums");
  expect(open.right).toBe(1431);
  expect(open.left).toBeCloseTo(1302.53, 1);

  // The foot: the dock's own ground and the body's type; its words 6 under its top, the path in --ink.
  const [ground, strong] = [await ink(page, "--s2"), await ink(page, "--ink")];
  const foot = await land.getByText("Your games are in").evaluate((words) => {
    const dock = words.parentElement!;
    const path = words.querySelector("span")!;
    const style = getComputedStyle(dock);
    return {
      ground: style.backgroundColor,
      size: style.fontSize,
      gap: style.columnGap,
      under: words.getBoundingClientRect().top - dock.getBoundingClientRect().top,
      path: getComputedStyle(path).color,
    };
  });
  expect(foot).toEqual({ ground, size: "12px", gap: "16px", under: 6, path: strong });
});
