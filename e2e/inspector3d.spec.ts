/**
 * A 3D thing in the docked Inspector, to the depth frame (depth frames 1 and 3): the head with
 * its look and where the thing is written, Position, Turn with its dial and degrees, Size, a
 * model's parts, and a light's Kind, Colour, Strength and Range. The game is the recorded car
 * game (carFixture.ts), with what engine r185 answered of it beside the recording: each
 * thing's file and line (`world.entities`) and what the cook makes of its model
 * (`assets.cooked`: one part of 12 triangles).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { idOf, openCarGame } from "./carFixture";
import { testLineSettled } from "./studioFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

/** The line of road.toml each thing is written at, as r185 lists them. */
const LINES: Record<string, number> = { car: 18, sun: 5, xgate: 81, ground: 12, sky: 9 };

async function openGame(page: Page, pick: string) {
  await openCarGame(page);
  await page.evaluate((lines) => {
    const h = window.__ipc.handlers;
    const listed = h.engine_entities!;
    h.engine_entities = (args) =>
      (listed(args) as { id: string; name: string | null }[]).map((thing) => ({
        ...thing,
        parent: null,
        file: thing.name ? "road.toml" : null,
        line: thing.name ? (lines[thing.name] ?? 1) : null,
      }));
    const read = h.engine_read!;
    h.engine_read = (args) => {
      if (args.method !== "assets.cooked") return read(args);
      const { path } = JSON.parse(args.params as string) as { path: string };
      return JSON.stringify({
        frames: null,
        importer: "model",
        key: "f004d79a30f9e787420394b2cf15f80fdac669408f8330b14290b50aad67f20a",
        parts: [{ left_out: 0, material: "material 0", mesh: "mesh 0", part: 0, triangles: 12, vertices: 24 }],
        path,
        picture: null,
        problem: null,
      });
    };
  }, LINES);
  await page.evaluate(async (pick) => {
    const [actions, store] = ["/src/platform/actions.ts", "/src/features/studio/store.ts"];
    // The game was listed as it opened, before the lines were said: listed again, as a reload lists it.
    const { useStudio } = await import(/* @vite-ignore */ store);
    useStudio.setState({ entities: window.__ipc.handlers.engine_entities!({}) });
    const { executeAction } = await import(/* @vite-ignore */ actions);
    await executeAction("studio.selectEntity", pick);
  }, idOf(pick));
}

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const part = (page: Page, name: string) => inspector(page).getByRole("region", { name, exact: true });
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

test("a 3D thing's Inspector is the depth frame's: its look and place in the head, Position, Turn with its dial in degrees, Size", async ({
  workbench: page,
}) => {
  await openGame(page, "xgate");
  const panel = inspector(page);
  const at = (await panel.boundingBox())!;
  expect(Math.round(at.width)).toBe(340);
  // The head: 46 high, a 28 px look, the name, and where the thing is written.
  const head = panel.locator("header");
  // Its second line (where the thing is written) arrives with the engine's answer.
  await expect.poll(async () => Math.round((await head.boundingBox())?.height ?? 0)).toBe(46);
  await expect(head.getByTestId("studio-thing-source")).toHaveText("road.toml:81");
  // A thing with no picture, model or light has the thing's sign for its look.
  await expect(head.getByTestId("studio-thing-look")).toHaveAttribute("data-look", "thing");
  const look = (await head.getByTestId("studio-thing-look").boundingBox())!;
  expect([look.width, look.height, look.x - at.x]).toEqual([28, 28, 12]);

  // More is the frame's: its small three dots in a 24 px button.
  const more = head.getByRole("button", { name: "More" }).locator("svg");
  await expect(more).toHaveAttribute("data-icon", "more");
  expect(await more.evaluate((i) => [i.clientWidth, i.clientHeight])).toEqual([14, 14]);

  const transform = part(page, "Transform");
  const row = (name: string) => transform.getByText(name, { exact: true }).locator("xpath=ancestor::div[1]");
  // The three rows by the frame's names: a thing's third row is its Size.
  for (const name of ["Position", "Turn", "Size"]) await expect(row(name).getByRole("textbox")).toHaveCount(3);
  await expect(transform.getByText("Scale", { exact: true })).toHaveCount(0);
  // Metres to a hundredth, degrees with their sign.
  const box = (name: string) => transform.getByRole("textbox", { name, exact: true });
  await expect(box("Transform x")).toHaveValue("0.00");
  await expect(box("Transform y")).toHaveValue("1.00");
  await expect(box("Transform z")).toHaveValue("-4.00");
  await expect(box("Transform turn x")).toHaveValue("0°");
  await expect(box("Transform turn y")).toHaveValue("30°");
  await expect(box("Transform sx")).toHaveValue("1.00");
  // The dial beside Turn: 18 px, its hand at the yaw.
  const dial = row("Turn").getByTestId("studio-turn-dial");
  const dialAt = (await dial.boundingBox())!;
  expect([dialAt.width, dialAt.height]).toEqual([18, 18]);
  await expect(dial).toHaveAttribute("data-degrees", "30");
  // The frame's boxes: from 104, 6 apart, "Why?" its 34 and the row's 6 after the last.
  for (const name of ["Position", "Turn", "Size"]) {
    const rects = await Promise.all(
      (await row(name).locator("[data-field]").all()).map(async (b) => (await b.boundingBox())!),
    );
    expect(rects).toHaveLength(3);
    expect(rects[0]!.x - at.x, name).toBeCloseTo(104, 0);
    expect(rects[1]!.x - (rects[0]!.x + rects[0]!.width), name).toBeCloseTo(6, 0);
    expect(at.x + at.width - (rects[2]!.x + rects[2]!.width), name).toBeCloseTo(40, 0);
    expect(rects[0]!.height, name).toBe(22);
  }
  // A degree typed with or without its sign is the turn; what is shown stays in degrees.
  await box("Transform turn y").fill("45");
  await box("Transform turn y").press("Enter");
  await box("Transform turn y").blur();
  await expect(box("Transform turn y")).toHaveValue("45°");
  await box("Transform turn x").fill("10°");
  await box("Transform turn x").press("Enter");
  await box("Transform turn x").blur();
  await expect(box("Transform turn x")).toHaveValue("10°");
  await expect(box("Transform turn y")).toHaveValue("45°");
  await expect(dial).toHaveAttribute("data-degrees", "45");
  // What the engine does not say of a thing is not a row.
  await expect(transform.getByText("Draws in")).toHaveCount(0);
  await shoot(page, "inspector-3d-thing");
});

test("a model says its file and how many parts the cook makes of it, and each part's material and triangles", async ({
  workbench: page,
}) => {
  await openGame(page, "car");
  const mesh = part(page, "Mesh");
  const fold = mesh.getByRole("button", { name: "Mesh", exact: true });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(mesh).toContainText("box.glb · 1 part");
  // The head's look is the model's colour, the engine giving no picture of a model.
  await expect(inspector(page).locator("header").getByTestId("studio-thing-look")).toHaveAttribute(
    "data-look",
    "#d9b98a",
  );
  await fold.click();
  await expect(mesh.locator('[data-model-part="0"]')).toHaveText("mesh 0material 0 · 12 triangles");
  expect(
    (await ipcCalls(page, "engine_read")).filter((c) => c.method === "assets.cooked").map((c) => c.params),
  ).toContain(JSON.stringify({ path: "box.glb" }));
  await shoot(page, "inspector-3d-mesh");
});

test("a light's section is the frame's: Kind, Colour, Strength and, but for a sun, Range", async ({
  workbench: page,
}) => {
  await openGame(page, "sun");
  const panel = inspector(page);
  await expect(panel.locator("header").getByTestId("studio-thing-look")).toHaveAttribute("data-look", "light");
  const light = part(page, "Light");
  // Open at rest, as the frame has it.
  await expect(light.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-expanded", "true");
  const row = (name: string) => light.locator(`[data-row="${name}"]`);
  // Kind: one of the engine's, pressed.
  const kinds = row("kind").getByRole("group", { name: "Kind of light" });
  await expect(kinds.getByRole("button")).toHaveText(["Sun", "Point", "Ambient"]);
  await expect(kinds.getByRole("button", { name: "Sun" })).toHaveAttribute("aria-pressed", "true");
  expect(Math.round((await kinds.boundingBox())!.height)).toBe(24);
  // Colour: the swatch and its six letters; Strength is the engine's energy, to a hundredth.
  await expect(row("color")).toHaveText("ColourffffffWhy?");
  const swatch = (await row("color").getByLabel("Light color colour").boundingBox())!;
  expect([swatch.width, swatch.height]).toEqual([22, 14]);
  await expect(row("energy").locator("label")).toHaveText("Strength");
  await expect(light.getByRole("textbox", { name: "Light energy", exact: true })).toHaveValue("2.00");
  // A sun has no range; the engine has no cone and no shadows to set.
  await expect(row("range")).toHaveCount(0);
  await expect(light.getByText("Cone")).toHaveCount(0);
  await expect(light.getByText("Shadows")).toHaveCount(0);
  await shoot(page, "inspector-3d-light");
  // A point light has its range, in metres.
  await kinds.getByRole("button", { name: "Point" }).click();
  await expect(kinds.getByRole("button", { name: "Point" })).toHaveAttribute("aria-pressed", "true");
  await expect(light.getByRole("textbox", { name: "Light range", exact: true })).toHaveValue("10.00 m");
  await light.getByRole("textbox", { name: "Light range", exact: true }).fill("6");
  await light.getByRole("textbox", { name: "Light range", exact: true }).press("Enter");
  await light.getByRole("textbox", { name: "Light range", exact: true }).blur();
  await expect(light.getByRole("textbox", { name: "Light range", exact: true })).toHaveValue("6.00 m");
  // The sky's light is the engine's third kind, and has no range either.
  await run(page, "studio.selectEntity", idOf("sky"));
  await expect(kinds.getByRole("button", { name: "Ambient" })).toHaveAttribute("aria-pressed", "true");
  await expect(row("range")).toHaveCount(0);
  // Folded, it says its kind and its colour.
  await light.getByRole("button", { name: "Light", exact: true }).click();
  await expect(light).toContainText(/^Lightambient · [0-9a-f]{6}/);
});

test("a model's thing draws in the engine's passes, and its material is a group of its own: Surface and Tint, as the engine answers them", async ({
  workbench: page,
}) => {
  await openGame(page, "car");
  const transform = part(page, "Transform");
  // Draws in: the passes render.passes says draw meshes, in the order they run.
  const draws = transform.locator('[data-row="drawsIn"]');
  await expect(draws).toHaveText("Draws inmeshes");
  expect((await ipcCalls(page, "engine_read")).filter((c) => c.method === "render.passes").length).toBeGreaterThan(0);
  // Mesh is the model alone, folded, as the frame's: its file and parts.
  const mesh = part(page, "Mesh");
  await expect(mesh).toContainText(/^Meshbox\.glb · 1 part(Remove)?$/);
  await mesh.getByRole("button", { name: "Mesh", exact: true }).click();
  await expect(mesh.getByRole("textbox", { name: "Mesh tint", exact: true })).toHaveCount(0);
  await expect(mesh.locator('[data-row="material"], [data-row="p0"]')).toHaveCount(0);
  await mesh.getByRole("button", { name: "Mesh", exact: true }).click();
  // Material: open at rest under the model, the engine's lit surface and the model's tint.
  const material = part(page, "Material");
  await expect(material.getByRole("button", { name: "Material", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const box = (await material.boundingBox())!;
  const meshBox = (await mesh.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(meshBox.y + meshBox.height - 1);
  // No material named: the row is its name and "lit", with no empty box to type in.
  await expect(material.locator('[data-row="material"]')).toHaveText("Surfacelit");
  await expect(material.locator('[data-row="material"] input')).toHaveCount(0);
  await expect(material.locator('[data-row="tint"]')).toHaveText("Tintd9b98aWhy?");
  // No material named: none of the numbers a material reads; and nothing the engine does not
  // say (the model's textures, roughness, blend) and no tags.
  await expect(material.locator('[data-row="p0"]')).toHaveCount(0);
  for (const word of ["Textures", "Rough", "Blend"]) await expect(material.getByText(word)).toHaveCount(0);
  await expect(inspector(page).getByRole("region", { name: "Tags" })).toHaveCount(0);
  await shoot(page, "inspector-3d-material");
  // Folded, it says its surface and its tint.
  await material.getByRole("button", { name: "Material", exact: true }).click();
  await expect(material).toContainText(/^Materiallit · d9b98a$/);
});
