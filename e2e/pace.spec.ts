import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

// The dock's pace line, counted from the pictures that reach the window. Each case holds on a loaded
// machine: the page's timers there send fewer pictures than asked, never more.

const display = (page: Page) => page.getByRole("img", { name: "The game" });
async function pictureDrawn(page: Page, step: number) {
  await expect(display(page)).toHaveAttribute("data-step", String(step));
}

/**
 * The pace's line in the dock at each width: inside the dock, its last word and Why? whole. The counts
 * stand beside it (the step's time and draws, as the frame has them there) wherever the picture is 700
 * or more: the line's quiet words give way to them.
 */
async function wholeAt(page: Page, widths: number[], shot: string) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 862 });
    // The picture's column is measured as it is drawn: wait for its fold at this width.
    await expect
      .poll(() => page.evaluate(() => !!document.querySelector("[data-dock-end]")?.closest("[data-tight]")))
      .toBe(width < 1078);
    const shots = process.env.STUDIO_SHOTS;
    for (const theme of shots && width === 1442 ? (["dark", "light"] as const) : []) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, theme);
      await page.screenshot({ path: `${shots}/${shot}-${theme}.png`, animations: "disabled" });
    }
    const seen = await page.evaluate(() => {
      const line = document.querySelector('[data-testid="studio-pace"]')!;
      const dock = line.parentElement!.parentElement!.getBoundingClientRect();
      const box = (el: Element) => el.getBoundingClientRect();
      const ends = [...line.children].slice(1).map((el) => {
        const b = box(el);
        return (
          b.left >= dock.left && b.right <= dock.right - 12 && (el as HTMLElement).scrollWidth <= Math.ceil(b.width)
        );
      });
      const words = line.firstElementChild as HTMLElement;
      const stats = document.querySelector('[data-testid="studio-stats"]');
      const shown = !!stats && box(stats).width > 0 && box(stats).top < dock.bottom && box(stats).right <= dock.right;
      return {
        ends,
        cut: words.scrollWidth > words.clientWidth,
        shown,
        stats: shown ? (stats as HTMLElement).innerText : null,
        apart: shown ? box(stats!).left - box(line).right : null,
      };
    });
    expect(seen.ends.every(Boolean), `the line's end at ${width}`).toBe(true);
    // The counts stay beside it, as the frame's (its quiet words give way first); only under a
    // picture of 700 (900) do they go.
    expect(seen.shown, `counts beside the line at ${width}`).toBe(width > 1077);
    // Beside it they stand as the frame spaces them: 8, the rule, 8.
    if (seen.shown) expect(seen.apart).toBe(17);
    if (seen.shown) expect(seen.stats).toMatch(/^([\d.]+ ms · )?\d+ draws?$/);
  }
  await page.setViewportSize({ width: 1400, height: 900 });
}

test("while pictures fall behind the dock counts steps and pictures a second, and Why? says where a picture's time goes", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    const costs: Record<number, number> = {};
    // Every 173rd step slow, each a little slower than the one before.
    for (let step = 1; step <= 4000; step++) costs[step] = step % 173 === 0 ? 9 + step / 1000 : 0.4;
    window.__studio.costs = costs;
  });
  await detectStudioProject(page);
  await pictureDrawn(page, 0);
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  // The engine sends 41 pictures a second, every step made: sixty steps a second.
  const send = (stepsPerPicture: number) =>
    page.evaluate((stepsPerPicture) => {
      const w = window as unknown as { __pace?: number };
      if (w.__pace) clearInterval(w.__pace);
      // The steps the game makes go by the clock, as the engine's do; the pictures by a timer.
      const from = window.__studio.step;
      const t0 = performance.now();
      w.__pace = window.setInterval(() => {
        window.__studio.frame(from + Math.floor(((performance.now() - t0) / 1000) * stepsPerPicture * 41));
      }, 1000 / 41);
    }, stepsPerPicture);
  await send(60 / 41);
  const pace = page.getByTestId("studio-pace");
  // A loaded machine's timers send fewer pictures than 41, never more; the steps go by the clock. So the
  // pictures are any count under the steps', and the game is never said to be behind meanwhile.
  await page.evaluate(() => {
    const w = window as unknown as { __said: string[] };
    w.__said = [];
    const note = () => w.__said.push(document.querySelector('[data-testid="studio-pace"]')?.textContent ?? "");
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const line = /^(\d+) steps a second · (\d+) pictures a second, shown here Why\?$/;
  await expect(pace).toHaveText(line, { timeout: 8000 });
  const [, steps, pictures] = (await pace.textContent())!.match(line)!.map(Number);
  expect(steps).toBeGreaterThanOrEqual(57);
  expect(steps).toBeLessThanOrEqual(63);
  expect(pictures).toBeLessThanOrEqual(42);
  await wholeAt(page, [1442, 1100, 900], "R9a-pace");
  await pace.getByRole("button", { name: "Why?" }).click();
  const panel = page.getByRole("region", { name: "Where a picture's time goes" });
  await expect(panel.getByText(/^\d+ pictures a second$/)).toBeVisible();
  await expect(panel.getByText("sent here as text")).toBeVisible();
  await expect(panel.getByText("The game is not late: every step is made", { exact: false })).toBeVisible();
  // Rest frame 9: each part's bar on a track in the second surface, and the Profiler's tab pressed.
  const track = panel.getByText("sent here as text").locator("xpath=following-sibling::span[1]");
  const s2 = await track.evaluate((el) => {
    const i = document.createElement("i");
    i.style.color = "var(--s2)";
    el.append(i);
    const is = getComputedStyle(i).color;
    i.remove();
    return is;
  });
  await expect(track).toHaveCSS("background-color", s2);
  await expect(page.getByRole("button", { name: "Profiler", exact: true })).toHaveAttribute("data-on", "true");

  await panel.getByRole("button", { name: "Close Where a picture's time goes" }).click();
  expect(await page.evaluate(() => (window as unknown as { __said: string[] }).__said)).not.toContainEqual(
    expect.stringContaining("behind"),
  );

  // Now the game itself makes 41 steps a second: it is behind (the count falls from 60 as the ten
  // seconds counted fill with them), and its Why? is the Profiler.
  await send(1);
  const behind = /^(\d+) of 60 steps a second, counted here · behind Why\?$/;
  await expect(pace).toHaveText(behind, { timeout: 15000 });
  // "behind" is never cut, at any width: the quiet words before it give way.
  await wholeAt(page, [1442, 1100, 900], "R9b-behind");
  const late = Number((await pace.textContent())!.match(behind)![1]);
  expect(late).toBeGreaterThanOrEqual(38);
  // The cost row's line is then the whole time a step has.
  await expect(
    page.getByRole("group", { name: "Step cost" }).getByText("the line is 16.7 ms · 60 a second"),
  ).toBeVisible();
  // Its Why? says why, in the dock's panel: the steps a second, where a median step goes
  // (behind.spec.ts holds it to rest frame 10).
  await pace.getByRole("button", { name: "Why?" }).click();
  const why = page.getByRole("region", { name: "Why the game is behind" });
  await expect(why.locator("b").first()).toHaveText(/^\d+ of 60 steps a second$/);
  await expect(why).toContainText("Where a median step goes");
});
