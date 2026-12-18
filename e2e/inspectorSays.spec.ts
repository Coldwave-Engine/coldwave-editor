/**
 * What the docked Inspector says of the picked thing beside its parts: where the thing is
 * written (the engine's file and line), a node of the interface as the engine lays it out
 * (rest frame 7), the frame a thing's clip shows, and which agent's hand last changed a value.
 * The stubbed engine answers as the pinned engine (r185) did: `world.entities` with `file`
 * and `line` (none for a thing made while the game ran), `ui.tree` in the frame's units, the
 * `Node`, `Button` and `Clip` parts field for field, and `session.hands` with each hand's
 * `last_write`.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubClips } from "./clipsFixture";
import { stubHands } from "./handsFixture";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

type Ui = NonNullable<StudioGame["ui"]>;
type Fields = Record<string, number | boolean | string>;

const node = (
  entity: string,
  name: string,
  parent: string | null,
  kind: string,
  box: [number, number, number, number],
  more: Partial<Ui["nodes"][number]> = {},
): Ui["nodes"][number] => ({
  entity,
  name,
  parent,
  kind,
  x: box[0],
  y: box[1],
  w: box[2],
  h: box[3],
  shown: true,
  off: false,
  locked: false,
  text: null,
  value: null,
  ...more,
});

/** A pause menu on a 960 by 540 frame, as the engine lists it. */
const MENU: Ui = {
  focus: "resume",
  modal: "pause",
  nodes: [
    node("e30.0", "pause", null, "box", [480, 270, 272, 204]),
    node("e32.0", "resume", "e30.0", "button", [480, 290, 240, 36]),
    node("e33.0", "resume_text", "e32.0", "box", [480, 291, 70, 16], { text: "RESUME" }),
    node("e34.0", "volume", "e30.0", "slider", [480, 246, 240, 36], { value: 0.8 }),
    node("e36.0", "quit", "e30.0", "button", [480, 202, 240, 36], { off: true }),
  ],
};

/** The engine's `Node` as it holds one (r185), every field. */
const NODE: Fields = {
  parent: "pause",
  w: 240,
  h: 36,
  order: 2,
  shown: true,
  focus: true,
  min_w: 0,
  min_h: 0,
  back: "",
  modal: false,
  locked: false,
  up: "",
  down: "",
  left: "",
  right: "",
  pointer: true,
};

/** The parts of the things this file adds to the stub's game, by id. */
const PARTS: Record<string, Record<string, Fields>> = {
  "e30.0": { Transform: { x: 480, y: 270 }, Node: { ...NODE, parent: "", w: 272, h: 204, order: 0, modal: true } },
  "e32.0": { Transform: { x: 480, y: 290 }, Node: NODE, Button: { event: "resume", off: false } },
  "e33.0": { Transform: { x: 480, y: 291 }, Node: { ...NODE, parent: "resume", w: 0, h: 0, order: 0 } },
  "e34.0": {
    Transform: { x: 480, y: 246 },
    Node: { ...NODE, order: 3 },
    Slider: { value: 0.8, min: 0, max: 1, step: 0.1, event: "volume", fill: "", label: "" },
  },
  "e36.0": { Transform: { x: 480, y: 202 }, Node: { ...NODE, order: 4 }, Button: { event: "quit", off: true } },
};

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    ({ ui, parts }) => {
      const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
      game.ui = ui;
      const h = window.__ipc.handlers;
      const listed = h.engine_entities!;
      // Each thing as the engine lists it: written in the scene at a line, but for the one
      // with no name and the spark, which were made while the game ran.
      h.engine_entities = (args) => [
        ...(listed(args) as { id: string; name: string | null }[]).map((thing, i) => ({
          ...thing,
          parent: null,
          file: thing.name ? "demo.toml" : null,
          line: thing.name ? 12 + i * 4 : null,
        })),
        ...ui.nodes.map((n, i) => ({
          id: n.entity,
          name: n.name,
          parent: null,
          file: "common.toml",
          line: 86 + i * 9,
        })),
        { id: "e50.0", name: "spark", parent: null, file: null, line: null },
      ];
      h.engine_window_size = () => ({ width: 960, height: 540, written: true });
      // The interface's parts, as `world.components` declares them.
      const text = new Set(["parent", "back", "up", "down", "left", "right", "event", "fill", "label"]);
      const whole = new Set(["order"]);
      const value = (name: string, held: number | boolean | string) =>
        typeof held === "boolean"
          ? { kind: "bool", value: held }
          : text.has(name)
            ? { kind: "text", value: held }
            : { kind: whole.has(name) ? "int" : "number", value: held };
      const ty = (name: string, held: number | boolean | string) =>
        typeof held === "boolean" ? "bool" : text.has(name) ? "str" : whole.has(name) ? "i32" : "f32";
      const links = new Set(["parent", "up", "down", "left", "right", "fill", "label"]);
      const schemas = h.engine_components!;
      const declared = (name: string, fields: Record<string, number | boolean | string>) => ({
        name,
        fields: Object.entries(fields).map(([field, held]) => ({
          name: field,
          ty: ty(field, held),
          default: value(field, held),
          role: links.has(field) ? "entity" : null,
          range: null,
        })),
      });
      h.engine_components = (args) => [
        ...(schemas(args) as unknown[]),
        declared("Node", parts["e32.0"]!.Node!),
        declared("Button", parts["e32.0"]!.Button!),
        declared("Slider", parts["e34.0"]!.Slider!),
      ];
      const entity = h.engine_entity!;
      h.engine_entity = (args) => {
        const mine = parts[args.entity as string];
        if (!mine) return args.entity === "e50.0" ? [] : entity(args);
        return Object.entries(mine).map(([component, fields]) => ({
          component,
          fields: Object.entries(fields).map(([name, held]) => ({ name, value: value(name, held) })),
        }));
      };
    },
    { ui: MENU, parts: PARTS },
  );
  await detectStudioProject(page);
}

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id as string, arg);
    },
    [id, arg] as const,
  );
const views = (page: Page) => page.getByRole("tablist", { name: "Views of the game" });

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

test("the head says where the engine says the thing is written, and a press goes there in Code", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.selectEntity", "e3.0");
  const where = inspector(page).getByTestId("studio-thing-source");
  // The engine's own place for the thing: the scene file read by the editor would say line 5.
  await expect(where).toHaveText("demo.toml:20");
  await expect(where).toHaveAttribute("title", "Show in Code");
  await where.click();
  await expect(views(page).getByRole("tab", { name: "Code" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".cm-activeLine").first()).toBeVisible();
  const line = await page.evaluate(() => {
    const active = document.querySelector(".cm-activeLine");
    return active ? [...active.parentElement!.children].indexOf(active) : -1;
  });
  expect(line).toBeGreaterThanOrEqual(0);
});

test("a thing made while the game ran says so in the head, and names no place", async ({ workbench: page }) => {
  await openGame(page);
  await run(page, "studio.selectEntity", "e50.0");
  const head = inspector(page).locator("header");
  await expect(head).toContainText("spark");
  const made = head.getByTestId("studio-thing-made");
  await expect(made).toHaveText("made while the game ran");
  await expect(made).toHaveAttribute("title", "No file writes it: a script made it, or a hand, as the game ran");
  await expect(head.getByTestId("studio-thing-source")).toHaveCount(0);
  // A thing with no name too.
  await run(page, "studio.selectEntity", "e6.0");
  await expect(head.getByTestId("studio-thing-made")).toHaveText("made while the game ran");
  await shoot(page, "inspector-made");
});

test("a node of the interface says what the engine lays out: what it is, its box, and the focus", async ({
  workbench: page,
}) => {
  await openGame(page);
  await run(page, "studio.selectEntity", "e32.0");
  const panel = inspector(page);
  // The head: what it is in the frame's word, that it is of the interface, and where it is written.
  await expect(panel.locator("header")).toContainText("Button · interface · common.toml:95");
  const line = panel.getByTestId("studio-node-focus");
  await expect(line).toContainText("Has the focus");
  // The box as `ui.tree` gives it: the middle and the size, in the frame's units, in its Node.
  const node = panel.getByRole("region", { name: "Node", exact: true });
  await expect(node.locator('[data-says="box"] output')).toHaveText("480, 290 · 240 × 36");
  await expect(panel.getByRole("region", { name: "Button", exact: true })).toBeVisible();
  await shoot(page, "inspector-node");

  // A slider has not the focus and can have it: the line gives it.
  await run(page, "studio.selectEntity", "e34.0");
  await expect(panel.locator("header")).toContainText("Slider · interface");
  await line.getByRole("button", { name: "Give it the focus" }).click();
  expect(await ipcCalls(page, "engine_ui_focus")).toEqual([{ entity: "e34.0" }]);
  await expect(line).toContainText("Has the focus");

  // A box with words is a Text, and takes no focus.
  await run(page, "studio.selectEntity", "e33.0");
  await expect(panel.locator("header")).toContainText("Text · interface");
  await expect(line).toHaveText("A box takes no focus");
  // A node that is off says so, and the focus is not offered.
  await run(page, "studio.selectEntity", "e36.0");
  await expect(line).toHaveText("No focus while it is off");
  await expect(line.getByRole("button")).toHaveCount(0);

  // A thing that is no node has no such line.
  await run(page, "studio.selectEntity", "e3.0");
  await expect(panel.locator("header")).toContainText("player");
  await expect(line).toHaveCount(0);
});

/**
 * The clips' game (four clips on art/hero.png, frames of 12 by 17) with the player as the
 * engine holds a thing that plays one: a `Sprite` on the sheet and a `Clip`, every field.
 */
async function openClipGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await stubClips(page);
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const clip: Record<string, number | string> = { name: "idle", time: 0, speed: 1, frame: 0 };
    const kinds: Record<string, "text" | "number" | "int"> = {
      name: "text",
      time: "number",
      speed: "number",
      frame: "int",
    };
    const schemas = h.engine_components!;
    h.engine_components = (args) => [
      ...(schemas(args) as unknown[]),
      {
        name: "Clip",
        fields: Object.entries(clip).map(([name, held]) => ({
          name,
          ty: kinds[name] === "text" ? "str" : kinds[name] === "int" ? "i32" : "f32",
          default: { kind: kinds[name], value: name === "speed" ? 1 : typeof held === "string" ? "" : 0 },
          role: null,
          range: null,
        })),
      },
    ];
    const entity = h.engine_entity!;
    h.engine_entity = (args) => {
      const parts = entity(args) as { component: string; fields: { name: string; value: unknown }[] }[];
      if (args.entity !== "e3.0") return parts;
      const text = (name: string, value: string) => ({ name, value: { kind: "text", value } });
      const whole = (name: string, value: number) => ({ name, value: { kind: "int", value } });
      return [
        ...parts,
        {
          component: "Sprite",
          fields: [
            text("image", "art/hero.png"),
            text("frame", ""),
            { name: "w", value: { kind: "number", value: 12 } },
            { name: "h", value: { kind: "number", value: 17 } },
            whole("src_x", 0),
            whole("src_y", 0),
            whole("src_w", 12),
            whole("src_h", 17),
            whole("tint", 16777215),
            { name: "flip_x", value: { kind: "bool", value: false } },
            { name: "flip_y", value: { kind: "bool", value: false } },
            whole("layer", 2),
          ],
        },
        {
          component: "Clip",
          fields: Object.entries(clip).map(([name, held]) => ({ name, value: { kind: kinds[name], value: held } })),
        },
      ];
    };
    const set = h.engine_set!;
    h.engine_set = (args) => {
      if (args.entity !== "e3.0" || args.component !== "Clip") return set(args);
      clip[args.field as string] = (args.value as { value: number | string }).value;
      return null;
    };
    (window as unknown as { __clipHeld: typeof clip }).__clipHeld = clip;
  });
  await detectStudioProject(page);
}

const arrangement = (page: Page) =>
  page.evaluate(async () => {
    const [a, c] = ["/src/features/studio/arrangement.ts", "/src/features/studio/clipStore.ts"];
    return {
      arrangement: (await import(/* @vite-ignore */ a)).useArrangement.getState().arrangement as string,
      picked: (await import(/* @vite-ignore */ c)).useClips.getState().picked as string | null,
    };
  });

test("a thing playing a clip shows the frame it is on before the clip's choice, and a press opens the Animation layout on that clip", async ({
  workbench: page,
}) => {
  await openClipGame(page);
  await run(page, "studio.selectEntity", "e3.0");
  const panel = inspector(page);
  // The part's rows are in sight: unfolded, where the engine's parts are folded at rest.
  const fold = panel.getByRole("button", { name: "Animation", exact: true });
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  const part = panel.getByRole("region", { name: "Clip", exact: true });
  // The box: 22 by 22 before the choice, the clip's own frame cut from its sheet.
  const box = part.getByRole("button", { name: "Show idle in the Animation layout" });
  await expect(box).toBeVisible();
  const at = (await box.boundingBox())!;
  expect([at.width, at.height]).toEqual([22, 22]);
  const picture = part.getByTestId("studio-clip-playing");
  await expect(picture).toHaveAttribute("data-cut", "0,0,12,17");
  await expect(picture).toHaveAttribute("data-drawn", "true");
  // The clip is one of the project's, picked from them.
  const choice = part.getByRole("button", { name: "Clip name", exact: true });
  await expect(choice).toHaveText("idle");
  expect((await choice.boundingBox())!.x).toBeGreaterThan(at.x + at.width);
  await choice.click();
  await expect(page.getByRole("menuitemcheckbox")).toHaveText(["idle", "run", "jump", "land"]);
  await page.getByRole("menuitemcheckbox", { name: "run" }).click();
  await expect(choice).toHaveText("run");
  expect(await page.evaluate(() => (window as unknown as { __clipHeld: { name: string } }).__clipHeld.name)).toBe(
    "run",
  );
  await expect(picture).toHaveAttribute("data-cut", "0,17,12,17");
  // The frame showing is the engine's `Clip.frame`: the fourth of the run.
  await run(page, "studio.setField", {
    component: "Clip",
    field: "frame",
    value: { kind: "int", value: 3 },
    now: true,
  });
  await expect(picture).toHaveAttribute("data-cut", "36,17,12,17");
  await shoot(page, "inspector-clip");
  // A press on the box: the Animation layout, on that clip.
  await part.getByRole("button", { name: "Show run in the Animation layout" }).click();
  await expect.poll(() => arrangement(page)).toEqual({ arrangement: "animation", picked: "run" });
});

test("a clip's row of the game's card opens the Animation layout on that clip", async ({ workbench: page }) => {
  await openClipGame(page);
  const clips = inspector(page).getByRole("group", { name: "Clips" });
  await clips.getByRole("button", { name: "Clips" }).click();
  const jump = clips.locator('[data-clip="jump"] button');
  await expect(jump).toHaveText("3 frames · 12/s · once");
  await expect(jump).toHaveAttribute("title", "Show jump in the Animation layout");
  await jump.click();
  await expect.poll(() => arrangement(page)).toEqual({ arrangement: "animation", picked: "jump" });
});

test("a value an agent's hand last changed says who changed it and at which step; a value a person sets says nothing", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await run(page, "studio.selectEntity", "e8.0");
  const panel = inspector(page);
  const body = panel.getByRole("button", { name: "Body", exact: true });
  if ((await body.getAttribute("aria-expanded")) === "false") await body.click();
  const fold = panel.getByRole("button", { name: "Walking", exact: true });
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  const mover = panel.getByRole("region", { name: "Mover", exact: true });
  // Nobody but the person is in the game: no row says who changed it.
  await expect(panel.getByTestId("studio-changed-by")).toHaveCount(0);
  // The engine saw an agent's hand write the walker's push at step 362, and its place before that.
  await stubHands(
    page,
    [
      { hand: 1, who: "You", kind: "person", tag: null },
      {
        hand: 2,
        who: "Kestrel",
        kind: "agent",
        tag: null,
        last_write: { entity: "walker", component: "Mover", field: "push", step: 362 },
      },
    ],
    [
      { hand: 2, what: "world.set", name: "walker", line: null, step: 300, n: 3 },
      { hand: 2, what: "world.set", name: "walker", line: null, step: 362, n: 4 },
    ],
  );
  await page.evaluate(async () => {
    const path = "/src/features/studio/party.ts";
    await (await import(/* @vite-ignore */ path)).readHands();
  });
  const by = mover.getByTestId("studio-changed-by");
  await expect(by).toHaveText("Changed by Kestrel at step 362");
  // In the row of that value and no other, in the agent's colour.
  await expect(by).toHaveCount(1);
  await expect(mover.locator('[data-by-row="push"]')).toContainText("Changed by Kestrel at step 362");
  const blue = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = "var(--blu)";
    const said = getComputedStyle(probe).color;
    probe.remove();
    return said;
  });
  expect(await by.evaluate((el) => getComputedStyle(el).color)).toBe(blue);
  // The head says it of the thing, as the frame's does.
  await expect(panel.locator("header").getByTestId("studio-thing-changed-by")).toHaveText("Changed by Kestrel");
  await shoot(page, "inspector-changed-by");
  // Another thing says nothing.
  await run(page, "studio.selectEntity", "e3.0");
  await expect(panel.locator("header")).toContainText("player");
  await expect(panel.getByTestId("studio-changed-by")).toHaveCount(0);
  await expect(panel.getByTestId("studio-thing-changed-by")).toHaveCount(0);
  // The person sets the value: it stands as theirs, and the row no longer names the agent.
  await run(page, "studio.selectEntity", "e8.0");
  await expect(by).toHaveCount(1);
  await run(page, "studio.setField", {
    component: "Mover",
    field: "push",
    value: { kind: "number", value: 3 },
    now: true,
  });
  await expect(by).toHaveCount(0);
});
