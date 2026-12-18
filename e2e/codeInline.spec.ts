/**
 * Code's inline layer: a tuning number shown in the text with what it runs at and
 * scrubbed with ⌥ and a drag, in a script and in the project file; what a line last wrote at its
 * end, for the picked thing. On the stubbed game, the engine's answers in its words.
 */
import { box, openCode, openScript, shots } from "./codeFixture";
import { caretOn, line, lineOf, pick, sets, SET_VY, SET_X, text, TUNED, tunedGame } from "./codeInlineFixture";
import { expect, test } from "./fixtures";

test.setTimeout(60_000);

test("a tuning number stands in the text at what it runs, and ⌥ and a drag scrubs it while the game runs", async ({
  workbench: page,
}) => {
  await openCode(page, TUNED);
  await tunedGame(page);
  await openScript(page);
  const name = text(page).locator('.cm-studio-tuned[data-tuning="speed"]');
  const value = text(page).locator('.cm-studio-tuned-value[data-tuning="speed"]');
  // The name is marked, and after it the value the game runs with now (52), not the file's 48.
  await expect(name).toHaveText("tuning.speed");
  await expect(value).toHaveText("52◆");
  // A drag with no ⌥ is the text's own: it selects, and the game is not asked anything.
  const at = await box(name);
  await page.mouse.move(at.x + 4, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y + at.height / 2, { steps: 6 });
  await page.mouse.up();
  expect(await sets(page)).toEqual([]);
  await page.keyboard.press("ArrowRight");
  // With ⌥: each 4 pixels is a notch the game takes at once, through tuning.set.
  await page.keyboard.down("Alt");
  await page.mouse.move(at.x + 4, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + 44, at.y + at.height / 2, { steps: 10 });
  await expect(value).toHaveText("62◆");
  await expect(value).toHaveAttribute("data-scrubbing", "");
  await expect.poll(() => sets(page).then((s) => s.at(-1))).toEqual(["speed", 62]);
  await shots(page, "c1-scrub");
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(value).not.toHaveAttribute("data-scrubbing");
  // Nothing of the text changed: the number is the game's, not the file's.
  const own = await line(page, "tuning.speed").evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".cm-studio-tuned-value").forEach((chip) => chip.remove());
    return copy.textContent;
  });
  expect(own).toBe('    x += input.get(0, "move_x") * tuning.speed * dt');
  // The project file says that its 48 runs at 62 now, and its number scrubs the same way.
  const files = page.getByRole("listbox", { name: "The game's files" });
  await files.locator('[data-file="game.toml"]').click();
  const written = text(page).locator('.cm-studio-tuned[data-tuning="speed"]');
  await expect(written).toHaveText("48");
  await expect(text(page).locator('.cm-studio-tuned-value[data-tuning="speed"]')).toHaveText("runs at 62");
  const number = await box(written);
  await page.keyboard.down("Alt");
  await page.mouse.move(number.x + 2, number.y + number.height / 2);
  await page.mouse.down();
  await page.mouse.move(number.x - 38, number.y + number.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect.poll(() => sets(page).then((s) => s.at(-1))).toEqual(["speed", 52]);
  await expect(text(page).locator('.cm-studio-tuned-value[data-tuning="speed"]')).toHaveText("runs at 52");
});

test("what a line last wrote stands at its end, for the picked thing, as the engine says", async ({
  workbench: page,
}) => {
  await openCode(page, TUNED);
  // Who wrote the player's fields last: the script's lines that set them, with what they wrote.
  await page.evaluate(
    ({ x, vy }) => {
      const h = window.__ipc.handlers;
      const plain = { function: "move", callers: [], system: null, first: 0, writes: 1, old: null };
      h.engine_blame_value = ({ entity, component, field }) => {
        const asked = `${entity as string}/${component as string}.${field as string}`;
        const by = (line: number, value: number) => ({
          kind: "script",
          file: "demo.luau",
          line,
          ...plain,
          last: window.__studio.step,
          new: { kind: "number", value },
        });
        const writer =
          asked === "e3.0/Transform.x"
            ? by(x, 412.5)
            : asked === "e3.0/Player.vy"
              ? by(vy, -312)
              : { kind: "scene", file: "demo.toml", line: 5, ...plain, last: 0, new: { kind: "number", value: 1 } };
        return { step: window.__studio.step, value: writer.new, since: 0, writer, history: [] };
      };
    },
    { x: lineOf(TUNED, SET_X), vy: lineOf(TUNED, SET_VY) },
  );
  await openScript(page);
  // No thing picked: the line the caret is on says what would stand there.
  await caretOn(page, line(page, SET_X.trim()));
  const none = text(page).locator(".cm-studio-wrote-none");
  await expect(none).toHaveText("pick a thing to see what this line wrote to it");
  await expect(line(page, SET_X.trim())).toContainText("pick a thing");
  // The player picked: each line that set one of its fields ends with what it wrote; one whose
  // field another file wrote last (the scene's y) says nothing.
  await pick(page, "e3.0");
  const wrote = (has: string) => line(page, has).locator(".cm-studio-wrote-value");
  await expect(wrote(SET_X.trim())).toHaveText("412.5");
  await expect(wrote(SET_VY.trim())).toHaveText("−312");
  await expect(line(page, 'set(player, "Transform", "y"').locator(".cm-studio-wrote")).toHaveCount(0);
  await expect(none).toHaveCount(0);
  await expect(wrote(SET_X.trim())).toHaveAttribute(
    "title",
    "What this line last wrote to player, as the engine says (x)",
  );
  // As the frame sets it: at the right of the text's column, 12 from its edge, the value and then
  // a quiet Why?, on the line's own row.
  const end = line(page, SET_X.trim()).locator(".cm-studio-wrote");
  const row = await box(line(page, SET_X.trim()));
  const at = await box(end);
  expect(Math.round(row.x + row.width - (at.x + at.width))).toBe(12);
  expect(Math.abs(at.y - row.y)).toBeLessThanOrEqual(1);
  await expect(end.getByRole("button", { name: "Why?" })).toBeVisible();
  await shots(page, "c1-line-values");
  // Its Why? hangs the answer under that line.
  await end.getByRole("button", { name: "Why?" }).click();
  await expect(page.getByTestId("studio-code-peek")).toHaveAttribute("data-peek", "value");
  await expect(page.getByTestId("studio-code-peek")).toContainText("player · Transform.x is 412.5 at step 0");
  await expect(page.getByTestId("studio-code-peek")).toContainText(
    `demo.luau:${lineOf(TUNED, SET_X)}, this line, at step 0`,
  );
  await expect(page.getByTestId("studio-code-peek")).toContainText("you are here");
  await shots(page, "c1-why-value");
  await page.keyboard.press("Escape");
  // An edit not yet saved: the lines may no longer be the ones the engine named, so nothing is said.
  await caretOn(page, line(page, SET_X.trim()));
  await page.keyboard.type("-- ");
  await expect(text(page).locator(".cm-studio-wrote")).toHaveCount(0);
});
