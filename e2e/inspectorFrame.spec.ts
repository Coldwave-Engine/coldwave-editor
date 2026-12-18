/**
 * The docked Inspector of a flat game's character, as its frame draws it: the head says the
 * thing's group (its kind in Things) beside where it is written; Transform is the whole place
 * (Position, Turn, Scale, Pivot, Layer), whichever of the engine's parts holds each; the parts
 * are named in the person's words (Sprite, Body, Script, Tags), how it moves and collides is one
 * Body, a part with no fields is a tag, and the thing's script is named with the tuning numbers
 * it reads. Walk 37 found Position alone, the engine's part names, "Marker: no fields", no group
 * word and no Script. The stubbed engine answers as r289 does: Ballast's hero, its own part
 * `Hero` declared in game.toml with no fields, and `graph.uses` naming `Hero` and the numbers in
 * hero.luau.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

type Value = { kind: "number" | "int" | "bool" | "text"; value: number | boolean | string };
const n = (value: number): Value => ({ kind: "number", value });
const i = (value: number): Value => ({ kind: "int", value });
const b = (value: boolean): Value => ({ kind: "bool", value });
const t = (value: string): Value => ({ kind: "text", value });

/** Ballast's hero at rest, part for part as r289 lists it. */
const HERO: Record<string, Record<string, Value>> = {
  Transform: { x: n(120), y: n(28) },
  Sprite: {
    image: t("walker.png"),
    frame: t(""),
    w: n(0),
    h: n(0),
    src_x: i(0),
    src_y: i(0),
    src_w: i(16),
    src_h: i(24),
    tint: i(16777215),
    flip_x: b(false),
    flip_y: b(false),
    layer: i(3),
  },
  Collider: { shape: t("capsule"), w: n(12), h: n(24), sensor: b(false), one_way: b(false) },
  Mover: { slope: n(50), step: n(0), push: n(2), mass: n(1), grounded: b(true), crushed: b(false) },
  Hero: {},
};

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id as string, arg);
    },
    [id, arg] as const,
  );

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const look of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, look);
    await expect(page.locator("html")).toHaveAttribute("data-theme", look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
}

async function openHero(page: Page, options: Parameters<typeof stubStudioEngine>[1] = {}) {
  await stubDesktop(page);
  await stubStudioEngine(page, options);
  await page.evaluate((parts) => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    const root = game.root;
    game.tuning = [
      { name: "speed", value: 48, default: 48, min: null, max: null, step: null },
      { name: "jump", value: 132, default: 132, min: null, max: null, step: null },
      { name: "push", value: 90, default: 90, min: null, max: null, step: null },
    ];
    // The project file writes each; speed was set by hand since (the frame's "you set hero Speed to 48").
    const project = `${root}/game.toml`;
    game.files[project] = `${game.files[project] ?? ""}\n[tuning]\nspeed = 40\njump = 132\npush = 90\n`;
    // speed and jump are read in hero.luau; push in another script.
    game.tuningUses = {
      speed: [{ column: 20, file: "hero.luau", how: "tuning", line: 14 }],
      jump: [{ column: 20, file: "hero.luau", how: "tuning", line: 22 }],
      push: [{ column: 9, file: "crate.luau", how: "tuning", line: 3 }],
    };
    const h = window.__ipc.handlers;
    const ty = { number: "f32", int: "i32", bool: "bool", text: "str" };
    const listed = h.engine_components!;
    // The engine's place parts, as r289 lists them (`world.components`), where the stub's older list lacks one.
    const place = [
      { name: "Rotation", fields: [["angle", 0]] },
      {
        name: "Scale",
        fields: [
          ["x", 1],
          ["y", 1],
        ],
      },
      {
        name: "Pivot",
        fields: [
          ["x", 0],
          ["y", 0],
        ],
      },
    ] as const;
    h.engine_components = (args) => [
      ...(listed(args) as { name: string }[]).filter(
        (c) => !(c.name in parts) && !place.some((p) => p.name === c.name),
      ),
      ...place.map((p) => ({
        name: p.name,
        declared: null,
        fields: p.fields.map(([field, value]) => ({
          name: field,
          ty: "f32",
          default: { kind: "number", value },
          role: null,
          range: null,
        })),
      })),
      ...Object.entries(parts).map(([name, fields]) => ({
        name,
        declared: name === "Hero" ? { file: `${root}/game.toml`, line: 40 } : null,
        fields: Object.entries(fields).map(([field, value]) => ({
          name: field,
          ty: ty[value.kind],
          default: value,
          role: field === "tint" ? "color" : null,
          range: null,
        })),
      })),
    ];
    // The hero's parts as the engine holds them, for a test to answer a part it has been given.
    (window as unknown as { __heroParts: typeof parts }).__heroParts = parts;
    const entity = h.engine_entity!;
    h.engine_entity = (args) =>
      args.entity === "e8.0"
        ? Object.entries(parts).map(([component, fields]) => ({
            component,
            fields: Object.entries(fields).map(([name, value]) => ({ name, value })),
          }))
        : entity(args);
    // Where the game names the hero's own part: hero.luau walks the things that have it.
    const read = h.engine_read!;
    h.engine_read = (args) => {
      const asked = JSON.parse((args.params as string) || "{}") as { kind?: string; name?: string };
      if (args.method === "graph.uses" && asked.kind === "part" && asked.name === "Hero")
        return JSON.stringify({
          columns: "utf16",
          read: "text",
          uses: [
            { file: "hero.luau", line: 9, column: 20, how: "each" },
            { file: "hero.luau", line: 30, column: 12, how: "has" },
            { file: "room1.toml", line: 70, column: 1, how: "scene" },
          ],
        });
      return read(args);
    };
  }, HERO);
  await detectStudioProject(page);
  await run(page, "studio.showInspector");
  await run(page, "studio.selectEntity", "e8.0");
}

test("a flat character's Inspector is its frame's: group word, the whole place, parts in words, Body, Script and Tags", async ({
  workbench: page,
}) => {
  await openHero(page);
  const panel = inspector(page);
  // The head: the name, and under it the group it is filed under in Things, then where it is written.
  await expect(panel.locator("header")).toContainText("walker");
  await expect(panel.locator("header")).toContainText(/Pictures · demo\.toml:\d+|Pictures/);

  // Transform is the whole place, each row read from the part that holds it.
  const place = panel.getByRole("region", { name: "Transform", exact: true });
  await expect(place.locator('[class*="kvName"]')).toHaveText(["Position", "Turn", "Scale", "Pivot", "Layer"]);
  await expect(place.getByRole("textbox", { name: "Transform x" })).toHaveValue("120.0");
  await expect(place.getByRole("textbox", { name: "Sprite layer" })).toHaveValue("3");
  // A part the thing does not have yet is shown at the engine's default.
  await expect(place.getByRole("textbox", { name: "Scale x" })).toHaveValue("1");
  // Turn ends in the frame's dial, its hand at the thing's turn: none yet, so pointing right.
  const dial = place.getByTestId("studio-turn-dial");
  await expect(dial).toHaveAttribute("data-degrees", "0");
  expect((await dial.boundingBox())!.width).toBe(22);

  // The parts' heads in the frame's words, in its order; never the engine's names alone.
  const heads = panel.locator("section > div > button[aria-expanded]");
  await expect(heads).toHaveText(["Transform", "Sprite", "Body", "Script", "Tags"]);
  await expect(panel).not.toContainText("Marker: no fields");
  await expect(panel).not.toContainText(/Collider|Mover/);
  // Folded, Body says how it moves and collides; Tags names the hero's own part.
  await expect(panel.locator('[data-group="group:body"]')).toContainText("capsule 12 × 24 · walks slopes to 50°");
  await expect(panel.getByRole("region", { name: "Tags" })).toContainText("hero");
  // The Script is open: the file the hero's part is named in the most, and the numbers it reads.
  const script = panel.getByRole("region", { name: "Script" });
  await expect(script.getByRole("button", { name: "hero.luau" })).toBeVisible();
  // The file is a link, as the frame draws the Image row's: underlined, in the ink of a value.
  await expect(script.getByRole("button", { name: "hero.luau" })).toHaveCSS("text-decoration-line", "underline");
  // Its numbers are named in a person's words, as the other rows are, in the order the script
  // first reads them (speed on line 14, jump on 22), as the frame's "Speed", "Jump".
  await expect(script.locator("[data-tuning]")).toHaveCount(2);
  await expect(script.locator("[data-tuning] > span:first-child")).toHaveText(["Speed", "Jump"]);
  await expect(script.locator('[data-tuning="speed"]')).toContainText("Speed48");
  await expect(script.locator('[data-tuning="jump"]')).toContainText("Jump132");
  // As the frame's two rows: Speed, set by hand while the game ran, keeps its mark and its Why?;
  // Jump, as the project file writes it, is quiet until it is pointed at.
  await expect(script.getByRole("spinbutton", { name: "tuning.speed" })).toHaveAttribute("data-changed", "true");
  await expect(script.getByRole("spinbutton", { name: "tuning.jump" })).not.toHaveAttribute("data-changed");
  await expect(script.locator('[data-tuning="speed"]').getByRole("button", { name: /Why/ })).toHaveCSS("opacity", "1");
  await expect(script.locator('[data-tuning="jump"]').getByRole("button", { name: /Why/ })).toHaveCSS("opacity", "0");
  // The row's name is the part rows' own (the body's face, not the script's mono).
  const font = (name: string) =>
    script.locator(`[data-tuning="${name}"] > span:first-child`).evaluate((el) => getComputedStyle(el).fontFamily);
  expect(await font("speed")).toBe(
    await place
      .locator('[class*="kvName"]')
      .first()
      .evaluate((el) => getComputedStyle(el).fontFamily),
  );
  await shoot(page, "F3-inspector");

  // Opened, Body has the engine's parts under it in words: its shape and its walking.
  await panel.getByRole("button", { name: "Body", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Shape", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Walking", exact: true })).toBeVisible();
  await shoot(page, "F3-inspector-body");

  // A turn typed on a thing with no Rotation yet gives it the part, then sets it.
  const turn = place.getByRole("textbox", { name: "Rotation angle" });
  await turn.fill("30");
  await turn.press("Enter");
  await expect
    .poll(async () => (await ipcCalls(page, "engine_edit_part")).map((c) => [c.component, c.add]))
    .toContainEqual(["Rotation", true]);
  // Once the engine holds the turn, the dial's hand is at it: a third of the way to straight up,
  // anticlockwise as the engine turns a flat thing.
  await page.evaluate(() => {
    const parts = (window as unknown as { __heroParts: Record<string, unknown> }).__heroParts;
    parts.Rotation = { angle: { kind: "number", value: 30 } };
  });
  await page.evaluate(async () => {
    const path = "/src/features/studio/store.ts";
    await (await import(/* @vite-ignore */ path)).refreshSelection();
  });
  await expect(dial).toHaveAttribute("data-degrees", "30");
  await expect(dial.locator("path")).toHaveAttribute("d", "M11 11L17.93 7.00");
});

test("picking the hero opens its kind in Things, lights its row and names its script; the lanes have key bars and named marks", async ({
  workbench: page,
}) => {
  // Enough things for Things to group them by kind, as Ballast's room is.
  await openHero(page, { crowd: 12 });
  const things = page.getByRole("region", { name: "Things" }).getByRole("listbox", { name: "Things" });
  await expect(things.locator('[data-kind="Sprite"]')).toHaveAttribute("aria-expanded", "true");
  const row = things.locator('[data-thing="e8.0"]');
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(row.locator("[data-script-row]")).toHaveText("hero.luau");

  // What the player held and what the game sent, as the engine answers them (`input.history`,
  // `events.since`): a bar a key held, and the game's own events by their name and count.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    h.engine_input = () => [
      { player: 0, action: "right", from: 6, to: 60, value: 1 },
      { player: 0, action: "jump", from: 30, to: 40, value: 1 },
      { player: 0, action: "right", from: 80, to: 110, value: 1 },
    ];
    for (const step of [20, 24, 28, 32, 36])
      window.__studio.events.push({ step, name: "coin", entity: "e8.0", other: null });
    window.__studio.events.push({ step: 100, name: "door_opens", entity: null, other: null });
  });
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(120));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByRole("group", { name: "What was held" }).locator("[data-action]")).toHaveCount(3);
  await expect(page.getByText("coin ×5")).toBeVisible();
  await expect(page.getByText("door_opens", { exact: true })).toBeVisible();
  await shoot(page, "F1-things-lanes");
});
