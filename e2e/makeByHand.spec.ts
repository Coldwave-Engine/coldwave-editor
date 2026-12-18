/**
 * Make by hand (Gen frame 13): the same Make on a computer with no connection at all, as a
 * release build is. Every kind is still there with its ways in: choose a file or drop one, draw
 * it here, record a sound. A hand-drawn sheet comes in sliced into six cells by the gaps between
 * its frames, its frames named, its colours checked against the game's, and its note says it is
 * yours. Nothing is greyed and nothing offers a service. With the stub (a debug build) the same
 * ways sit under the connections.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConnections, stubMake } from "./connectionsFixture";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.GEN_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );

const SNAIL = "/Users/someone/Desktop/snail.png";

/** The game, with Make open on `kind`; `stub: false` is a release build: no connection at all. */
async function openMake(page: Page, kind: string, { stub = false } = {}) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await stubConnections(page, { stub });
  await stubMake(page);
  await page.evaluate((snail) => {
    // A sheet drawn by hand: six 6×8 frames, 2 px apart, in red and one blue.
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [46, 8];
    const pen = canvas.getContext("2d")!;
    for (let i = 0; i < 6; i++) {
      pen.fillStyle = "#ff0000";
      pen.fillRect(i * 8, 0, 6, 8);
      pen.fillStyle = "#0000ff";
      pen.fillRect(i * 8 + 2, 2, 2, 2);
    }
    const url = canvas.toDataURL("image/png");
    const h = window.__ipc.handlers;
    const readImage = h.fs_read_image!;
    h.fs_read_image = (args) => (args.path === snail ? url : readImage(args));
    h.fs_read_range = () => ({ offset: 0, data: url.slice(url.indexOf(",") + 1), total: 1 });
    h.fs_create_file_bytes = () => null;
  }, SNAIL);
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  await run(page, "studio.make.open", { kind });
  return page.getByTestId("studio-make");
}

/** The note written beside a kept file, as text. */
async function noteWritten(page: Page): Promise<string> {
  const writes = await ipcCalls(page, "fs_create_file_bytes");
  const note = writes.find((w) => String(w.path).endsWith(".from.toml"));
  return page.evaluate(
    (data) => new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))),
    String(note?.data),
  );
}

test("with no connection, Make is the ways to make it by hand: nothing greyed, no service offered", async ({
  workbench: page,
}) => {
  const make = await openMake(page, "sheets");
  const hand = make.getByTestId("make-by-hand");
  const ways = hand.getByRole("group", { name: "By hand" });
  await expect(ways).toContainText("Sheets · bring one in, draw one, or slice what you have");
  await expect(ways.getByRole("button", { name: "Choose a file…" })).toBeEnabled();
  await expect(ways.getByRole("button", { name: "Draw it here" })).toBeEnabled();
  // Dropped anywhere on the window, a file comes in here (the window's drop handler, makeTakesDrop).
  await expect(ways).toContainText("or drop a file anywhere on the window");
  // No connection, no service: not a row, not a price, not a word of one.
  await expect(make).not.toContainText("No connection is set up");
  await expect(make).not.toContainText("fal");
  await expect(make.getByRole("radio")).toHaveCount(0);
  await expect(make.locator("button:disabled")).toHaveCount(0);
  await shots(page, "g13-ways");
  // Every kind is still there, each with its own ways in.
  await make.getByRole("option", { name: /Sounds/ }).click();
  await expect(ways.getByRole("button", { name: "Record from the microphone" })).toBeEnabled();
  await expect(ways.getByRole("button", { name: "Draw it here" })).toHaveCount(0);
  await make.getByRole("option", { name: /Models/ }).click();
  await expect(ways.getByRole("button", { name: "Choose a file…" })).toBeEnabled();
  expect(await ipcCalls(page, "make_tries")).toEqual([]);
});

test("a hand-drawn sheet comes into the game sliced into six cells by its gaps, its frames named and colours checked, with a note that it is yours", async ({
  workbench: page,
}) => {
  const make = await openMake(page, "sheets");
  // The frames as the ask names them (an agent fills them in with the cell).
  await page.evaluate(async () => {
    const path = "/src/features/studio/make/makeStore.ts";
    (await import(/* @vite-ignore */ path)).useMake.setState({ frames: "walk 4, spit 2" });
  });
  await run(page, "studio.make.hand.choose", { path: SNAIL });
  const came = make.getByRole("group", { name: "What came in" });
  await expect(came.getByTestId("make-hand-cells")).toHaveText("6 × 8 · 6, found by the gaps");
  await expect(came.getByTestId("make-hand-picture").locator("span")).toHaveCount(6);
  await expect(came.getByTestId("make-hand-names").locator("span")).toHaveText(["walk 0–3", "spit 4–5"]);
  await expect(came.getByTestId("make-hand-colours")).toContainText(/^2 · (all|\d) of them the game's/);
  await expect(came.getByTestId("make-hand-note")).toHaveText("the desktop · by you, yours");
  // Straight into the game, as Bring in: one step of the game's undo stack, noted before the file and its note.
  const said = make.page().getByText("snail.png came in from the desktop: copied to art/, 6 frames of 6 × 8 found");
  await expect(said).toBeVisible();
  expect(await ipcCalls(page, "engine_files_step")).toEqual([{ paths: ["art/snail.png", "art/snail.png.from.toml"] }]);
  expect((await ipcCalls(page, "fs_copy")).at(-1)).toMatchObject({ from: SNAIL });
  const note = await noteWritten(page);
  expect(note).toContain('by = "hand"\nmade = "~/Desktop"\ncell = [6, 8]');
  expect(note).toContain('frames = ["walk 1", "walk 2", "walk 3", "walk 4", "spit 1", "spit 2"]');
  expect(note).toContain('colours = ["#0000ff", "#ff0000"]');
  expect(note).toMatch(/came = "sha256:[0-9a-f]{64}"/);
  await shots(page, "g13-came");
  // Its Undo, beside the line, is the step that took it in, as Bring in's is.
  await expect(said.locator("..").getByRole("button", { name: "Undo" })).toBeEnabled();
});

test("Draw it here: a cell a frame in the game's colours; Done brings the picture into the game as drawn", async ({
  workbench: page,
}) => {
  const make = await openMake(page, "sheets");
  await make.getByRole("button", { name: "Draw it here" }).click();
  const board = make.getByRole("group", { name: "Draw it here" });
  await expect(board).toContainText("4 frames of 16 × 16");
  const canvas = board.getByTestId("make-hand-board");
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  await shots(page, "g13-draw");
  await board.getByRole("button", { name: "Done" }).click();
  const came = make.getByRole("group", { name: "What came in" });
  await expect(came.getByTestId("make-hand-note")).toHaveText("drawn here · by you, yours");
  await expect(came.getByTestId("make-hand-cells")).toHaveText("16 × 16 · 4, as drawn");
  await expect(page.getByText("drawing.png was made here: written to art/, 4 frames of 16 × 16 found")).toBeVisible();
  await shots(page, "g13-drawn");
  const writes = await ipcCalls(page, "fs_create_file_bytes");
  expect(writes.map((w) => String(w.path).replace(/^.*\/(art\/)/, "$1"))).toEqual([
    "art/drawing.png",
    "art/drawing.png.from.toml",
  ]);
  // A PNG, as drawn.
  expect(String(writes[0]!.data).startsWith("iVBORw0KGgo")).toBe(true);
  expect(await noteWritten(page)).toContain('by = "hand"\nmade = "drawn here"\ncell = [16, 16]');
});

test("Record from the microphone: Stop brings the sound into sounds/ as a WAV, measured and trimmed", async ({
  workbench: page,
}) => {
  const make = await openMake(page, "sounds");
  // The microphone: a steady tone. The recorder notes on the tone's own clock when it began, so
  // the test records 0.6 s of sound that reached it, however busy the machine is.
  await page.evaluate(() => {
    const heard = window as unknown as { tone?: AudioContext; from?: number };
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      heard.tone = context;
      const tone = context.createOscillator();
      const out = context.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
    const Recorder = window.MediaRecorder;
    window.MediaRecorder = class extends Recorder {
      constructor(...args: ConstructorParameters<typeof MediaRecorder>) {
        super(...args);
        this.addEventListener("start", () => (heard.from = heard.tone?.currentTime));
      }
    };
  });
  await make.getByRole("button", { name: "Record from the microphone" }).click();
  const stop = make.getByRole("button", { name: "Stop recording" });
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  await page.waitForFunction(() => {
    const heard = window as unknown as { tone?: AudioContext; from?: number };
    return heard.tone !== undefined && heard.from !== undefined && heard.tone.currentTime - heard.from >= 0.6;
  });
  await stop.click();
  const came = make.getByRole("group", { name: "What came in" });
  await expect(came.getByTestId("make-hand-note")).toHaveText("recorded here · by you, yours");
  await expect(came.getByTestId("make-hand-sound")).toContainText(
    /\d\.\d\d s · peak \d+% · \d\.\d\d s of silence trimmed/,
  );
  await shots(page, "g13-sound");
  await expect(page.getByText("recording.wav was made here: written to sounds/")).toBeVisible();
  const wav = (await ipcCalls(page, "fs_create_file_bytes"))[0]!;
  // "RIFF" in base64.
  expect(String(wav.data).startsWith("UklGR")).toBe(true);
});

test("with the stub's connection, the ways by hand sit under it, and Make's ask is as it was", async ({
  workbench: page,
}) => {
  const make = await openMake(page, "sheets", { stub: true });
  await expect(make.getByRole("group", { name: "The ask" })).toBeVisible();
  await expect(make.getByRole("radio", { name: /stub/ })).toBeChecked();
  const ways = make.getByRole("group", { name: "By hand" });
  await expect(ways).toContainText("Or by hand");
  await ways.getByRole("button", { name: "Draw it here" }).click();
  await expect(make.getByRole("group", { name: "Draw it here" })).toBeVisible();
  await expect(make.getByRole("group", { name: "The ask" })).toHaveCount(0);
  await make.getByRole("button", { name: "Not this one" }).click();
  await expect(make.getByRole("group", { name: "The ask" })).toBeVisible();
});

test("a file dropped anywhere on the window while Make is open comes in by hand, sliced and noted, not as a plain copy", async ({
  workbench: page,
}) => {
  const make = await openMake(page, "sheets");
  await page.evaluate(async (snail) => {
    const module = "/src/workbench/fileDrop.ts";
    const { handleFileDrop } = await import(/* @vite-ignore */ module);
    await handleFileDrop([snail], 700, 200);
  }, SNAIL);
  const came = make.getByRole("group", { name: "What came in" });
  await expect(came.getByTestId("make-hand-cells")).toContainText("6, found by the gaps");
  // With the hand's note, not Bring in's.
  expect(await noteWritten(page)).toContain('by = "hand"');
});
