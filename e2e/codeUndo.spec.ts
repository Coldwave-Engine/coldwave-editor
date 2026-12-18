import { nextTrialRefresh, trialRefreshed } from "./steadyFixture";
/**
 * Undo and Redo in Code with a file open, after a change on trial was decided in its text:
 * the editor's reload of the file from disk is no step of the text, so ⌘Z and ⌘⇧Z
 * reach the game's undo, and no undo of the text can save the file and so keep a change still
 * on trial.
 */
import type { Page } from "@playwright/test";
import { openCode, openScript, SCRIPT } from "./codeFixture";
import { expect, ipcCalls, test } from "./fixtures";
import { changeOnTrial } from "./studioFixture";
import { stubTrialTexts } from "./trialFixture";

test.setTimeout(60_000);

const passing = (page: Page, words: string) => page.locator("span[title]").filter({ hasText: words });

/** The host wrote `name` and the editor loads it again from disk, as its backend does: the buffer clean. */
async function reloadFromDisk(page: Page, name: string, text: string) {
  await page.evaluate(
    async ({ name, text }) => {
      const backend = "/src/editor/core/backend.ts";
      type Doc = { id: number; path: string; text: string; saved: string };
      const docs = (await import(/* @vite-ignore */ backend)).docBackend() as {
        docs: Map<number, Doc>;
        patch(doc: number, changes: { from: number; to: number; insert: string }[]): void;
      };
      const doc = [...docs.docs.values()].find((d) => d.path.endsWith(`/${name}`))!;
      // The least that differs, as the backend sends it: what is the same at both ends stays.
      const was = doc.text;
      let from = 0;
      while (from < was.length && from < text.length && was[from] === text[from]) from++;
      let end = 0;
      while (end < was.length - from && end < text.length - from && was.at(-1 - end) === text.at(-1 - end)) end++;
      doc.saved = text;
      docs.patch(doc.id, [{ from, to: was.length - end, insert: text.slice(from, text.length - end) }]);
    },
    { name, text },
  );
}

/** The text of the open script, and whether its buffer differs from the file. */
const buffer = (page: Page) =>
  page.evaluate(async () => {
    const backend = "/src/editor/core/backend.ts";
    type Doc = { path: string; text: string; saved: string };
    const docs = (await import(/* @vite-ignore */ backend)).docBackend() as { docs: Map<number, Doc> };
    const doc = [...docs.docs.values()].find((d) => d.path.endsWith("/demo.luau"))!;
    return { text: doc.text, dirty: doc.text !== doc.saved };
  });

test("after Not this one in the text, ⌘Z and ⌘⇧Z are the game's, and the file loaded again is no step of the text", async ({
  workbench: page,
}) => {
  const lines = SCRIPT.split("\n");
  const at = lines.findIndex((l) => l.startsWith("state.score"));
  const now = [...lines.slice(0, at + 1), "state.best = state.best or 0", ...lines.slice(at + 1)].join("\n");
  await openCode(page, now);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: SCRIPT, after: now, added: 1, removed: 0 },
  });
  await openScript(page);
  await changeOnTrial(page, ["demo.luau"]);
  const text = page.locator("[data-editor-area] .cm-editor");
  const head = text.locator(".cm-studio-trial-head");
  await head.getByRole("button", { name: "Not this one" }).click();
  await expect(head).toHaveCount(0);
  // The host put the file back; the editor loads it from disk. The keyboard is in the text.
  await reloadFromDisk(page, "demo.luau", SCRIPT);
  await text.locator(".cm-line").first().click();
  const keeps = async () =>
    (await ipcCalls(page, "engine_trial_keep")).length + (await ipcCalls(page, "engine_trial_keep_files")).length;
  const kept = await keeps();

  // ⌘Z: the text has nothing of the person's to undo, so the game's Undo asks, then takes the decision back.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(passing(page, "Undo: put back demo.luau · press ⌘Z again")).toBeVisible();
  expect(await buffer(page)).toEqual({ text: SCRIPT, dirty: false });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => ipcCalls(page, "engine_trial_undo").then((c) => c.length)).toBe(1);
  // ⌘⇧Z the same way, from the text.
  await text.locator(".cm-line").first().click();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(passing(page, "Redo: put back demo.luau · press ⇧⌘Z again")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => ipcCalls(page, "engine_trial_redo").then((c) => c.length)).toBe(1);
  // Nothing was saved over the change, and nothing kept by an undo of the text.
  expect(await keeps()).toBe(kept);
  expect((await buffer(page)).dirty).toBe(false);
});

test("an undo of the person's own typing in a file on trial is saved without keeping the change on trial", async ({
  workbench: page,
}) => {
  const lines = SCRIPT.split("\n");
  const at = lines.findIndex((l) => l.startsWith("state.score"));
  const typed = [`${lines[0]} `, ...lines.slice(1)].join("\n");
  const withLine = (script: string) => {
    const all = script.split("\n");
    return [...all.slice(0, at + 1), "state.best = state.best or 0", ...all.slice(at + 1)].join("\n");
  };
  await openCode(page, SCRIPT);
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: typed, after: withLine(typed), added: 1, removed: 0 },
  });
  await openScript(page);
  const text = page.locator("[data-editor-area] .cm-editor");
  // The person types at the end of the first line and saves; then an agent's line lands on disk, on trial.
  await text.locator(".cm-line").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" ");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => buffer(page)).toEqual({ text: typed, dirty: false });
  await reloadFromDisk(page, "demo.luau", withLine(typed));
  await changeOnTrial(page, ["demo.luau"]);
  await expect(text.locator(".cm-studio-trial-head")).toHaveCount(1);
  const kept = (await ipcCalls(page, "engine_trial_keep")).length;
  // ⌘Z in the text takes back the person's own typing, and only that: the agent's line stays.
  await text.locator(".cm-line").first().click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await buffer(page)).text).toBe(withLine(SCRIPT));
  await nextTrialRefresh(page);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await buffer(page)).dirty).toBe(false);
  await trialRefreshed(page);
  // The save of an undo decides nothing: the change is still on trial.
  expect((await ipcCalls(page, "engine_trial_keep")).length).toBe(kept);
  expect(await page.evaluate(() => window.__studio.trial)).toEqual(["demo.luau"]);
});
