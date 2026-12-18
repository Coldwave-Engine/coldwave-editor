/**
 * A node of the game's interface in the Inspector (rest frame 7): the frame's pause menu, as
 * the pinned engine answers `ui.tree` for it and `world.get` for each node's parts (fields,
 * types and defaults as its reference lists Node, Button, Slider and Toggle), and the project
 * file's `[ui]` and `[ui.theme]`.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

type Ui = NonNullable<StudioGame["ui"]>;
type Fields = Record<string, number | boolean | string>;

/** The parts the engine declares for an interface, field by field (r185's reference). */
const DECLARED: Parameters<StudioGame["addParts"]>[2] = [
  {
    name: "Node",
    fields: [
      ["parent", "str", ""],
      ["w", "f32", 0],
      ["h", "f32", 0],
      ["order", "i32", 0],
      ["shown", "bool", true],
      ["focus", "bool", true],
      ["min_w", "f32", 0],
      ["min_h", "f32", 0],
      ["back", "str", ""],
      ["modal", "bool", false],
      ["locked", "bool", false],
      ["up", "str", ""],
      ["down", "str", ""],
      ["left", "str", ""],
      ["right", "str", ""],
      ["pointer", "bool", true],
    ],
  },
  {
    name: "Button",
    fields: [
      ["event", "str", ""],
      ["off", "bool", false],
    ],
  },
  {
    name: "Slider",
    fields: [
      ["value", "f32", 0],
      ["min", "f32", 0],
      ["max", "f32", 1],
      ["step", "f32", 0.1],
      ["event", "str", ""],
      ["fill", "str", ""],
      ["label", "str", ""],
    ],
  },
  {
    name: "Toggle",
    fields: [
      ["on", "bool", false],
      ["event", "str", ""],
      ["mark", "str", ""],
    ],
  },
  { name: "Screen", fields: [] },
];

/** A Node as the engine reads it: its defaults, and what the scene writes. */
const nodePart = (parent: string, w: number, h: number, more: Fields = {}): Fields => ({
  ...Object.fromEntries(DECLARED[0]!.fields.map(([name, , value]) => [name, value])),
  ...{ parent, w, h },
  ...more,
});

/** The frame's pause menu on a 960 by 540 frame: each node's box (middle and size, y up) and its parts. */
const MENU: { ui: Ui; parts: Record<string, Record<string, Fields>> } = {
  ui: {
    focus: "play",
    modal: "pause",
    nodes: [
      ["e30.0", "pause", null, "box", [480, 270, 300, 318], null, null],
      ["e31.0", "title", "e30.0", "box", [480, 390, 216, 21], "PAUSED", null],
      ["e32.0", "play", "e30.0", "button", [480, 348, 228, 33], "PLAY", null],
      ["e33.0", "settings", "e30.0", "button", [480, 306, 228, 33], "SETTINGS", null],
      ["e34.0", "volume", "e30.0", "slider", [480, 264, 228, 33], "VOLUME", 0.8],
      ["e35.0", "music", "e30.0", "toggle", [480, 222, 228, 33], "MUSIC", true],
      ["e36.0", "quit", "e30.0", "button", [480, 168, 228, 33], "QUIT", null],
    ].map(([entity, name, parent, kind, box, text, value]) => ({
      ...{ entity: entity as string, name: name as string, parent: parent as string | null, kind: kind as string },
      ...{ x: (box as number[])[0]!, y: (box as number[])[1]!, w: (box as number[])[2]!, h: (box as number[])[3]! },
      ...{ shown: true, off: name === "quit", locked: false, text: text as string | null },
      value: value as number | boolean | null,
    })),
  },
  parts: {
    "e30.0": { Node: nodePart("", 300, 318, { modal: true }), Screen: {} },
    "e32.0": {
      Node: nodePart("pause", 228, 33, { order: 1, back: "back", up: "music" }),
      Button: { event: "play", off: false },
      Text: { text: "PLAY", size: 2, color: 13226470 },
      Screen: {},
    },
    "e34.0": {
      Node: nodePart("pause", 228, 33, { order: 3, back: "back" }),
      Slider: { value: 0.8, min: 0, max: 1, step: 0.1, event: "volume", fill: "", label: "" },
      Screen: {},
    },
  },
};

const UI_TABLES = '\n[ui]\ny = "move_y"\naccept = "jump"\n\n[ui.theme]\nfocus = 0xf2a53b\nnormal = 0x252b3f\n';

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    ({ menu, declared }) => {
      const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
      game.ui = menu.ui;
      for (const [entity, parts] of Object.entries(menu.parts)) game.addParts(entity, parts, declared);
      const h = window.__ipc.handlers;
      const listed = h.engine_entities!;
      h.engine_entities = (args) => [
        ...(listed(args) as unknown[]),
        ...menu.ui.nodes.map((n, i) => ({
          id: n.entity,
          name: n.name,
          parent: null,
          file: "demo.toml",
          line: 118 + i * 4,
        })),
      ];
      h.engine_window_size = () => ({ width: 960, height: 540, written: true });
    },
    { menu: MENU, declared: DECLARED },
  );
  await detectStudioProject(page);
  // The project file names the actions that drive the interface, and its theme.
  await page.evaluate(async (tables) => {
    const store = "/src/features/studio/store.ts";
    const project = (await import(/* @vite-ignore */ store)).useStudio.getState().project as string;
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    files[project] = (files[project] ?? "") + tables;
  }, UI_TABLES);
}

const tree = (page: Page) => page.getByRole("listbox", { name: "Things" });
const row = (page: Page, name: string) => tree(page).locator(`[data-node="${name}"]`);
const inspector = (page: Page) => page.locator('[data-toolwindow="studio.inspector"]');

async function pick(page: Page, name: string) {
  if (!(await row(page, name).count())) await tree(page).locator('[data-kind="interface"]').click();
  await row(page, name).getByRole("button").first().click();
  await expect(row(page, name)).toHaveAttribute("aria-selected", "true");
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const look of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, look);
    await expect(page.locator("html")).toHaveAttribute("data-theme", look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
}

test("a button with the focus: the line that says so, its Node, its Button and the theme, as the frame's", async ({
  workbench: page,
}) => {
  await openGame(page);
  await tree(page).locator('[data-kind="interface"]').click();
  // The tree says what each node is in the frame's words, the focus first.
  await expect(tree(page).locator("[data-node]")).toHaveText([
    "pauseNode",
    "titleText",
    "playfocus · Button",
    "settingsButton",
    "volumeSlider",
    "musicToggle",
    "quitButton · off",
  ]);
  await pick(page, "play");
  const insp = inspector(page);
  // The head: the interface's sign, the name, and what it is in the frame's word.
  await expect(insp.getByTestId("studio-thing-look")).toHaveAttribute("data-look", "ui");
  await expect(insp.getByTestId("studio-thing-source")).toHaveText("demo.toml:126");
  await expect(insp.locator("header")).toContainText("Button · interface · demo.toml:126");
  // The line under it: the focus, and the project file's actions that move it and use it.
  await expect(insp.getByTestId("studio-node-focus")).toHaveText("Has the focus · move_y moves it, jump uses it");
  // Node: the box as laid out, keys reach it, up as the scene writes it, down as the rules say, back.
  const node = insp.getByRole("region", { name: "Node" });
  await expect(node.locator("[data-says=box] output")).toHaveText("480, 348 · 228 × 33");
  await expect(node.getByRole("checkbox", { name: "Node focus" })).toBeChecked();
  await expect(node.getByRole("button", { name: "Node up" })).toHaveText("music");
  await expect(node.getByRole("button", { name: "Node down" })).toHaveText("the rules say");
  await expect(node.getByRole("textbox", { name: "Node back" })).toHaveValue("back");
  // Button: its words, what it sends, whether it is off; no "Why?" on these rows, as the frame.
  const button = insp.getByRole("region", { name: "Button" });
  await expect(button.getByRole("textbox", { name: "Text text" })).toHaveValue("PLAY");
  await expect(button.getByRole("textbox", { name: "Button event" })).toHaveValue("play");
  await expect(button.getByRole("checkbox", { name: "Button off" })).not.toBeChecked();
  await expect(button.getByText("Why?")).toHaveCount(0);
  // What it sends is a word of the game's, not a thing to go to, though a node is called "play".
  await expect(button.getByRole("button", { name: "Pick" })).toHaveCount(0);
  // The theme, folded to one line; and none of a thing's other parts, nor Add a part.
  await expect(insp.getByRole("region", { name: "Theme" })).toContainText("focus 0xf2a53b · normal 0x252b3f");
  await expect(insp.getByRole("region", { name: "Transform" })).toHaveCount(0);
  await expect(insp.getByRole("region", { name: "Screen" })).toHaveCount(0);
  await expect(insp.getByRole("button", { name: "Add a part" })).toHaveCount(0);
  // As the frame shows it: the interface's boxes over the picture, as the eye's switch puts them.
  await page.evaluate(async () => {
    const path = "/src/features/studio/uiTree.ts";
    (await import(/* @vite-ignore */ path)).showInterface(true);
  });
  await expect(page.getByTestId("studio-interface-boxes")).toBeVisible();
  await shoot(page, "R7-inspector");
  // Down names a node by a press, through the engine's door, as any field is set.
  await node.getByRole("button", { name: "Node down" }).click();
  await page.getByRole("menuitemcheckbox", { name: "settings" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_set").then((calls) => calls.at(-1)))
    .toEqual({ entity: "e32.0", component: "Node", field: "down", value: { kind: "text", value: "settings" } });
  await expect(node.getByRole("button", { name: "Node down" })).toHaveText("settings");
});

test("a slider without the focus: a press gives it, and its Slider is its value, range and step", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pick(page, "volume");
  const insp = inspector(page);
  await expect(insp.locator("header")).toContainText("Slider · interface");
  const line = insp.getByTestId("studio-node-focus");
  await expect(line).toContainText("Not the focus");
  const slider = insp.getByRole("region", { name: "Slider" });
  await expect(slider.getByRole("textbox", { name: "Slider value" })).toHaveValue("0.8");
  await expect(slider.getByRole("textbox", { name: "Slider min" })).toHaveValue("0");
  await expect(slider.getByRole("textbox", { name: "Slider max" })).toHaveValue("1");
  await expect(slider.getByRole("textbox", { name: "Slider step" })).toHaveValue("0.1");
  // Its value is a row the frame asks "Why?" of; the range is not.
  await expect(slider.getByRole("button", { name: "Why is Slider value so?" })).toHaveCount(1);
  await line.getByRole("button", { name: "Give it the focus" }).click();
  expect(await ipcCalls(page, "engine_ui_focus")).toEqual([{ entity: "e34.0" }]);
  await expect(line).toHaveText("Has the focus · move_y moves it, jump uses it");
});
