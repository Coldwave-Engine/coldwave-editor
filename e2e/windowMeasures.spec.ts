/**
 * The game's window measured against the main frame (frame.css, frame.js), in numbers the browser
 * gives so that they cannot drift: the bar's crumbs and steps, the time over the lanes, and the
 * Profiler's panel.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { changeOnTrial, detectStudioProject, stubStudioEngine } from "./studioFixture";

async function openGame(page: Page) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

/** What a kit token paints as, the way the browser says a colour. */
function ink(page: Page, token: string) {
  return page.evaluate((name) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);
}

test("the bar: the crumb's chevron, Undo and Redo stand where the frame's do", async ({ workbench: page }) => {
  await openGame(page);
  const box = async (name: string) => (await page.getByRole("button", { name, exact: true }).first().boundingBox())!;
  // Undo and Redo 4 apart; from Redo to Desktop the bar's gap, the line and the gap again: 25.
  const [undo, redo, desktop] = [await box("Undo"), await box("Redo"), await box("Desktop")];
  expect(redo.x - (undo.x + undo.width)).toBe(4);
  // Undo where the main frame has it (frames-inter F-rest: 1084.53, Redo 1112.53, Desktop 1161.53).
  expect(undo.x).toBeCloseTo(1084.53, 1);
  expect(desktop.x - (redo.x + redo.width)).toBe(25);
  // The game's name: its chevron 2 after the crumb's gap of 2; the next part 4 after the crumb.
  const crumb = page.getByTestId("studio-game");
  const [chevron, after] = await crumb.evaluate((el) => {
    const icon = el.querySelector("svg")!;
    const name = el.querySelector("b")!.getBoundingClientRect();
    const next = el.parentElement!.children[[...el.parentElement!.children].indexOf(el) + 1] as Element;
    const nextBox = (next.getBoundingClientRect().width ? next : next.nextElementSibling!).getBoundingClientRect();
    return [icon.getBoundingClientRect().left - name.right, nextBox.left - el.getBoundingClientRect().right];
  });
  expect(chevron).toBe(4);
  expect(after).toBeGreaterThanOrEqual(4);
});

test("the time over the lanes is the frame's: 10.5 px words, a mark 10 high each second and 5 each half", async ({
  workbench: page,
}) => {
  await openGame(page);
  const ruler = page.locator("[class*='_ruler_']").filter({ hasText: "0:01" }).first();
  const marks = await ruler.evaluate((el) => {
    const second = [...el.querySelectorAll("span")].find((s) => s.textContent === "0:01")!;
    const tick = getComputedStyle(second, "::before");
    const halves = [...el.querySelectorAll("i")].map((i) => i.getBoundingClientRect().height);
    return {
      size: getComputedStyle(second).fontSize,
      top: getComputedStyle(second).paddingTop,
      tick: [tick.height, tick.backgroundColor],
      halves: halves.length > 0 && halves.every((h) => h === 5),
    };
  });
  expect(marks).toEqual({ size: "10.5px", top: "3px", tick: ["10px", await ink(page, "--ink4")], halves: true });
});

test("the Profiler is the frame's panel: 201 high a row under the ruler, its head in 12 px", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.getByRole("button", { name: "Profiler", exact: true }).click();
  const panel = page.getByTestId("studio-profiler");
  await expect(panel).toBeVisible();
  const at = (await panel.locator("xpath=..").boundingBox())!;
  const ruler = (await page.getByText("Timeline", { exact: true }).locator("xpath=..").boundingBox())!;
  expect(Math.round(at.y - ruler.y)).toBe(23);
  expect(Math.round(at.height)).toBe(201);
  const head = await panel.evaluate((el) => {
    const top = el.firstElementChild!;
    const worst = el.querySelector("caption")!;
    const column = worst.closest("table")!.parentElement!;
    return {
      size: getComputedStyle(top.querySelector("b")!).fontSize,
      line: getComputedStyle(top).borderBottomColor,
      column: getComputedStyle(column).borderLeftColor,
      worst: worst.getBoundingClientRect().left - column.getBoundingClientRect().left,
      ink: getComputedStyle(el).color,
    };
  });
  const [ln2, ink2] = [await ink(page, "--ln2"), await ink(page, "--ink2")];
  expect(head).toEqual({ size: "12px", line: ln2, column: ln2, worst: 17, ink: ink2 });
});

test("the game's menu hangs whole 3 left of the name's button, the button plain while it is open", async ({
  workbench: page,
}) => {
  await openGame(page);
  const crumb = page.getByTestId("studio-game");
  await crumb.click();
  const menu = page.getByRole("menu", { name: "Game" });
  await expect(menu).toBeVisible();
  await crumb.hover();
  const at = await menu.evaluate((el) => ({
    left: el.getBoundingClientRect().left,
    holder: getComputedStyle(el.parentElement!).overflow,
  }));
  const button = (await crumb.boundingBox())!;
  expect(at.left - button.x).toBe(-3);
  // Its line and shadow are not cut by what holds it.
  expect(at.holder).toBe("visible");
  expect(await crumb.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
});

test("the dock's tabs are the window's 12 px beside the code too, and a trial's count is 12", async ({
  workbench: page,
}) => {
  await openGame(page);
  await changeOnTrial(page, ["demo.luau", "demo.toml"]);
  await expect(page.getByText("2 changes on trial", { exact: true }).first()).toBeVisible();
  expect(
    await page
      .getByText("2 changes on trial", { exact: true })
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
  ).toBe("12px");
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  const output = page.getByRole("button", { name: "Output", exact: true });
  await expect(output).toBeVisible();
  expect(await output.evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");
});
