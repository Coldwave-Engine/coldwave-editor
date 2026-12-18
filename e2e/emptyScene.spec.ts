/**
 * An empty game, built to the published frame (Make's "An empty game") at 1442 by 862: the
 * frame drawn with the tiles' grid, the three ways in over it, and the scene's own card in
 * the inspector. With STUDIO_SHOTS set, pictures of it, dark and light.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
}

test("an empty scene shows its frame and the three ways to put the first thing in", async ({ workbench: page }) => {
  await stubDesktop(page);
  await stubStudioEngine(page, { empty: true });
  await stubGameFolder(page);
  // What is made here, as the host makes it: a table under a free name, a part with its
  // defaults, values set in the running game.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const made: { id: string; name: string; parts: Record<string, Record<string, unknown>> }[] = [];
    const kind = (v: unknown) =>
      typeof v === "string"
        ? { kind: "text", value: v }
        : Number.isInteger(v)
          ? { kind: "int", value: v as number }
          : { kind: "number", value: v as number };
    let step = 0;
    h.engine_entities = () => made.map(({ id, name }) => ({ id, name }));
    h.engine_entity = ({ entity }) =>
      Object.entries(made.find((m) => m.id === entity)?.parts ?? {}).map(([component, fields]) => ({
        component,
        fields: Object.entries(fields).map(([name, value]) => ({ name, value: kind(value) })),
      }));
    h.engine_add_thing = ({ stem, at }) => {
      const [x, y] = at as [number, number];
      made.push({ id: `e${70 + made.length}.0`, name: stem as string, parts: { Transform: { x, y } } });
      return { step: ++step, name: stem as string, live: true };
    };
    h.engine_edit_part = ({ name, component }) => {
      const thing = made.find((m) => m.name === name)!;
      // Made again under its name to take the part, so with a new id.
      thing.id = `e${80 + step}.0`;
      if (component === "Tilemap")
        thing.parts.Tilemap = { image: "", tile: 16, tile_h: 0, legend: "", rows: "", layer: 0 };
      return ++step;
    };
    const set = h.engine_set!;
    h.engine_set = (args) => {
      const thing = made.find((m) => m.id === args.entity);
      if (!thing) return set(args);
      thing.parts[args.component as string]![args.field as string] = (args.value as { value: unknown }).value;
      return null;
    };
    h.engine_keep_value = () => ++step;
    h.engine_steps = () => ({ kind: step ? "thing" : null, step, files: ["demo.toml"], undo: step, redo: 0 });
    // The steps Undo reaches, the newest first, as the host lists them: a gesture is the steps made since.
    h.engine_steps_list = () =>
      Array.from({ length: step }, (_, i) => ({
        step: step - i,
        kind: "thing",
        files: ["demo.toml"],
        what: null,
        undone: false,
        fromTop: i,
      }));
    h.engine_trial_undo = () => {
      step -= 1;
      return { kind: "thing", step: step + 1, files: ["demo.toml"], undo: step, redo: 1, live: false };
    };
  });
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  await expect(page.getByTestId("studio-things")).toHaveText("0");

  // Over the picture: the grid of the tiles, one sentence, and the three ways in.
  const empty = page.getByTestId("studio-empty");
  await expect(empty).toContainText("Nothing is in this scene yet.");
  const ways = empty.getByRole("toolbar", { name: "Put the first thing in" });
  await expect(ways.getByRole("button")).toHaveText(["A thing", "Paint tiles", "Bring a file in"]);
  // The frame's edge is drawn: a line of 1 just outside it, the stage's ink at half (M9).
  await expect(empty).toHaveCSS("outline-style", "solid");
  await expect(empty).toHaveCSS("outline-width", "1px");
  // rgb(236 234 230 / 0.5), however the browser spells it.
  await expect(empty).toHaveCSS("outline-color", /(236, 234, 230, 0\.5|0\.92549 0\.917647 0\.901961 \/ 0\.5)\)$/);
  await expect(empty).toHaveCSS("outline-offset", "0px");

  // The inspector is the scene's: its frame, the colour behind it, no camera, its scripts.
  const card = page.getByTestId("studio-scene-card");
  await expect(card.locator("header")).toContainText("demo");
  await expect(card.locator("header")).toContainText("demo.toml · 0 things");
  await expect(card.getByRole("region", { name: "Picture" })).toContainText("FrameW960H540");
  await expect(card.getByRole("region", { name: "Camera" })).toContainText("none: the whole frame");
  await shots(page, "empty");

  // A thing: the choice opens where it was asked.
  await ways.getByRole("button", { name: "A thing" }).click();
  await expect(page.getByRole("menu").getByRole("menuitem", { name: /^An empty thing/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // Paint tiles: a map named tiles is made at the frame's corner from the game's tileset, and painted.
  await ways.getByRole("button", { name: "Paint tiles" }).click();
  await expect
    .poll(async () => (await ipcCalls(page, "engine_add_thing")).at(-1))
    .toMatchObject({ scene: "demo.toml", stem: "tiles", image: null, at: [0, 0] });
  const tiles = page.getByRole("region", { name: "Tiles" });
  await expect(tiles).toContainText("art/tiles.png");
  await expect(page.getByTestId("studio-paint-tag")).toContainText("Painting tiles");
  const rows = (await ipcCalls(page, "engine_set")) as { field: string; value: { value: unknown } }[];
  expect(rows.find((c) => c.field === "rows")?.value.value).toBe(`${".".repeat(60)}\n`.repeat(34));

  // The map was one gesture: one undo takes all its writes back.
  const steps = await page.evaluate(async () => (await window.__ipc.handlers.engine_steps!({})) as { step: number });
  expect(steps.step).toBeGreaterThan(2);
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.step.undo");
  });
  await expect.poll(async () => (await ipcCalls(page, "engine_trial_undo")).length).toBe(steps.step);
});
