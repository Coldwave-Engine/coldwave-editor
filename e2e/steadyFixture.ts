/** Readiness for the particular state a test measures; no elapsed-time settling. */
import type { Page } from "@playwright/test";
import { expect } from "./fixtures";
import { waitingPictures } from "./studioPictures";

/** Let automatic Compare open, then close it once, so it cannot insert a drawer later. */
export async function compareOff(page: Page) {
  await page.getByRole("textbox", { name: "Message", exact: true }).click();
  const compare = page
    .getByRole("group", { name: "A change on trial" })
    .getByRole("button", { name: "Compare", exact: true });
  await expect(compare).toHaveAttribute("aria-pressed", "true");
  await expect(compare).toBeEnabled();
  await compare.click();
  await expect(compare).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("group", { name: "The changes on trial" })).toHaveCount(0);
}

/** Images and fonts used by these captures, plus the kept game's actual painted canvas. */
export async function studioPicturesReady(page: Page) {
  await expect
    .poll(() => page.locator("body").evaluate(waitingPictures), {
      message: "the studio capture: a picture never arrived before the screenshot",
    })
    .toEqual([]);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const before = page.getByTestId("studio-before");
  if (await before.isVisible()) {
    await expect
      .poll(async () => {
        const step = await page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step");
        return step !== null && (await before.getAttribute("data-step")) === step;
      })
      .toBe(true);
    await expect(
      page.getByRole("group", { name: "A change on trial" }).getByRole("button", { name: "Compare", exact: true }),
    ).toBeEnabled();
  }
}

/** Match a reply started after this save's completion signal, then its publication in the store. */
export async function nextTrialRefresh(page: Page, trigger: "document" | "test" = "document") {
  await page.evaluate(async (trigger) => {
    const path = "/src/features/studio/trial.ts";
    const { useTrial } = await import(/* @vite-ignore */ path);
    const w = window as unknown as { __nextTrialRefresh: boolean };
    w.__nextTrialRefresh = false;
    let armed = false;
    let unlisten: () => void;
    if (trigger === "document") {
      const editor = "/src/editor/api.ts";
      unlisten = (await import(/* @vite-ignore */ editor)).onEditorEvent((event: { type: string }) => {
        if (event.type === "docSaved") armed = true;
      });
    } else {
      const writing = "/src/features/studio/forThePerson.ts";
      unlisten = (await import(/* @vite-ignore */ writing)).onWrittenForThePerson(() => {
        armed = true;
      });
    }
    const replies = new WeakSet<object>();
    const h = window.__ipc.handlers;
    const read = h.engine_trial_changes!;
    h.engine_trial_changes = async (args) => {
      const eligible = armed;
      const reply = (await read(args)) as object;
      if (eligible) replies.add(reply);
      return reply;
    };
    const off = useTrial.subscribe((s: { changes: object }) => {
      if (!replies.has(s.changes)) return;
      w.__nextTrialRefresh = true;
      off();
      unlisten();
      h.engine_trial_changes = read;
    });
  }, trigger);
}
export async function trialRefreshed(page: Page) {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __nextTrialRefresh: boolean }).__nextTrialRefresh))
    .toBe(true);
}

/** Observe the actual action promises without changing which key/action the test invokes. */
export async function trackInputActions(page: Page, ids: string[]) {
  await page.evaluate(async (ids) => {
    const path = "/src/platform/actions.ts";
    const { getAction } = await import(/* @vite-ignore */ path);
    const pending = new Set<Promise<unknown>>();
    (window as unknown as { __inputActions: Set<Promise<unknown>> }).__inputActions = pending;
    for (const id of ids) {
      const action = getAction(id);
      if (!action) throw new Error(`missing action ${id}`);
      const run = action.run;
      action.run = (context: unknown) => {
        const result = run(context);
        const done = Promise.resolve(result).finally(() => pending.delete(done));
        pending.add(done);
        return done;
      };
    }
  }, ids);
}
export async function inputHandled(page: Page) {
  await page.evaluate(async () => {
    const pending = (window as unknown as { __inputActions: Set<Promise<unknown>> }).__inputActions;
    while (pending.size) await Promise.all([...pending]);
  });
}
