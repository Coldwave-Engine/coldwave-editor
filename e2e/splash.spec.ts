import { expect, test, type Page } from "@playwright/test";

const SHOTS = process.env.STUDIO_SHOTS;

/** The page with the app bundle held back, so the launch splash stays for the test to look at. */
async function held(page: Page, theme: "dark" | "light", reducedMotion = true) {
  await page.emulateMedia({ reducedMotion: reducedMotion ? "reduce" : "no-preference" });
  await page.addInitScript((theme) => localStorage.setItem("openidea.theme", JSON.stringify({ theme })), theme);
  await page.route("**/src/main.tsx", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "await new Promise(() => {});" }),
  );
  await page.goto("/", { waitUntil: "commit" });
  const splash = page.locator("#splash");
  await splash.waitFor({ state: "attached" });
  // The splash is upstream's sheet and then ours over it, rule for rule: until ours has arrived
  // the bar is upstream's accent. A window paints nothing before both; a read here must wait too.
  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].every((link) => link.sheet !== null),
  );
  await page.evaluate(() => document.fonts.ready);
  return splash;
}

for (const [theme, name] of [
  ["dark", "dusk"],
  ["light", "dawn"],
] as const) {
  test(`the launch splash shows the mark and the name (${name})`, async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    const splash = await held(page, theme);
    await expect(splash.getByRole("img", { name: "Coldwave" })).toBeVisible();
    await expect(splash.locator(".splash-mark path")).toHaveCount(3);
    await expect(splash.getByRole("progressbar", { name: "Loading" })).toBeVisible();
    // No step is running that the splash could name, and no version is known yet: both stay empty.
    await expect(splash.locator(".splash-status")).toHaveText("");
    await expect(splash.locator(".splash-version")).toHaveText("");
    expect(requests.filter((url) => !url.startsWith("http://localhost:"))).toEqual([]);
    // The brand's ice on dark and ink on light, for the mark, the name and the bar: never the theme's accent.
    const brand = theme === "dark" ? "rgb(211, 229, 238)" : "rgb(10, 14, 19)";
    const fill = await splash.locator(".splash-bar > i").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(fill).toBe(brand);
    const word = await splash.locator(".splash-word").evaluate((el) => getComputedStyle(el).fill);
    expect(word).toBe(brand);
    const mark = await splash.locator(".splash-blade").evaluate((el) => getComputedStyle(el).fill);
    expect(mark).toBe(brand);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/splash-${name}.png`, animations: "disabled" });
  });
}

test("with reduced motion nothing slides: the settled picture shows at once", async ({ page }) => {
  const splash = await held(page, "dark");
  await expect(splash.locator(".splash-cut")).toBeHidden();
  for (const part of [".splash-blade", ".splash-arc-top", ".splash-arc-bottom", ".splash-word", ".splash-foot"]) {
    const style = await splash
      .locator(part)
      .evaluate((el) => ({ animation: getComputedStyle(el).animationName, opacity: getComputedStyle(el).opacity }));
    expect(style, part).toEqual({ animation: "none", opacity: "1" });
  }
});

test("with motion the blade, the two arcs and the name animate in", async ({ page }) => {
  const splash = await held(page, "dark", false);
  const name = (part: string) => splash.locator(part).evaluate((el) => getComputedStyle(el).animationName);
  expect(await name(".splash-blade")).toBe("splash-blade");
  expect(await name(".splash-arc-top")).toBe("splash-arc-top");
  expect(await name(".splash-arc-bottom")).toBe("splash-arc-bottom");
  expect(await name(".splash-word")).toBe("splash-rise");
});

test("the splash leaves as soon as the workbench is ready, mid-animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // On the page's own clock: when the workbench's Project tree is first there, and when the
  // splash is gone (the boot says so: openidea:boot-ready). Wall time from the start would
  // measure the machine, not the splash.
  await page.addInitScript(() => {
    const at: Record<string, number> = {};
    (window as unknown as { __splashAt: Record<string, number> }).__splashAt = at;
    window.addEventListener("openidea:boot-ready", () => (at.gone = performance.now()));
    new MutationObserver(() => {
      if (at.ready === undefined && document.querySelector('[role="tree"][aria-label="Project"]'))
        at.ready = performance.now();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/");
  await expect(page.locator("#splash")).toHaveCount(0);
  await expect(page.getByRole("tree", { name: "Project" })).toBeVisible();
  const at = await page.evaluate(() => (window as unknown as { __splashAt: Record<string, number> }).__splashAt);
  // The whole entrance runs for about 2.6 s; the splash does not wait for it: it is gone a moment
  // (its fill, a fade of 200 ms, two frames) after the workbench is there.
  expect(at.gone! - at.ready!).toBeGreaterThanOrEqual(0);
  expect(at.gone! - at.ready!).toBeLessThan(2_600);
});
