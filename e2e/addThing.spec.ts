/**
 * A new thing made by hand: chosen (empty, a copy, a sprite of one of the game's pictures),
 * made where the middle of the view is, picked, marked on the rail, and one step to undo.
 * The engine's side answers as the host does: a table at the scene's end under a free name,
 * and the thing in the running game at once.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    // What is made here, newest last, over the stub's own things.
    const made: { id: string; name: string; parts: Record<string, Record<string, unknown>> }[] = [];
    const listed = h.engine_entities!;
    const entity = h.engine_entity!;
    const named = () => [...(listed({}) as { id: string; name: string | null }[]), ...made];
    h.engine_entities = () => named();
    h.engine_entity = (args) => {
      const own = made.find((m) => m.id === args.entity);
      if (!own) return entity(args);
      const kind = (v: unknown) =>
        typeof v === "string" ? { kind: "text", value: v } : { kind: "number", value: v as number };
      return Object.entries(own.parts).map(([component, fields]) => ({
        component,
        fields: Object.entries(fields).map(([name, value]) => ({ name, value: kind(value) })),
      }));
    };
    let step = 4;
    h.engine_add_thing = ({ scene, stem, image, at }) => {
      if (scene !== "demo.toml") return { step: 0, name: "", live: false };
      const taken = new Set(named().map((e) => e.name));
      let name = stem as string;
      for (let n = 2; taken.has(name); n++) name = `${stem as string}_${n}`;
      const [x, y] = at as [number, number];
      const parts: Record<string, Record<string, unknown>> = { Transform: { x, y } };
      if (image) parts.Sprite = { image };
      made.push({ id: `e${70 + made.length}.0`, name, parts });
      return { step: ++step, name, live: true };
    };
    h.engine_steps = () => ({
      kind: made.length ? "thing" : null,
      step,
      files: made.length ? ["demo.toml"] : [],
      undo: made.length,
      redo: 0,
    });
    h.engine_trial_undo = () => {
      made.pop();
      return { kind: "thing", step: step--, files: ["demo.toml"], undo: made.length, redo: 1, live: true };
    };
  });
  await detectStudioProject(page);
  await run(page, "studio.showInspector");
}

async function run(page: Page, id: string, arg?: unknown) {
  await page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );
}

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const rail = (page: Page) => page.getByRole("group", { name: "Time and changes" });

test("a new thing is chosen, made in the middle of the view, picked, and one undo takes it out", async ({
  workbench: page,
}) => {
  await openGame(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");

  // Asked with no choice: what it can be. A copy needs a thing picked.
  await run(page, "studio.thing.add");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /^An empty thing/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^A copy of the picked thing/ })).toBeDisabled();
  await menu.getByRole("menuitem", { name: /^A sprite of a picture/ }).hover();
  await expect(page.getByRole("menuitem", { name: "walker.png" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "jump.ogg" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: /^An empty thing/ }).click();

  // Where the middle of the whole picture is, in the world: 960 by 540, no camera.
  await expect
    .poll(() => ipcCalls(page, "engine_add_thing"))
    .toEqual([{ scene: "demo.toml", stem: "thing", image: null, at: [480, 270] }]);
  const panel = inspector(page);
  await expect(panel.locator("header")).toContainText("thing");
  await expect(panel.getByRole("textbox", { name: "Transform x" })).toHaveValue("480.0");
  await expect(rail(page)).toContainText("Added thing");

  // A sprite of a picture, named after it and made free beside the one the game has.
  await run(page, "studio.thing.add", { image: "walker.png", at: { x: 100, y: 60 } });
  await expect
    .poll(async () => (await ipcCalls(page, "engine_add_thing")).at(-1))
    .toEqual({ scene: "demo.toml", stem: "walker", image: "walker.png", at: [100, 60] });
  await expect(panel.locator("header")).toContainText("walker_2");
  await expect(panel.getByRole("region", { name: "Sprite" })).toBeVisible();
  await expect(rail(page)).toContainText("Added walker_2");

  // One undo: it is gone, and the pick with it.
  await run(page, "studio.step.undo");
  await expect(rail(page)).toContainText("Undone: Add walker_2");
  await expect(panel.locator("header")).toHaveCount(0);
});
