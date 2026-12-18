import { expect } from "@playwright/test";
import assert from "node:assert/strict";

export async function checkHeaderFlow(page, origin, output, merged = true) {
  await page.goto(origin + "/fixture");
  const frame = page.frames().find((item) => item.url().endsWith("/index.html"));
  const rectangle = frame.getByRole("button", { name: "Rectangle", exact: true });
  await expect(rectangle).toBeEnabled();
  const samples = [];
  for (const width of [1400, 640, 390, 240]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        frame
          .locator(".excalidraw__canvas.interactive")
          .evaluate((canvas) => Math.round(canvas.getBoundingClientRect().width)),
      )
      .toBe(width);
    await expect
      .poll(() =>
        frame
          .locator(".excalidraw__canvas.interactive")
          .evaluate((canvas) => Math.round(canvas.getBoundingClientRect().bottom)),
      )
      .toBe(900);
    const layout = await frame.evaluate(() => {
      const header = document.querySelector("header");
      const canvas = document.querySelector(".excalidraw__canvas.interactive");
      const tools = document.querySelector('[role="toolbar"]');
      const rect = (element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      };
      return {
        header: rect(header),
        canvas: rect(canvas),
        tools: rect(tools),
        floatingTools: !header.contains(tools),
        documentWidth: document.documentElement.scrollWidth,
        controlsOutside: [...header.querySelectorAll("button")]
          .filter((button) => {
            const box = button.getBoundingClientRect();
            return box.width && (box.x < 0 || box.right > innerWidth + 1);
          })
          .map((button) => button.getAttribute("aria-label")),
      };
    });
    if (merged) {
      assert.equal(layout.floatingTools, true);
      assert.ok(layout.header.height <= 40);
      assert.ok(Math.abs(layout.canvas.y - layout.header.height) <= 1, JSON.stringify(layout));
      assert.ok(layout.documentWidth <= width + 1, JSON.stringify(layout));
      assert.deepEqual(layout.controlsOutside, []);
    }
    await page.screenshot({ path: `${output}/header-${merged ? "after" : "before"}-${width}.png` });
    samples.push({ width, ...layout });
  }
  if (merged) {
    await page.setViewportSize({ width: 1400, height: 900 });
    await rectangle.click();
    await expect(rectangle).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(600, 350);
    await page.mouse.down();
    await page.mouse.move(800, 500, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 1);
    await frame.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction(() => fixture.completedSaves > 0 && !fixture.dirty);
    await frame.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 0);
    await page.evaluate(() => {
      fixture.holdNextHistory = true;
    });
    await frame.getByRole("button", { name: "Redo", exact: true }).click();
    await page.waitForFunction(() => fixture.heldHistory);
    const savesBefore = await page.evaluate(() => fixture.documentSaveAttempts);
    await frame.getByRole("button", { name: "Save", exact: true }).click();
    assert.equal(
      await page.evaluate(() => fixture.documentSaveAttempts),
      savesBefore,
      "Save must wait locally while native history owns the lifecycle barrier",
    );
    await page.evaluate(() => fixture.releaseHistory());
    await page.waitForFunction(
      () => JSON.parse(fixture.text).scene.elements.length === 1 && !fixture.dirty && fixture.completedSaves === 2,
    );
    await expect(frame.getByRole("alert")).toHaveCount(0);
    await frame.getByRole("button", { name: "Export", exact: true }).click();
    await expect(frame.getByRole("menuitem", { name: "Export SVG", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  if (merged) await checkCancelledGestureSave(page, origin, output);
  return {
    merged,
    samples,
    keyboardDismissal: merged,
    retainedDrawingAndHistory: merged,
    rapidRedoSave: merged,
    cancelledGestureSave: merged,
  };
}

async function checkCancelledGestureSave(page, origin, output) {
  for (const history of [false, true]) {
    await page.goto(origin + "/fixture?strict-recovery");
    const frame = page.frames().find((item) => item.url().endsWith("/index.html"));
    const rectangle = frame.getByRole("button", { name: "Rectangle", exact: true });
    await expect(rectangle).toBeEnabled();
    await rectangle.click();
    await page.mouse.move(600, 350);
    await page.mouse.down();
    await page.mouse.move(800, 500, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 1);
    await frame.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction(() => fixture.completedSaves === 1 && fixture.recovery.record === null);
    const saved = await page.evaluate(() => fixture.text);
    await rectangle.click();
    await page.mouse.move(900, 650);
    await page.mouse.down();
    await page.waitForFunction(
      () =>
        fixture.recovery.record?.pending && JSON.parse(fixture.recovery.record.draftText).scene.elements.length === 2,
    );
    await page.mouse.up();
    await page.waitForFunction(() => [...fixture.frames.values()].every((frame) => !frame.pending));
    if (history) {
      await frame.getByRole("button", { name: "Undo", exact: true }).click();
      await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 0);
      await frame.getByRole("button", { name: "Redo", exact: true }).click();
    }
    await frame.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction(() => fixture.completedSaves === 2 && fixture.recovery.record === null);
    assert.equal(await page.evaluate(() => fixture.text), saved);
    await expect(rectangle).toBeEnabled();
    await expect(frame.getByRole("alert")).toHaveCount(0);
  }
  await page.screenshot({ path: `${output}/cancelled-gesture-redo-save.png` });
}
