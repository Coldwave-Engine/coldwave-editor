/**
 * Code's keys: Why? as a peek under the
 * line (⌥W), Keep and Not this one for the change under the caret (⌥K ⌥N), the next and the
 * previous change on trial (⌥↓ ⌥↑), and the line pointed at in the conversation (⌘L). On the
 * stubbed game, the engine's answers in its words.
 */
import { box, openCode, openScript, SCRIPT, shots } from "./codeFixture";
import { caretOn, lastCall, line, lineOf, pick, SET_X, text, TUNED, tunedGame } from "./codeInlineFixture";
import { expect, ipcCalls, test } from "./fixtures";
import { changeOnTrial } from "./studioFixture";
import { stubTrialTexts } from "./trialFixture";

test.setTimeout(60_000);

test("⌥W asks Why? of what the caret is on and the answer hangs under the line; ⌥W again or Esc shuts it", async ({
  workbench: page,
}) => {
  await openCode(page, TUNED);
  await tunedGame(page);
  await openScript(page);
  const peek = page.getByTestId("studio-code-peek");
  // A tuning number: the game card's answer, under the line, with Code still in front.
  const reads = line(page, "tuning.speed");
  await caretOn(page, reads);
  await page.keyboard.press("Alt+KeyW");
  await expect(peek).toHaveAttribute("data-peek", "tuning");
  await expect(peek.getByTestId("studio-tuning-why")).toContainText("tuning.speed is 52");
  await expect(peek.locator('[data-why="read"]')).toContainText("demo.luau:30");
  expect((await box(peek)).y).toBeGreaterThanOrEqual((await box(reads)).y + (await box(reads)).height - 1);
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  await shots(page, "c1-why-peek");
  // ⌥W again on the same line shuts it.
  await page.keyboard.press("Alt+KeyW");
  await expect(peek).toHaveCount(0);
  // A part's field with no thing picked: one line says why there is no answer; Esc shuts it.
  const setX = line(page, SET_X.trim());
  await caretOn(page, setX);
  await page.keyboard.press("Alt+KeyW");
  await expect(peek).toHaveAttribute("data-peek", "nothing");
  await expect(peek).toHaveText("Pick a thing in the game to ask why its Transform.x is what it is");
  await page.keyboard.press("Escape");
  await expect(peek).toHaveCount(0);
  // The player picked: who wrote its x last, from the engine's record, and the line to open.
  await pick(page, "e3.0");
  await caretOn(page, setX);
  await page.keyboard.press("Alt+KeyW");
  await expect(peek).toHaveAttribute("data-peek", "value");
  await expect(peek.getByTestId("studio-why")).toBeVisible();
  await expect(peek.getByTestId("studio-why")).toContainText(/^player · Transform\.x is \S+ at step 0, 0:00\.0/);
  await expect(peek).toContainText("Written bydemo.toml:5 at step 0");
  // As wide as the text's column, from the text's left edge.
  const textAt = await box(text(page).locator(".cm-content"));
  expect(Math.abs((await box(peek)).x - textAt.x)).toBeLessThanOrEqual(6);
  // The peek asks with the value's history; the lines' ends (lineWrote.ts) ask of every field the
  // script sets, with none, whenever they are read again: the peek's question is the last with one.
  const asked = (await ipcCalls(page, "engine_blame_value")).filter((c) => (c.history as number) > 0);
  expect(asked.at(-1)).toMatchObject({ entity: "e3.0", component: "Transform", field: "x" });
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  // A line with nothing the game can say why of.
  await caretOn(page, line(page, "-- Centre and size"));
  await page.keyboard.press("Alt+KeyW");
  await expect(peek).toHaveAttribute("data-peek", "nothing");
  await expect(peek).toContainText("Nothing here the game can say why of");
});

test("⌥K and ⌥N decide the change on trial under the caret; ⌥↓ and ⌥↑ go to the next and the one before", async ({
  workbench: page,
}) => {
  const lines = SCRIPT.split("\n");
  const at = lines.findIndex((l) => l.startsWith("state.score"));
  const now = [
    ...lines.slice(0, at + 1),
    "state.best = state.best or 0",
    ...lines.slice(at + 1, at + 3),
    "-- a second change",
    ...lines.slice(at + 3),
  ].join("\n");
  await openCode(page, now);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: SCRIPT, after: now, added: 2, removed: 0 },
  });
  // A host that decides one change by itself (engine_trial_keep_change and _discard_change).
  await page.evaluate(async () => {
    const bindings = "/src/bindings.ts";
    const { commands } = await import(/* @vite-ignore */ bindings);
    const decided = (cmd: string) => (path: string, change: Record<string, number>) => {
      window.__ipc.calls.push({ cmd, args: { path, change } });
      return Promise.resolve({ status: "ok", data: { step: 1, files: [{ path, kind: "changed" }] } });
    };
    commands.engineTrialKeepChange = decided("engine_trial_keep_change");
    commands.engineTrialDiscardChange = decided("engine_trial_discard_change");
  });
  await openScript(page);
  await changeOnTrial(page, ["demo.luau"]);
  const heads = text(page).locator(".cm-studio-trial-head");
  await expect(heads).toHaveCount(2);
  const caret = page.getByTestId("studio-caret-place");
  // On a line no change stands in, ⌥K decides nothing and says why.
  await caretOn(page, text(page).locator(".cm-line").first());
  await page.keyboard.press("Alt+KeyK");
  await expect(page.getByTestId("studio-code-dock")).toContainText("The caret is not in a change on trial");
  expect(await lastCall(page, "engine_trial_keep_change")).toBeNull();
  // From the first change ⌥↓ goes to the second, as the tab strip's own step does; ⌥↑ back to the first.
  await caretOn(page, line(page, "state.best = state.best or 0"));
  await expect(caret).toHaveText(`${at + 2}:1`);
  await page.keyboard.press("Alt+ArrowDown");
  await expect(caret).toHaveText(`${at + 5}:1`);
  await expect(page.getByTestId("studio-tab-trial")).toHaveText("Change 2 of 2 on trial");
  // ⌥N on the second: that change alone is put back.
  await page.keyboard.press("Alt+KeyN");
  await expect
    .poll(() => lastCall(page, "engine_trial_discard_change"))
    .toEqual({ path: "demo.luau", change: { at: at + 5, added: 1, was: at + 4, removed: 0 } });
  await page.keyboard.press("Alt+ArrowUp");
  await expect(caret).toHaveText(`${at + 2}:1`);
  // ⌥K on the first: that change alone is kept.
  await page.keyboard.press("Alt+KeyK");
  await expect
    .poll(() => lastCall(page, "engine_trial_keep_change"))
    .toEqual({ path: "demo.luau", change: { at: at + 2, added: 1, was: at + 2, removed: 0 } });
  expect(await lastCall(page, "engine_trial_keep_files")).toBeNull();
});

test("with nothing on trial ⌥↑ is the text's own again, and ⌘L points at the caret's line in the conversation", async ({
  workbench: page,
}) => {
  await openCode(page);
  await openScript(page);
  const caret = page.getByTestId("studio-caret-place");
  const moves = line(page, "local function move(player, dt)");
  await caretOn(page, moves);
  const at = lineOf(SCRIPT, "local function move(player, dt)");
  await expect(caret).toHaveText(`${at}:1`);
  // Nothing on trial: ⌥↑ goes to no change, and the caret stays on its line.
  await page.keyboard.press("Alt+ArrowUp");
  await expect(caret).toHaveText(new RegExp(`^${at}:`));
  // ⌘L: the line goes to the message being written, as a tag; nothing is sent.
  await page.keyboard.press("Meta+KeyL");
  const message = page.getByRole("textbox", { name: "Message" }).filter({ visible: true }).first();
  await expect(message).toContainText(`demo.luau:${at}`);
  expect(await ipcCalls(page, "agent_send")).toEqual([]);
});
