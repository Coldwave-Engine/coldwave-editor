/** r251 read surfaces. Stream answers are real; pictures are stubs unless STUDIO_SURFACE_PICTURES is supplied.
 * Capture the real pictures with scripts/record_surface_r251.py --pictures (docs/fork/surface-r251.md).
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { CAR, openCarGame } from "./carFixture";
import { testLineSettled } from "./studioFixture";
import type { EngineDrawn, EngineFrame } from "../src/bindings";

const here = dirname(fileURLToPath(import.meta.url));
const recorded = JSON.parse(readFileSync(join(here, "fixtures/studio/surface-r251.json"), "utf8"));
const paint = JSON.parse(readFileSync(join(here, "fixtures/studio/paint-r251.json"), "utf8"));
const pictures = process.env.STUDIO_SURFACE_PICTURES
  ? JSON.parse(readFileSync(process.env.STUDIO_SURFACE_PICTURES, "utf8"))
  : null;
// Transport stub only: a one-pixel PNG, not a model rendered by r251. Never claim rendering fidelity from it.
const modelPicture = pictures?.modelPicture ?? {
  png: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  width: 1,
  height: 1,
  view: null,
  bounds: null,
  clips: [],
  bones: [],
};
const SHOTS = process.env.STUDIO_SHOTS;
test.use({ viewport: { width: 1442, height: 862 } });

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const action = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );

async function open(page: Page, mode: "picture" | "missing" | "error" = "picture") {
  await openCarGame(page, { pick: "car" });
  await page.evaluate(
    async ({ recorded, picture, mode, textured }) => {
      const read = window.__ipc.handlers.engine_read!;
      window.__ipc.handlers.engine_read = (args) => {
        if (args.method === "assets.picture") {
          if (mode === "missing") throw { message: "E0412: no command has that name" };
          if (mode === "error") throw { message: "E0201: no graphics device" };
          return JSON.stringify(picture);
        }
        if (args.method === "assets.cooked")
          return JSON.stringify({
            ...recorded.cooked,
            parts: recorded.cooked.parts.map((part: object) => ({ ...part, paint: textured })),
          });
        if (args.method === "assets.sources") return JSON.stringify({ files: [{ path: "box.glb" }] });
        return read(args);
      };
      const path = "/src/features/studio/store.ts";
      const { useStudio } = await import(/* @vite-ignore */ path);
      // A completed reload makes the already-open Inspector ask for its model again.
      useStudio.setState({ info: { ...useStudio.getState().info } });
      const libraryPath = "/src/features/studio/library.ts";
      const { useBrought } = await import(/* @vite-ignore */ libraryPath);
      useBrought.setState((state: { times: number }) => ({ times: state.times + 1 }));
    },
    { recorded, picture: modelPicture, mode, textured: paint.textured },
  );
}

test("a model's viewer shows the engine picture through the read door without moving or writing the game", async ({
  workbench: page,
}) => {
  await open(page);
  const before = await page.evaluate(() => window.__ipc.calls.length);
  await action(page, "studio.viewer.open", { path: "box.glb" });
  const viewer = page.locator('[data-viewer="box.glb"]');
  const image = viewer.getByRole("img", { name: "The model box.glb" });
  await expect(image).toHaveAttribute("src", `data:image/png;base64,${modelPicture.png}`);
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await expect(viewer).not.toContainText("The engine does not draw a model alone");
  const reads = await ipcCalls(page, "engine_read");
  expect(reads).toContainEqual({
    method: "assets.picture",
    params: JSON.stringify({ path: "box.glb", width: 640, height: 480, yaw: 30, pitch: 20 }),
  });
  await expect(viewer.locator("[data-model-paint]")).toContainText("Rough0.8");
  await expect(viewer.locator("[data-model-paint]")).toContainText("embedded image 0");
  await expect(viewer.locator("[data-model-paint]")).not.toHaveAttribute("open");
  await expect(page.locator("[data-transport]")).toBeVisible();
  const bounds = await viewer.boundingBox();
  const transport = await page.locator("[data-transport]").boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(transport!.y + 1);
  await shoot(page, "surface-model");
  await viewer.locator("[data-model-paint] summary").click();
  await expect(viewer.locator("[data-model-paint]")).toHaveAttribute("open", "");
  await shoot(page, "surface-model-material");
  const changes = await page.evaluate(
    (from) =>
      window.__ipc.calls.slice(from).filter((call) => /^(engine_(step|set|play|reset|write)|fs_write)/.test(call.cmd)),
    before,
  );
  expect(changes).toEqual([]);
});

for (const mode of ["missing", "error"] as const)
  test(`the model viewer distinguishes ${mode} from a picture`, async ({ workbench: page }) => {
    await open(page, mode);
    await action(page, "studio.viewer.open", { path: "box.glb" });
    const viewer = page.locator('[data-viewer="box.glb"]');
    if (mode === "missing") await expect(viewer).toContainText("The engine does not draw a model alone");
    else {
      await expect(viewer.getByRole("alert")).toHaveText("E0201: no graphics device");
      await expect(viewer).not.toContainText("The engine does not draw a model alone");
    }
    await expect(viewer.getByRole("img")).toHaveCount(0);
    await shoot(page, `surface-model-${mode}`);
  });

test("the Assets parts and Inspector show the model's own read-only paint", async ({ workbench: page }) => {
  await open(page);
  await page.evaluate(async () => {
    const path = "/src/features/studio/parts.ts";
    (await import(/* @vite-ignore */ path)).usePartFolds.setState({
      chosen: { Transform: false, Mesh: true, "Mesh material": true },
    });
  });
  const inspector = page.locator('section[aria-label="Inspector"]');
  const model = inspector.locator("[data-model-paint]").first();
  await expect(model).toContainText("Base colour#ffffff");
  await expect(model).toContainText("Metal0");
  await expect(model).toContainText("Rough0.8");
  await expect(model).toContainText("Glow0, 0, 0");
  await expect(model).toContainText("Blendopaque");
  await expect(model).toContainText("Double-sidedNo");
  await expect(model).toContainText("Colourembedded image 0");
  await expect(model.locator("input, button, select")).toHaveCount(0);
  await shoot(page, "surface-inspector-paint");
  const left = page.getByRole("region", { name: "Things", exact: true });
  await left.getByRole("tab", { name: "Assets", exact: true }).click();
  await left.locator('[data-asset="box.glb"]').click();
  await expect(left.locator('[data-opened="box.glb"] [data-model-paint]')).toContainText("Rough0.8");
  await shoot(page, "surface-assets-paint");
});

test("Why shows the drawn triangle, every light share and haze even behind a nearer collider", async ({
  workbench: page,
}) => {
  const scene = structuredClone(CAR);
  // The old car frame is only a stand-in until a maintainer captures this scene's real pixels.
  if (pictures?.frame)
    for (const turn of [scene.step20, scene.step120]) turn.frame = { ...turn.frame, ...pictures.frame } as EngineFrame;
  await openCarGame(page, { recorded: scene });
  await page.evaluate(async (recorded) => {
    // The door's ordinary pick adapter takes these fields from the same ray hits.
    window.__ipc.handlers.engine_pick = () =>
      recorded.at.hits.map(({ entity, name, kind, layer, alpha }: EngineDrawn) => ({
        entity,
        name,
        kind,
        layer,
        alpha,
      }));
    window.__ipc.handlers.engine_entities = () => recorded.entities.entities;
    // This recording covers Why; do not show the car stub's unrelated Inspector values or boxes.
    // The two meshes answer the file the recorded scene gives them (`Mesh = { file = "box.glb" }`), so the
    // card can name the model and its part from the recorded `assets.cooked`.
    window.__ipc.handlers.engine_entity = ({ entity }) =>
      ["veil", "wall"].includes(recorded.entities.entities.find((e: { id: string }) => e.id === entity)?.name)
        ? [{ component: "Mesh", fields: [{ name: "file", value: { kind: "text", value: "box.glb" } }] }]
        : [];
    window.__ipc.handlers.engine_boxes = () => [];
    const read = window.__ipc.handlers.engine_read!;
    window.__ipc.handlers.engine_read = (args) => {
      if (args.method === "frame.at") return JSON.stringify(recorded.at);
      if (args.method === "render.passes") return JSON.stringify(recorded.passes);
      if (args.method === "assets.cooked") return JSON.stringify(recorded.cooked);
      return read(args);
    };
    const path = "/src/features/studio/store.ts";
    (await import(/* @vite-ignore */ path)).useStudio.setState({ entities: recorded.entities.entities });
  }, recorded);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect(picture).toBeVisible();
  await page
    .getByRole("toolbar", { name: "Tools", exact: true })
    .getByRole("button", { name: "Why is this pixel like this?", exact: true })
    .click();
  const box = (await picture.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const card = page.getByTestId("studio-pixel-card");
  await expect(page.getByTestId("studio-pixel-ring")).toBeVisible();
  await expect(card).toContainText("This pixel is veil");
  await expect(card.locator('[data-row="nearest-body"]')).toHaveCount(0);
  await expect(card.locator('[data-row="material"]')).toHaveText("Materialmaterial 0 lit, rough 0.8");
  // The engine's own triangle number, 10, and the model and part from what the cook answers.
  await expect(card.locator('[data-row="mesh"]')).toHaveText("Meshbox.glb · mesh 0 · triangle 10 of 12");
  await expect(card.locator('[data-row="triangle"]')).toHaveCount(0);
  await expect(card.locator('[data-row="light"]')).toHaveCount(1);
  // The lamp that lights the pixel leads; the two lights that give nothing are one quiet line.
  expect(await card.locator("[data-light]").evaluateAll((l) => l.map((e) => e.firstElementChild!.textContent))).toEqual(
    ["lamp", "sky", "Haze"],
  );
  for (const light of recorded.at.drawn.light.filter((l: { share: number }) => l.share > 0))
    await expect(card).toContainText(`${Math.round(light.share * 100)}%`);
  await expect(card.locator("[data-lights-nothing]")).toHaveText(
    "2 lights give nothing here: sky (the sky's sun: faces away from the sun); sun (a Sky's sun shines in its place)",
  );
  await expect(card).toContainText("1.95 m");
  expect(
    await card.locator("[data-row]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-row"))),
  ).toEqual(["thing", "mesh", "material", "passes", "light"]);
  await expect(card.locator('[data-row="light"]')).toContainText("Haze10%");
  await shoot(page, "surface-why");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
});
