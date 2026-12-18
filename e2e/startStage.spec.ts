/**
 * A finished game playing on the start screen's stage: the engine sends no PNG for a picture
 * that is the one shown already (`same`), and the stage keeps what it shows. It had put an
 * empty picture in, a broken image that flashed on every unchanged frame of every template.
 */
import { expect, test } from "./fixtures";
import { stubHome } from "./homeFixture";

test("the stage keeps its picture through frames that are the same, and stands still while nothing changes", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubHome(page, { noGames: true, noAgent: true });
  // The engine's stream as a playing game sends it: a picture, then pictures the same as it
  // (no PNG), then another picture, then the same again.
  await page.evaluate(() => {
    window.__ipc.handlers.engine_play = ({ onEvent }) => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [64, 36];
      const draw = (colour: string) => {
        const pen = canvas.getContext("2d")!;
        pen.fillStyle = colour;
        pen.fillRect(0, 0, 64, 36);
        return canvas.toDataURL("image/png").split(",")[1]!;
      };
      const frame = (step: number, png: string) =>
        window.__ipc.send(onEvent, {
          kind: "frame",
          step,
          width: 64,
          height: 36,
          png,
          ms: 1,
          sentAt: Date.now(),
          view: null,
          ...(png ? {} : { same: true }),
        });
      const [first, second] = [draw("#3a6"), draw("#a36")];
      frame(1, first);
      for (let step = 2; step <= 12; step++) setTimeout(() => frame(step, step === 7 ? second : ""), step * 40);
      return null;
    };
  });
  // Another finished game picked: it plays on the stage with that stream.
  await page
    .getByRole("option", { name: /^Breaker/ })
    .first()
    .click();
  const stage = page.getByTestId("start-play");
  const picture = stage.locator("img");
  await expect(stage).toHaveAttribute("data-stage", "playing");
  // Watch the picture from now on: every source it takes, and whether it is put in again.
  await page.evaluate(() => {
    const seen = { sources: [] as string[], mounts: 0 };
    (window as unknown as { __stage: typeof seen }).__stage = seen;
    const stage = document.querySelector('[data-testid="start-play"]')!;
    new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === "attributes") seen.sources.push((change.target as HTMLImageElement).src);
        for (const node of change.addedNodes) if ((node as Element).tagName === "IMG") seen.mounts++;
      }
    }).observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  });
  // The stream has ended at step 12: the second picture stands, whole.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __stage: { sources: string[] } }).__stage.sources.length))
    .toBeGreaterThan(0);
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(64);
  const seen = await page.evaluate(
    () => (window as unknown as { __stage: { sources: string[]; mounts: number } }).__stage,
  );
  // Never an empty picture, and the picture was never put in again: one source per picture.
  expect(seen.sources.filter((src) => !src.startsWith("blob:"))).toEqual([]);
  expect(seen.sources).toHaveLength(1);
  expect(seen.mounts).toBe(0);

  // Standing still: in five seconds the stage takes no other source and the landing asks the
  // host nothing.
  const before = await page.evaluate(() => window.__ipc.calls.length);
  await page.waitForTimeout(5000);
  const after = await page.evaluate(() => ({
    calls: window.__ipc.calls.slice(0).map((c) => c.cmd),
    sources: (window as unknown as { __stage: { sources: string[] } }).__stage.sources.length,
  }));
  expect(after.calls.slice(before)).toEqual([]);
  expect(after.sources).toBe(1);
  expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(64);
});
