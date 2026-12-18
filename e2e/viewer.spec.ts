/**
 * The asset viewer (viewer-work/frame/viewer.html), at 1442 by 862: every way to a file of the
 * game that is not text opens it in the middle pane, where the game is, and never as an editor
 * of its bytes; a sound plays from its wave, a picture's clip plays at once, a picture is shown
 * at true pixels, an atlas with its frames outlined, a font at the game's sizes, a model by its
 * parts; a file the editor does not show says so. Looking writes nothing and moves the game
 * nowhere. The game's folder is `stubGameFolder`'s (real WAV bytes and PNG files); the engine's
 * answers for the atlas and the model are recorded from r289 (`fixtures/studio/assets-cooked-r556.json`).
 * With STUDIO_SHOTS set, pictures of each, dark and light.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;
const here = dirname(fileURLToPath(import.meta.url));
const recorded = JSON.parse(readFileSync(join(here, "fixtures", "studio", "assets-cooked-r556.json"), "utf8"));
// The repository keeps no TrueType file: the font's bytes are a WOFF2 the browser reads the same way.
const FONT = readFileSync(join(here, "..", "public", "fonts", "coldwave-serif.woff2")).toString("base64");

test.use({ viewport: { width: 1442, height: 862 } });
test.setTimeout(90_000);

const LOADS = [
  "game.toml",
  "demo.toml",
  "demo.luau",
  "sounds/jump.wav",
  "sounds/coin.wav",
  "art/hero.atlas.toml",
  "crate.glb",
  "walker.png",
  "art/hero.png",
  "art/slime.png",
  "art/tiles.png",
  "fonts/serif.ttf",
];

/** The game of `stubGameFolder(page, { cooked: true })`, with a clip on the hero's sheet, a font and a file of no kind. */
async function open(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page, { cooked: true });
  const file = recorded.car.sources.files[0];
  const box = recorded.car.cooked["box.glb"];
  const atlas = recorded.ballast.cooked["art/hero.atlas.toml"];
  const image = recorded.ballast.cooked["art/tiles.png"];
  await page.evaluate(
    async ({ file, box, atlas, image, loads, font }) => {
      const { useProject } = await import(/* @vite-ignore */ `${"/src/platform/project.ts"}`);
      const root: string = useProject.getState().project.root;
      const h = window.__ipc.handlers;
      const names = ["idle", "run_0", "run_1", "run_2", "run_3", "jump"];
      const extra: Record<string, string> = {
        "fonts/serif.ttf": font,
        "notes.bin": btoa("\u0000\u0001\u0002binary\u0000"),
      };
      const readText = h.fs_read_text!;
      h.fs_read_text = (args) => {
        const text = readText(args) as string;
        if ((args.path as string) !== `${root}/game.toml`) return text;
        return text
          .replace(
            "[clips]\n",
            '[clips]\nrun = { image = "art/hero.png", frame = [12, 17], at = [12, 0], count = 4, fps = 8 }\n',
          )
          .concat(
            '\n[fonts]\nbody = { files = ["fonts/serif.ttf"], size = 24 }\ntitle = { files = ["fonts/serif.ttf"], size = 48 }\n',
          );
      };
      const readDir = h.fs_read_dir!;
      h.fs_read_dir = (args) => {
        const listed = readDir(args) as { name: string; path: string; kind: string }[];
        const path = args.path as string;
        const add = (name: string, kind: "file" | "dir") => ({
          name,
          path: `${path}/${name}`,
          kind,
          size: 4096,
          mtimeMs: null,
          ignored: false,
          excluded: false,
          hidden: false,
        });
        if (path === root) return [...listed, add("fonts", "dir"), add("notes.bin", "file")];
        if (path === `${root}/fonts`) return [add("serif.ttf", "file")];
        return listed;
      };
      const bytesOf = (full: string): string | null => {
        const rel = full.slice(root.length + 1);
        if (extra[rel]) return extra[rel]!;
        const url = rel.endsWith(".wav") ? (h.engine_sound!({ name: rel }) as string) : null;
        return url ? url.slice(url.indexOf(",") + 1) : null;
      };
      h.fs_probe = ({ path }) => {
        const b = bytesOf(path as string);
        return { size: b ? atob(b).length : 4096, binary: !/\.(toml|luau|txt)$/.test(path as string), tooLarge: false };
      };
      h.fs_read_range = ({ path, offset }) => {
        const b = bytesOf(path as string);
        if (!b) throw { kind: "notFound", message: `${path as string} does not exist`, detail: null, data: null };
        const all = atob(b);
        return { offset, data: btoa(all.slice(offset as number)), total: all.length };
      };
      const read = h.engine_read!;
      h.engine_read = (args) => {
        // Explicit compatibility case: no standalone model picture, alongside the recorded cook answers.
        if (args.method === "assets.picture") throw { message: "E0412: no command has that name" };
        if (args.method !== "assets.sources" && args.method !== "assets.cooked") return read(args);
        if (args.method === "assets.sources")
          return JSON.stringify({ files: loads.map((path: string) => ({ ...file, path })), unlicensed: [] });
        const { path } = JSON.parse(args.params as string) as { path: string };
        if (path === "crate.glb") return JSON.stringify({ ...box, path });
        if (path === "art/hero.atlas.toml")
          return JSON.stringify({
            ...atlas,
            path,
            picture: { ...atlas.picture, width: 72, height: 17 },
            frames: names.map((name, i) => ({ name, x: i * 12, y: 0, w: 12, h: 17 })),
          });
        // A picture: its size, as the cook answers one (the recording's art/tiles.png, at each file's own size).
        const sizes: Record<string, [number, number]> = {
          "art/hero.png": [72, 17],
          "art/slime.png": [62, 8],
          "art/tiles.png": [96, 64],
          "walker.png": [960, 540],
        };
        const size = sizes[path];
        if (size)
          return JSON.stringify({ ...image, path, picture: { ...image.picture, width: size[0], height: size[1] } });
        throw { kind: "invalid", message: `E0413: assets.cooked: the game loads no file "${path}".` };
      };
      // What is heard: each start of a sound, counted; nothing is heard until Play.
      const w = window as unknown as { __heard: number[] };
      w.__heard = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (when?: number, offset?: number, duration?: number) {
        w.__heard.push(offset ?? 0);
        return start.call(this, when, offset, duration);
      };
    },
    { file, box, atlas, image, loads: LOADS, font: FONT },
  );
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
}

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ({ id, arg }) => {
      const { executeAction } = await import(/* @vite-ignore */ `${"/src/platform/actions.ts"}`);
      await executeAction(id, arg);
    },
    { id, arg },
  );

/** Where the game stands, and how many calls were made so far: looking must move neither. */
const where = (page: Page) =>
  page.evaluate(async () => {
    const { useStudio } = await import(/* @vite-ignore */ `${"/src/features/studio/store.ts"}`);
    const s = useStudio.getState();
    return { step: s.step, checksum: s.info?.checksum ?? null, calls: window.__ipc.calls.length };
  });

/** The commands sent since `from` that write a file or move the game. */
const writes = (page: Page, from: number) =>
  page.evaluate(
    (from) =>
      window.__ipc.calls
        .slice(from)
        .map((c) => c.cmd)
        // engine_read is the host's door for the engine's read-only commands: it cannot change the game.
        .filter((cmd) => cmd !== "engine_read")
        // The editor's own notes (its open tabs for agents, the window's colour, the start screen's kept moment) are not the game's.
        .filter((cmd) => !/^mcp_|^plugin:|^engine_keep_moment$/.test(cmd))
        .filter((cmd) => /write|copy|delete|rename|step|seek|set_|keep|save|reset|input|reload|edit/.test(cmd)),
    from,
  );

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      (await import(/* @vite-ignore */ `${"/src/workbench/theme.ts"}`)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/viewer-${name}-${theme}.png` });
  }
}

const viewer = (page: Page) => page.locator("[data-viewer]");

test("a sound opens from Code's files as its wave, never as bytes, plays only on Play, scrubs, and changes nothing", async ({
  workbench: page,
}) => {
  await open(page);
  const before = await where(page);
  await run(page, "studio.layout.code");
  const files = page.getByRole("listbox", { name: "The game's files" });
  await files.getByRole("option", { name: /^Sounds/ }).click();
  await files.locator("[data-file='sounds/jump.wav']").click();
  await expect(viewer(page)).toHaveAttribute("data-viewer", "sounds/jump.wav");
  // Not an editor tab of its bytes.
  await expect(page.getByRole("tab", { name: "jump.wav" })).toHaveCount(0);
  const head = viewer(page).locator("[data-facts]");
  await expect(head).toHaveText(/^0:00\.1 · 1 channel · 8,000 Hz · 8 bit · wav · \d/);
  await expect(page.getByTestId("viewer-now")).toHaveText("0:00.0");
  // Nothing heard at open.
  expect(await page.evaluate(() => (window as unknown as { __heard: number[] }).__heard.length)).toBe(0);
  await shots(page, "sound");

  // Space plays: heard once, from its start (it lasts 0.18 s, too short to catch the button pressed).
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __heard: number[] }).__heard)).toEqual([0]);
  const wave = viewer(page).getByRole("slider", { name: "Where the sound is" });
  // It ends by itself (0.18 s) and stands at its end.
  await expect(page.getByTestId("viewer-play")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("viewer-now")).toHaveText("0:00.1");
  // A press halfway on the wave puts the playhead there, silent while stopped.
  const r = (await wave.boundingBox())!;
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
  expect(Number(await wave.getAttribute("data-at"))).toBeCloseTo(0.09, 2);
  // Played from there, with the loop on, it goes round until stopped.
  await viewer(page).getByRole("button", { name: "Loop" }).click();
  await viewer(page).getByTestId("viewer-play").click();
  const heard = await page.evaluate(() => (window as unknown as { __heard: number[] }).__heard);
  expect(heard.at(-1)).toBeCloseTo(0.09, 2);
  await page.waitForTimeout(400);
  await expect(page.getByTestId("viewer-play")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Space");
  await expect(page.getByTestId("viewer-play")).toHaveAttribute("aria-pressed", "false");

  // Esc gives Code back, the game where it was, and nothing was written.
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await expect(files).toBeVisible();
  const after = await where(page);
  expect({ step: after.step, checksum: after.checksum }).toEqual({ step: before.step, checksum: before.checksum });
  expect(await writes(page, before.calls)).toEqual([]);
});

test("every way to a file that is not text opens the viewer: Assets, the dock, Find, a reference, and a file of no kind", async ({
  workbench: page,
}) => {
  await open(page);
  // The Assets tab: a press, and the arrows go through its tiles.
  const left = page.getByRole("region", { name: "Things" });
  await left.getByRole("tab", { name: "Assets", exact: true }).click();
  await left.locator("[data-asset='sounds/coin.wav']").click();
  await expect(viewer(page)).toHaveAttribute("data-viewer", "sounds/coin.wav");
  await expect(viewer(page).locator("[class*=nth]")).toHaveText(/^\d+ of \d+$/);
  await page.keyboard.press("ArrowDown");
  await expect(viewer(page)).not.toHaveAttribute("data-viewer", "sounds/coin.wav");
  await page.keyboard.press("ArrowUp");
  await expect(viewer(page)).toHaveAttribute("data-viewer", "sounds/coin.wav");
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toBeVisible();

  // The dock's browser: a double press.
  await run(page, "studio.assets.show");
  await page.getByTestId("studio-assets").locator("[data-asset='art/slime.png']").dblclick();
  await expect(viewer(page)).toHaveAttribute("data-viewer", "art/slime.png");
  await run(page, "studio.viewer.close");

  // Find: an asset found opens in the viewer.
  await run(page, "studio.find.open");
  await page.keyboard.type("jump.wav");
  const found = page.getByRole("group", { name: "Assets" }).getByRole("option").first();
  await expect(found).toContainText("jump.wav");
  await found.click();
  await expect(viewer(page)).toHaveAttribute("data-viewer", "sounds/jump.wav");
  await run(page, "studio.viewer.close");

  // A reference in a script or the Inspector opens the file through the editor's one door: the viewer, never a tab.
  for (const path of ["sounds/jump.wav", "art/hero.png", "crate.glb", "fonts/serif.ttf", "art/hero.atlas.toml"]) {
    await page.evaluate(async (path) => {
      const { editorService } = await import(/* @vite-ignore */ `${"/src/workbench/contributions.ts"}`);
      const { useProject } = await import(/* @vite-ignore */ `${"/src/platform/project.ts"}`);
      await editorService().openFile(`${useProject.getState().project.root}/${path}`, { focus: true });
    }, path);
    await expect(viewer(page)).toHaveAttribute("data-viewer", path);
  }
  await expect(page.getByRole("tab", { name: /jump\.wav|hero\.png|crate\.glb|serif\.ttf/ })).toHaveCount(0);

  // A file of no kind the editor knows: said calmly, with its size and Reveal, never its bytes.
  await run(page, "studio.viewer.close");
  await run(page, "studio.layout.code");
  const codeFiles = page.getByRole("listbox", { name: "The game's files" });
  await codeFiles.getByRole("option", { name: /^Other/ }).click();
  await codeFiles.locator("[data-file='notes.bin']").click();
  await expect(viewer(page)).toHaveAttribute("data-viewer", "notes.bin");
  await expect(viewer(page)).toContainText("This is a file the editor does not show.");
  await expect(viewer(page)).toContainText("notes.bin · 10 bytes");
  await expect(viewer(page).getByRole("button", { name: /Reveal in|Show in/ })).toBeVisible();
  await shots(page, "other");
  // And a text file still opens as text.
  await page.keyboard.press("Escape");
  await page
    .getByRole("listbox", { name: "The game's files" })
    .getByRole("option", { name: "demo.luau", exact: true })
    .dblclick();
  await expect(page.getByRole("tab", { name: "demo.luau", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(viewer(page)).toHaveCount(0);
});

test("a picture's clip plays at once at its own rate, scrubs on its frames, changes rate for the preview only, and its sheet is one press away", async ({
  workbench: page,
}) => {
  await open(page);
  const before = await where(page);
  await run(page, "studio.viewer.open", { path: "art/hero.png", list: LOADS });
  const stage = viewer(page).locator("[data-room=animation] canvas[role=img]");
  await expect(stage).toBeVisible();
  // The first picture is up within 100 ms of being asked for.
  const first = Number(await viewer(page).getAttribute("data-first-ms"));
  expect(first).toBeLessThan(100);
  await expect(viewer(page).locator("[data-facts]")).toHaveText("72 × 17 · sRGB · 1 level · cooked as image");
  await expect(viewer(page)).toContainText("Picture · 1 animation");
  // Playing: the frame moves by itself, 8 a second.
  await expect.poll(() => stage.getAttribute("data-frame")).not.toBe("0");
  await expect(page.getByTestId("viewer-play")).toHaveAttribute("aria-pressed", "true");
  await expect(viewer(page)).toContainText("of 0:00.5 · 8 frames a second");
  await expect(page.getByTestId("viewer-onion")).toHaveAttribute("aria-pressed", "false");
  await shots(page, "sprite");
  // Space holds it; the strip scrubs it to a frame.
  await page.keyboard.press("Space");
  await expect(page.getByTestId("viewer-play")).toHaveAttribute("aria-pressed", "false");
  const cells = viewer(page).locator("[data-cell]");
  await expect(cells).toHaveCount(4);
  await cells.nth(2).click();
  await expect(stage).toHaveAttribute("data-frame", "2");
  await expect(page.getByTestId("viewer-frame")).toHaveText("frame 3 of 4 · 36 0 12 17");
  // The rate for this preview: 2×; the project file is not written.
  await page.getByTestId("viewer-rate").click();
  await expect(page.getByTestId("viewer-rate")).toHaveText("2×");
  // The sheet, one press away, with the clip's frames outlined.
  await page.getByTestId("viewer-sheet").click();
  await expect(viewer(page).locator("[data-room=sheet] i")).toHaveCount(4);
  await shots(page, "sheet");
  const after = await where(page);
  expect({ step: after.step, checksum: after.checksum }).toEqual({ step: before.step, checksum: before.checksum });
  expect(await writes(page, before.calls)).toEqual([]);
});

test("a picture at true pixels zooms by the wheel, 1:1 and Fit, and says the pixel under the pointer; an atlas has its frames outlined", async ({
  workbench: page,
}) => {
  await open(page);
  await run(page, "studio.viewer.open", { path: "art/slime.png" });
  const pixels = viewer(page).locator("[data-room=sheet] canvas[role=img]");
  await expect(pixels).toBeVisible();
  expect(Number(await viewer(page).getAttribute("data-first-ms"))).toBeLessThan(100);
  expect(await pixels.evaluate((c) => getComputedStyle(c).imageRendering)).toBe("pixelated");
  const fit = Number(await pixels.getAttribute("data-zoom"));
  expect(fit).toBeGreaterThan(1);
  await pixels.hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => Number(await pixels.getAttribute("data-zoom"))).toBeGreaterThan(fit);
  await viewer(page).getByRole("button", { name: "1:1" }).click();
  await expect(pixels).toHaveAttribute("data-zoom", "1");
  await viewer(page).getByRole("button", { name: "Fit" }).click();
  await expect(pixels).toHaveAttribute("data-zoom", String(fit));
  await pixels.hover({ position: { x: 1, y: 1 } });
  await expect(page.getByTestId("viewer-pixel")).toHaveText(/^x 0 y 0 · #[0-9a-f]{6} · alpha \d+$/);
  await shots(page, "picture");

  await run(page, "studio.viewer.open", { path: "art/hero.atlas.toml" });
  await expect(viewer(page).locator("[data-facts]")).toHaveText("6 frames · page 72 × 17");
  await expect(viewer(page).locator("[data-room=sheet] i")).toHaveCount(6);
  await viewer(page).locator("[data-frame=run_1]").click();
  await expect(viewer(page)).toContainText("run_1 · 24 0 12 17");
  await shots(page, "atlas");
});

test("a font shows at the game's sizes with its glyphs; a model lists its parts and says the engine draws none alone", async ({
  workbench: page,
}) => {
  await open(page);
  await run(page, "studio.viewer.open", { path: "fonts/serif.ttf" });
  await expect(viewer(page).locator("[data-facts]")).toHaveText("the style body at 24 px · the style title at 48 px");
  await expect(viewer(page).locator("[data-room=font]")).toContainText("body · 24 px");
  await expect(viewer(page).getByRole("gridcell")).toHaveCount(95);
  await expect(viewer(page).locator("[data-room=font]")).toHaveCSS("visibility", "visible");
  await shots(page, "font");

  await run(page, "studio.viewer.open", { path: "crate.glb" });
  await expect(viewer(page)).toContainText("The engine does not draw a model alone, apart from the game, yet.");
  await expect(viewer(page).getByRole("table")).toBeVisible();
  await expect(viewer(page).getByRole("table").locator("dl > div")).toHaveText([
    "Base colour#ffffff",
    "Opacity1",
    "Metal0",
    "Rough0.8",
    "Glow0, 0, 0",
    "Blendopaque",
    "Double-sidedNo",
    "PicturesNone",
  ]);
  await shots(page, "model");
});
