/**
 * Find anything (⌘K), built to the published frame (F16, and Code's "Find anything") at
 * 1442 by 862: one query, five kinds of answer, the one in front shown beside them, and every
 * answer runs a registered action. With STUDIO_SHOTS set, pictures of it, dark and light.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });
test.setTimeout(60_000);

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
  await page.evaluate(async () => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme: "dark" });
  });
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

test("find anything: things, lines, assets, actions; the one in front beside them; each runs its action", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  // Fourteen things: the tree groups them by kind, and each named thing says its kind as its group.
  await stubStudioEngine(page, { crowd: 6 });
  await stubGameFolder(page);
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");

  await run(page, "studio.find.open");
  const panel = page.getByRole("dialog", { name: "Find anything" });
  await expect(panel).toBeVisible();
  expect(Math.round((await panel.boundingBox())!.width)).toBe(752);
  const input = page.getByRole("combobox", { name: /Find anything/ });
  await expect(input).toBeFocused();
  // With no query: a few things, assets and actions.
  await expect(panel.getByRole("group", { name: "Things" })).toBeVisible();
  await expect(panel.getByRole("group", { name: "Assets" })).toBeVisible();
  await expect(panel.getByRole("group", { name: "Actions" })).toBeVisible();
  await expect(panel.getByRole("group", { name: "Scripts and lines" })).toHaveCount(0);
  // Every thing's row ends with where its scene writes it, and says its group and its scene.
  const thingRows = panel.getByRole("group", { name: "Things" }).getByRole("option");
  for (const row of await thingRows.all()) await expect(row).toContainText(/ · demo.*demo\.toml:\d+$/);
  // Actions in their own sentences, the frame's first: play or pause, undo, redo, each with its key.
  const actionRows = panel.getByRole("group", { name: "Actions" }).getByRole("option");
  await expect(actionRows.nth(0)).toContainText("Play or pause the game");
  await expect(actionRows.nth(1)).toContainText("Undo");
  await expect(actionRows.nth(2)).toContainText("Redo");
  await expect(actionRows.nth(0).locator("[data-icon]")).toHaveAttribute("data-icon", "key");
  // An asset says its folder and what it measures; one in the game's own folder, what it measures alone.
  await expect(panel.getByRole("group", { name: "Assets" }).getByRole("option").first()).toContainText(
    /art · \d+ × \d+|sounds · \d|^[^·]*png\d+ × \d+/,
  );
  await expect(panel).not.toContainText("the game's folder");
  // The foot's keys: a key and its words 6 apart, 16 to the next key, the two arrows side by side.
  const keys = panel.locator("[data-says]");
  const first = (await keys.first().boundingBox())!;
  const caps = await panel.evaluate((el) =>
    [...el.querySelectorAll("[data-says]")].map((says) => {
      const cap = says.previousElementSibling!.getBoundingClientRect();
      const next = says.nextElementSibling!.getBoundingClientRect();
      const at = says.getBoundingClientRect();
      return [
        Math.round(at.left - cap.right),
        Math.round(next.left - at.right),
        says.previousElementSibling!.textContent,
      ];
    }),
  );
  expect(first.width).toBeGreaterThan(0);
  expect(caps[0]).toEqual([6, 16, "↑↓"]);
  for (const [before, after] of caps.slice(1, -1)) expect([before, after]).toEqual([6, 16]);
  // The panel hangs under the bar's field, centred on it, as the frame's 360..1110.
  const field = (await page.locator("[data-find-field]").boundingBox())!;
  const box = (await panel.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - (field.x + field.width / 2))).toBeLessThanOrEqual(1);
  await shots(page, "find-empty");

  // A query finds in every kind; the one in front is shown beside them.
  await input.fill("speed");
  const lines = panel.getByRole("group", { name: "Scripts and lines" });
  await expect(lines.getByRole("option").first()).toContainText("local speed = 220");
  await expect(lines.getByRole("option").first()).toContainText("demo.luau:2");
  // The game's own files, never the engine's exports of them.
  await input.fill("hero");
  await expect(panel.getByRole("group", { name: "Assets" })).toContainText("hero.png");
  await expect(panel).not.toContainText("export/");
  await shots(page, "find-hero");
  await input.fill("speed");
  await expect(panel.getByRole("group", { name: "Scripts and lines" }).getByRole("option")).toHaveCount(1);
  await input.fill("player");
  const things = panel.getByRole("group", { name: "Things" });
  await expect(things.getByRole("option").first()).toContainText("player");
  await expect(things.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await expect(panel).toContainText("demo.toml:5");
  await expect(panel).toContainText(/\d+ found/);
  // The one in front: where it is, what draws it, its own part with its values.
  await expect(panel).toContainText("Position120.0, 118.0");
  await expect(panel).toContainText("Shape36 × 36");
  await expect(panel).toContainText(/Playergrounded true/);
  await shots(page, "find-player");

  // ↓ moves; ↵ runs the one in front: a thing is picked and framed in the game.
  await input.press("Enter");
  await expect(panel).toHaveCount(0);
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");

  // An action found runs as itself.
  await run(page, "studio.find.open");
  await input.fill("show the assets");
  await expect(panel.getByRole("group", { name: "Actions" }).getByRole("option").first()).toContainText(
    "Show the assets",
  );
  await input.press("Enter");
  await expect(page.getByTestId("studio-assets")).toBeVisible();

  // Settings: the keys and the eye's switches. The game's keys are where game.toml writes them.
  await run(page, "studio.find.open");
  await input.fill("keys");
  const settings = panel.getByRole("group", { name: "Settings" });
  const foot = panel.locator("[class*='foot']");
  await expect(settings.getByRole("option").first()).toContainText("Keys of the game1 action");
  await expect(settings.getByRole("option").first()).toContainText("game.toml:9");
  await expect(settings).toContainText("Keys of the editor");
  await settings.getByRole("option").first().hover();
  await expect(panel).toContainText("[input.keys]");
  await expect(foot).toContainText("game.toml:9");
  await shots(page, "find-keys");
  // The editor's keys open the keys of the place in front, never a settings page.
  await settings.getByRole("option").nth(1).hover();
  await expect(foot).toContainText("the settings");
  // One name, one count: the row says the number of keys the list it opens says in its head.
  const said = (await settings.getByRole("option").nth(1).innerText()).match(/(\d+) keys?/)?.[0];
  expect(said).toBeTruthy();
  await settings.getByRole("option").nth(1).click();
  await expect(panel).toHaveCount(0);
  const keysList = page.getByRole("region", { name: "Keys of the editor" });
  await expect(keysList.locator("header")).toContainText(said!);
  expect(await keysList.locator("td span").count()).toBe(Number(said!.match(/\d+/)![0]));
  await shots(page, "find-keys-editor");
  await run(page, "studio.shortcuts");
  await run(page, "studio.find.open");
  await input.fill("grid");
  await expect(settings.getByRole("option").first()).toContainText("Gridoff");
  // The demo has no tile map: the Grid cannot turn, so the foot offers no ↵ and ↵ does nothing.
  await expect(panel).toContainText("Grid: this game has no tiles");
  await expect(foot).not.toContainText("turn it");
  await input.press("Enter");
  await expect(panel).toBeVisible();
  await shots(page, "find-grid");
  await input.fill("camera");
  await expect(settings.getByRole("option").first()).toContainText("The camera's frameon");
  // An action is called "camera" too (the 3D picture's "Look through the game's camera") and stands
  // first: the setting is the one in front once it is pointed at.
  await settings.getByRole("option").first().hover();
  await expect(panel).toContainText(/What the player sees: \d+ × \d+ of the room\./);
  await expect(foot).toContainText("turn it off");
  await shots(page, "find-camera");
  // A switch: ↵ turns it the other way, as the foot says, and Find offers it once, as a setting.
  await input.fill("snap");
  await expect(panel.getByRole("group", { name: "Actions" })).toHaveCount(0);
  await expect(settings.getByRole("option").first()).toContainText("Snap to the tileson");
  await expect(foot).toContainText("turn it off");
  await input.press("Enter");
  await run(page, "studio.find.open");
  await input.fill("snap");
  await expect(settings.getByRole("option").first()).toContainText("Snap to the tilesoff");
  await expect(foot).toContainText("turn it on");
  await input.press("Escape");
  await expect(panel).toHaveCount(0);

  // Escape shuts it and nothing runs.
  await run(page, "studio.find.open");
  const before = (await ipcCalls(page, "engine_set")).length;
  await input.press("Escape");
  await expect(panel).toHaveCount(0);
  expect((await ipcCalls(page, "engine_set")).length).toBe(before);
});

test("find anything beside the code: a thing opens where it is written; a line, an asset and nothing found say what they are", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page, { crowd: 6 });
  await stubGameFolder(page);
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const panel = page.getByRole("dialog", { name: "Find anything" });
  const input = page.getByRole("combobox", { name: /Find anything/ });
  const foot = panel.locator("[class*='foot']");
  const preview = panel.locator("[class*='preview']");
  const layout = (name: string) => page.getByRole("tab", { name, exact: true });

  // In Code, as the frame's: ↵ opens the thing where its scene writes it, ⌘↵ shows it in the game.
  await layout("Code").click();
  await expect(layout("Code")).toHaveAttribute("aria-selected", "true");
  await page.locator("[data-find-field]").click();
  await expect(panel).toBeVisible();
  // The panel hangs under the field here too, the scrim under the bar's line.
  const field = (await page.locator("[data-find-field]").boundingBox())!;
  const box = (await panel.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - (field.x + field.width / 2))).toBeLessThanOrEqual(1);
  expect(Math.round(box.y)).toBe(41);
  await input.fill("player");
  await expect(panel.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await expect(foot).toHaveText(/↵open demo\.toml:5⌘↵show it in the game⌥↵point at it in the conversation/);
  await shots(page, "find-code-player");
  await input.press("Enter");
  await expect(panel).toHaveCount(0);
  await expect(layout("Code")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "demo.toml", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.locator("[data-find-field]").click();
  await input.fill("player");
  await input.press("ControlOrMeta+Enter");
  await expect(panel).toHaveCount(0);
  await expect(layout("Game")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");

  // In Game the two are the other way round.
  await run(page, "studio.find.open");
  await input.fill("player");
  await expect(foot).toHaveText(/↵show it in the game⌘↵open demo\.toml:5/);

  // A scene's line says it is the scene's, and ⌘↵ shows the thing it is written for.
  await input.fill("grounded = true");
  const lines = panel.getByRole("group", { name: "Scripts and lines" });
  await lines.getByRole("option").first().hover();
  await expect(preview.locator("[class*='pvHead']")).toHaveText("demo.tomlline 6 · the scene");
  await expect(foot).toHaveText(/↵open demo\.toml:6⌘↵show it in the game⌥↵/);
  // Its words in the frame's inks: the table and true a word of the language, a key a name.
  const ink = (kind: string, text: string) => preview.locator(`[data-ink="${kind}"]`, { hasText: text }).first();
  await expect(ink("k", "[player]")).toHaveCSS("font-weight", "600");
  await expect(ink("a", "Player")).toBeVisible();
  await run(page, "studio.selectEntity", "e1.0");
  await input.press("ControlOrMeta+Enter");
  await expect(panel).toHaveCount(0);
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");

  // A script's line: the engine runs a script for the whole game, so it names no thing and offers no ⌘↵.
  await run(page, "studio.find.open");
  await input.fill("speed");
  await expect(preview.locator("[class*='pvHead']")).toHaveText("demo.luauline 2");
  await expect(foot).not.toContainText("⌘↵");
  await expect(ink("k", "local")).toHaveCSS("font-weight", "600");
  await expect(ink("c", "-- the player")).toBeVisible();
  const nm = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = "var(--nm)";
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect(ink("s", "sounds/jump.wav")).toHaveCSS("color", nm);
  await shots(page, "find-line");

  // An asset shows itself: a picture in whole pixels, what uses it and when it changed.
  await input.fill("hero.png");
  await panel.getByRole("group", { name: "Assets" }).getByRole("option").first().hover();
  const shown = preview.getByRole("img", { name: "hero.png" });
  await expect(shown).toBeVisible();
  expect(await shown.evaluate((el) => [el.clientWidth, el.clientHeight])).toEqual([216, 51]);
  await expect(preview).toContainText("hero.pngart · 72 × 17");
  await expect(preview).toContainText("Used byhero");
  await expect(preview).toContainText("Changed23 Nov 17:40");
  await expect(foot).toHaveText(/↵open hero\.png⌥↵/);
  await shots(page, "find-asset");
  // A sound has no picture: its mark, large.
  await input.fill("jump.wav");
  await panel.getByRole("group", { name: "Assets" }).getByRole("option").first().hover();
  await expect(preview.locator('[data-icon="wave"]')).toBeVisible();
  expect(await preview.locator('[data-icon="wave"]').evaluate((el) => el.clientWidth)).toBe(120);
  await expect(preview).toContainText("Used bydemo.luau:3");
  await shots(page, "find-sound");

  // Nothing found is said, with the game's name and the words typed.
  await input.fill("zzz");
  await expect(panel.getByRole("listbox")).toHaveText("Nothing found");
  await expect(preview).toHaveText("Nothing in acme-api is called “zzz”.");
  await expect(foot).toHaveText("↑↓move0 found");
  await shots(page, "find-none");
});
