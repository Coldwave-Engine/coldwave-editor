/**
 * Why the game is behind, as rest frame 10 draws it (R9b): the dock line's Why? opens the dock's
 * panel with the steps a second, where a median step goes and the worst steps, every time the
 * engine's (`profile.steps`). Measured against the frame at 1442 × 862.
 */
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;
const box = async (of: Locator) => (await of.boundingBox())!;
const tone = (page: Page, name: string) =>
  page.evaluate((name) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

test("behind, Why? opens where a median step goes: the frame's panel, its stack and rows, the worst steps", async ({
  workbench: page,
}) => {
  test.setTimeout(90_000);
  await stubDesktop(page);
  await stubStudioEngine(page);
  // A heavy room: each step about 24 ms of the 16.7 it has, every 97th slower.
  await page.evaluate(() => {
    const costs: Record<number, number> = {};
    for (let step = 1; step <= 4000; step++) costs[step] = step % 97 === 0 ? 31 + step / 1000 : 24 + (step % 7) / 10;
    window.__studio.costs = costs;
  });
  await detectStudioProject(page);
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  // The game makes 41 steps a second: one a picture, 41 pictures a second.
  await page.evaluate(() => {
    const from = window.__studio.step;
    const t0 = performance.now();
    (window as unknown as { __behind?: number }).__behind = window.setInterval(
      () => window.__studio.frame(from + Math.floor(((performance.now() - t0) / 1000) * 41)),
      1000 / 41,
    );
  });
  const pace = page.getByTestId("studio-pace");
  await expect(pace).toHaveText(/of 60 steps a second, counted here · behind Why\?$/, { timeout: 15000 });
  await pace.getByRole("button", { name: "Why?" }).click();
  const panel = page.getByRole("region", { name: "Why the game is behind" });
  await expect(panel.locator("b").first()).toHaveText(/^\d+ of 60 steps a second$/);
  await expect(panel).toContainText(
    /the median step takes 24\.\d ms of the 16\.7 a step has · from the engine's step times, the last \d+ s/,
  );
  // The Profiler's tab stands pressed: the panel is the Profiler's.
  await expect(page.getByRole("button", { name: "Profiler", exact: true })).toHaveAttribute("data-on", "true");

  // Rest frame 10's panel: 852 × 201 from 249, 632; its head 30 with the words at 261, the close 22 at 1073.
  const p = await box(panel);
  expect([Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height)]).toEqual([249, 632, 852, 201]);
  expect(Math.round((await box(panel.locator("b").first())).x)).toBe(261);
  expect(Math.round((await box(panel.getByRole("button", { name: "Close why the game is behind" }))).x)).toBe(1073);
  // The median step's parts on one bar: x 381–779 at y 685, 10 high; the 16.7 ms mark in amber on it.
  const stack = panel.locator("[aria-hidden='true']").filter({ has: page.locator("u") });
  const s = await box(stack);
  expect([Math.round(s.x), Math.round(s.y), Math.round(s.width), Math.round(s.height)]).toEqual([381, 685, 398, 10]);
  await expect(stack.locator("u")).toHaveCSS("background-color", await tone(page, "--amb"));
  // A row a part: the script, physics, the rest; 18 apart from y 707, the name at 261 (110), the
  // track at 381 (398), the median at 789 (64), the part that takes the most in amber.
  const rows = panel.locator("[data-part]");
  await expect(rows.locator("span:first-child")).toHaveText(["demo.luau", "physics", "the rest"]);
  const r0 = await box(rows.first());
  expect([Math.round(r0.x), Math.round(r0.y), Math.round(r0.height)]).toEqual([261, 707, 18]);
  expect(Math.round((await box(rows.nth(1))).y)).toBe(725);
  const cells = await rows.first().evaluate((row) =>
    [...row.children].map((c) => {
      const b = c.getBoundingClientRect();
      return [Math.round(b.left), Math.round(b.width)];
    }),
  );
  expect(cells).toEqual([
    [261, 110],
    [381, 398],
    [789, 64],
  ]);
  await expect(rows.first().locator("span").last()).toHaveCSS("color", await tone(page, "--amb"));
  await expect(panel).toContainText(
    /demo\.luau takes 1\d\.\d ms a step, of the 16\.7 a step has\. Ask Claude about it/,
  );
  // What the step's time does not hold, said as the Profiler says it.
  await expect(panel).toContainText("After each step, and no part of its time: drawing its picture 0.60 ms");
  // The worst steps at the right: rows of 20, 21 apart from y 689, columns at 882, 926, 988.
  await expect(panel.getByText("The worst steps")).toBeVisible();
  const worst = panel.locator("[data-worst]");
  await expect(worst).toHaveCount(5);
  // The list is live while the game plays: a slower step coming moves every row down one. They are
  // measured once the slow step (every 97th) heads the list and the game makes no more steps.
  await expect(worst.first()).toContainText(/^[\d,]+3\d\.\d msdemo\.luau$/);
  await page.evaluate(() => clearInterval((window as unknown as { __behind?: number }).__behind));
  const w0 = await box(worst.first());
  expect([Math.round(w0.x), Math.round(w0.y), Math.round(w0.width), Math.round(w0.height)]).toEqual([
    876, 689, 217, 20,
  ]);
  expect(Math.round((await box(worst.nth(1))).y)).toBe(710);
  const columns = await worst
    .first()
    .evaluate((row) => [...row.children].map((c) => Math.round(c.getBoundingClientRect().left)));
  expect(columns).toEqual([882, 926, 988]);
  await expect(worst.first()).toContainText(/^[\d,]+3\d\.\d msdemo\.luau$/);
  await expect(panel).toContainText(/Each script's sharedemo\.luau \d+%/);
  // The dock line stays whole at 1442 with the step's time and draws beside it, as rest frame 10's:
  // the time in the frame's figures ("23.9 ms"), so the line fits beside the dock's seven tabs.
  const stats = page.getByTestId("studio-stats");
  await expect(stats).toHaveText(/^\d+\.\d ms · \d+ draws/);
  const words = pace.locator("span").first();
  expect(await words.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(pace).toHaveText(/^\d+ of 60 steps a second, counted here · behind Why\?$/);
  await shots(page, "R9b-behind-why");
  // A worst step pressed: the game goes there on the rail.
  const first = Number((await worst.first().locator("span").first().textContent())!.replace(/\D/g, ""));
  await worst.first().click();
  await expect.poll(() => page.evaluate(() => window.__studio.step)).toBe(first);
});
