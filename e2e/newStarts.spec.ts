/**
 * How a new scene or a new script starts, as the frame's R3 draws the name card: "Empty" beside
 * "A copy of room1" for a scene, and a script with nothing in it beside the one with step and
 * on_scene. Each is made by the engine and is one step the editor's undo takes back.
 *
 * The stub answers as the pinned engine does (studioFixtureFiles.ts, studioFixturePin.ts):
 * its `project.add` takes `from` and `empty` and numbers every add as a
 * change its own undo takes back. The editor's door reads that from the engine's list of
 * commands and says it in `engine_info` (`starts`); crates/ide-engine/tests/real_files.rs and
 * the host's files.rs hold the real engine to it. An engine before it (r414) takes neither: the
 * last tests here are the card and the action as they stand for one.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { shots } from "./surfaceShots";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import { olderEngine } from "./studioFixturePin";

test.use({ viewport: { width: 1442, height: 862 } });

/** The stub's game of two scenes; `older`: on an engine before the pin, whose add makes the stub alone. */
async function openGame(page: Page, older = false) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  if (older) await olderEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );

const fileText = (page: Page, name: string) =>
  page.evaluate((name) => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    const path = Object.keys(files).find((path) => path.endsWith(`/${name}`));
    return path === undefined ? null : files[path];
  }, name);

test("a new scene starts empty or as a copy of the scene open now, and one undo takes the copy back", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.scene.new");
  const card = page.getByRole("dialog", { name: "A new scene" });
  const starts = card.getByRole("group", { name: "How it starts" });
  // As R3 draws it: Empty first and chosen, the copy beside it, named by the scene open now.
  await expect(starts.getByRole("button")).toHaveText(["Empty", "A copy of demo"]);
  await expect(starts.getByRole("button", { name: "Empty" })).toHaveAttribute("aria-pressed", "true");
  await card.getByRole("textbox", { name: "Name" }).fill("room4");
  await expect(card).toContainText("Makes room4.toml and adds it to the game's scenes. demo is not changed.");
  await shots(page, "new-scene-starts");
  const copy = starts.getByRole("button", { name: "A copy of demo" });
  await copy.click();
  await expect(copy).toHaveAttribute("aria-pressed", "true");
  await expect(starts.getByRole("button", { name: "Empty" })).toHaveAttribute("aria-pressed", "false");
  await expect(card).toContainText(
    "Makes room4.toml as a copy of demo and adds it to the game's scenes. demo is not changed.",
  );
  await expect(card).toContainText("takes it back");
  await expect(card.getByRole("button", { name: "Make room4.toml" })).toBeEnabled();
  await shots(page, "new-scene-copy");
  await card.getByRole("button", { name: "Make room4.toml" }).click();
  await expect(card).toHaveCount(0);
  // The door is asked for the copy, by the scene's name as the project file has it.
  await expect
    .poll(() => ipcCalls(page, "engine_add").then((c) => c.at(-1)))
    .toEqual({ adding: "scene", name: "room4", from: "demo.toml", empty: null });
  expect(await fileText(page, "room4.toml")).toBe(await fileText(page, "demo.toml"));
  await expect(page.getByTestId("studio-scene")).toHaveText("room4");
  // One step: the editor's undo takes it back, and the rail says so.
  await run(page, "studio.step.undo");
  await expect.poll(() => ipcCalls(page, "engine_trial_undo").then((c) => c.length)).toBe(1);
  await expect(page.getByRole("group", { name: "Time and changes" })).toContainText(
    "Undone: Add room4.toml to the game",
  );
  expect(await fileText(page, "room4.toml")).toBeNull();
  await page.getByTestId("studio-scene").click();
  await expect(page.getByRole("menu").getByRole("menuitemcheckbox")).toHaveText([/^demo/, /^bridge/]);
});

test("a new script starts with step and on_scene or empty, and the empty one has nothing in it", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.script.new");
  const card = page.getByRole("dialog", { name: "A new script" });
  const starts = card.getByRole("group", { name: "How it starts" });
  await expect(starts.getByRole("button")).toHaveText(["With step and on_scene", "Empty"]);
  await expect(starts.getByRole("button", { name: "With step and on_scene" })).toHaveAttribute("aria-pressed", "true");
  const name = card.getByRole("textbox", { name: "Name" });
  await name.fill("hud");
  await starts.getByRole("button", { name: "Empty" }).click();
  await expect(card).toContainText("Makes hud.luau with nothing in it and adds it to the game's scripts.");
  await shots(page, "new-script-empty");
  await name.press("Enter");
  await expect(card).toHaveCount(0);
  await expect
    .poll(() => ipcCalls(page, "engine_add").then((c) => c.at(-1)))
    .toEqual({ adding: "script", name: "hud", from: null, empty: true });
  expect(await fileText(page, "hud.luau")).toBe("");
  await run(page, "studio.step.undo");
  await expect.poll(() => fileText(page, "hud.luau")).toBeNull();
});

test("an engine before the pin (r414) makes the stub alone: the card offers no other start, and the door is asked as before", async ({
  workbench: page,
}) => {
  await openGame(page, true);
  await run(page, "studio.scene.new");
  const scene = page.getByRole("dialog", { name: "A new scene" });
  await expect(scene.getByRole("group", { name: "How it starts" }).getByRole("button")).toHaveText(["Empty"]);
  await scene.getByRole("textbox", { name: "Name" }).fill("room4");
  await scene.getByRole("textbox", { name: "Name" }).press("Enter");
  await expect
    .poll(() => ipcCalls(page, "engine_add").then((c) => c.at(-1)))
    .toEqual({ adding: "scene", name: "room4", from: null, empty: null });
  await expect(scene).toHaveCount(0);
  await run(page, "studio.script.new");
  const script = page.getByRole("dialog", { name: "A new script" });
  await expect(script.getByRole("group", { name: "How it starts" }).getByRole("button")).toHaveText([
    "With step and on_scene",
  ]);
});

test("asked by name for a copy on an engine that makes none, the action says so and nothing is added", async ({
  workbench: page,
}) => {
  await openGame(page, true);
  await run(page, "studio.scene.new", { name: "room4", from: "demo.toml" });
  await expect(
    page.getByText("This engine starts a new scene empty: it cannot make one as a copy of another."),
  ).toBeVisible();
  expect(await fileText(page, "room4.toml")).toBeNull();
  await expect(page.getByTestId("studio-scene")).toHaveText("demo");
});
