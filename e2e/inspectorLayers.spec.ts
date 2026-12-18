/**
 * The Layer of a thing in a game that names its layers, as the docked Inspector's frame draws
 * it: a choice of the game's names and then the number ("actors ▾  # 3"), and the layer's
 * name in the head ("actors · room1.toml:30"). A name picked writes its number, which is all the
 * engine keeps.
 *
 * The stub answers as the pinned engine does (studioFixturePin.ts): it
 * lists a game's `[layers]` in `game.info` (`layers`) and on the `layer` field of each part that
 * draws (`world.components`: `names`); crates/ide-engine/tests/real_layers.rs holds the real
 * engine to it. An engine before it (r414) says neither: the last test here is the row as it
 * stands for one, a plain number, and the head with the thing's kind.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { shots } from "./surfaceShots";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import { nameLayers, olderEngine, type StudioLayer } from "./studioFixturePin";

test.use({ viewport: { width: 1442, height: 862 } });

/** A game whose project file says `[layers] backdrop = 0, tiles = 1, actors = 3`. */
const LAYERS: StudioLayer[] = [
  { name: "backdrop", number: 0 },
  { name: "tiles", number: 1 },
  { name: "actors", number: 3 },
];

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id as string, arg);
    },
    [id, arg] as const,
  );

/**
 * The stub's game with its player picked, drawn on layer 3. `layers`: the names the game's
 * project file gives them (none: a game with no `[layers]`); null: an engine before the
 * pin, which says nothing of names.
 */
async function openPlayer(page: Page, layers: StudioLayer[] | null) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  if (layers === null) await olderEngine(page);
  else if (layers.length) await nameLayers(page, layers);
  await page.evaluate(() => {
    const set = window.__ipc.handlers.engine_set!;
    void set({ entity: "e3.0", component: "Rect", field: "layer", value: { kind: "int", value: 3 } });
  });
  await detectStudioProject(page);
  await run(page, "studio.showInspector");
  await run(page, "studio.selectEntity", "e3.0");
  const panel = page.locator('section[aria-label="Inspector"]');
  await expect(panel.locator("header")).toContainText("player");
  return panel;
}

test("in a game that names its layers, Layer is a choice of the names with its number, and the head says the layer", async ({
  workbench: page,
}) => {
  const panel = await openPlayer(page, LAYERS);
  const place = panel.getByRole("region", { name: "Transform", exact: true });
  const choice = place.getByRole("button", { name: "Layer name" });
  const number = place.getByRole("textbox", { name: "Rect layer" });
  // As the frame's row: the name, then "#" and the number.
  await expect(choice).toHaveText("actors");
  await expect(number).toHaveValue("3");
  const [name, box] = [(await choice.boundingBox())!, (await number.boundingBox())!];
  expect(name.x).toBeLessThan(box.x);
  expect(Math.abs(name.y + name.height / 2 - (box.y + box.height / 2))).toBeLessThanOrEqual(1);
  // The head: the layer's name before where the thing is written.
  await expect(panel.locator("header")).toContainText(/actors · demo\.toml:\d+/);
  await shots(page, "inspector-layer-named");

  // The choice lists the game's names, lowest layer first, the thing's own ticked.
  await choice.click();
  const menu = page.getByRole("menu", { name: "Layer name" });
  await expect(menu.getByRole("menuitemcheckbox")).toHaveText(["backdrop", "tiles", "actors"]);
  await expect(menu.getByRole("menuitemcheckbox", { name: "actors" })).toHaveAttribute("aria-checked", "true");
  await shots(page, "inspector-layer-choice");
  // A name picked is written as its number: the engine takes no name.
  await menu.getByRole("menuitemcheckbox", { name: "tiles" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((calls) => calls.at(-1)))
    .toMatchObject({ entity: "e3.0", component: "Rect", field: "layer", value: { kind: "int", value: 1 } });
  await expect(choice).toHaveText("tiles");
  await expect(number).toHaveValue("1");
  await expect(panel.locator("header")).toContainText(/tiles · demo\.toml:\d+/);

  // The number is still a number to type: one the game gives no name says so, and the head
  // goes back to the thing's kind.
  await number.fill("7");
  await number.press("Enter");
  await expect(choice).toHaveText("no name");
  await expect(number).toHaveValue("7");
  await expect(panel.locator("header")).not.toContainText(/tiles|actors/);
  await choice.click();
  await expect(page.getByRole("menu", { name: "Layer name" }).getByRole("menuitemcheckbox")).toHaveText([
    "backdrop",
    "tiles",
    "actors",
    "no name",
  ]);
});

test("a game that names no layer has the plain number", async ({ workbench: page }) => {
  const panel = await openPlayer(page, []);
  const place = panel.getByRole("region", { name: "Transform", exact: true });
  await expect(place.getByRole("textbox", { name: "Rect layer" })).toHaveValue("3");
  await expect(place.getByRole("button", { name: "Layer name" })).toHaveCount(0);
});

test("an engine before the pin (r414) says no names: Layer is the plain number it was, and the head says the thing's kind", async ({
  workbench: page,
}) => {
  const panel = await openPlayer(page, null);
  const place = panel.getByRole("region", { name: "Transform", exact: true });
  await expect(place.locator('[class*="kvName"]').last()).toHaveText("Layer");
  await expect(place.getByRole("textbox", { name: "Rect layer" })).toHaveValue("3");
  await expect(place.getByRole("button", { name: "Layer name" })).toHaveCount(0);
  await expect(panel.locator("header")).not.toContainText("actors");
  await shots(page, "inspector-layer-number");
  // And it is set as it was: the number, typed.
  const number = place.getByRole("textbox", { name: "Rect layer" });
  await number.fill("2");
  await number.press("Enter");
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((calls) => calls.at(-1)))
    .toMatchObject({ component: "Rect", field: "layer", value: { kind: "int", value: 2 } });
});
