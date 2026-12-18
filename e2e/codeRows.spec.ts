/**
 * The code frames' rows held to the pixel (code.html 1, 2 and 4, at 1442 × 862): what each
 * measures is the frame's, so the place, the size and the words cannot drift.
 */
import { box, look, openCode, openScript, SCRIPT, shots, tone } from "./codeFixture";
import { expect, test } from "./fixtures";

test.setTimeout(60_000);

test("C1: the files' column stands 1 in from the window's edge, the outline at 543, and the text scrolls on a thumb of 3", async ({
  workbench: page,
}) => {
  await openCode(page);
  await openScript(page);
  // The column's words and the Find field where code frame 1 has them: "Files" from 14 (its box
  // from 13), the field's edge at 9, its right still at 239.
  const files = page.getByRole("tab", { name: "Files", exact: true });
  expect(Math.round((await box(files)).x)).toBe(13);
  const find = page
    .locator("label")
    .filter({ has: page.getByPlaceholder("Find") })
    .first();
  const field = await box(find);
  expect([Math.round(field.x), Math.round(field.x + field.width)]).toEqual([9, 240]);
  // What the file touches: its line at y 543, the pane 318 to the frame's edge.
  const touches = page.getByTestId("studio-touches");
  expect(Math.round((await box(touches)).y)).toBe(543);
  // The text's thumb: 3 wide in the fourth surface, 2 clear of the seam (x 1096–1098).
  const thumb = page.locator("[data-editor-area] .cm-openidea-overviewThumb");
  const at = await box(thumb);
  expect([Math.round(at.x), Math.round(at.width)]).toEqual([1096, 3]);
  expect(await look(thumb, "backgroundColor")).toBe(await tone(thumb, "--s4"));
  await shots(page, "C1-code");
});

test("C2: the dock's words are 12 as the Game layout's, and the caret's place runs straight into the stop's line", async ({
  workbench: page,
}) => {
  await openCode(page);
  await openScript(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  const at = 1 + SCRIPT.split("\n").findIndex((l) => l.includes("vy -= TUNING.gravity"));
  const caller = 1 + SCRIPT.split("\n").findIndex((l) => l.trim() === "move(player, dt)");
  await page.evaluate(({ at, caller }) => window.__studio.holdAt(at, 257, "player", "move", caller), { at, caller });
  const dock = page.getByTestId("studio-code-dock");
  const output = dock.getByRole("button", { name: "Output", exact: true });
  expect(await look(output, "fontSize")).toBe("12px");
  // "Output" is 37 wide in code frame 2, as in the Game layout's dock.
  expect(Math.round((await box(output)).width)).toBeLessThanOrEqual(39);
  // "29:1 · engine r185 · the rest of step 257 waits": one sentence, no gap after the place.
  const place = page.getByTestId("studio-caret-place");
  await expect(place).toHaveText(`${at}:1`);
  const line = page.getByTestId("studio-stop-line").filter({ visible: true });
  const p = await box(place);
  const l = await box(line);
  expect(Math.round(l.x - (p.x + p.width))).toBe(0);
  await shots(page, "C2-stopped");
});
