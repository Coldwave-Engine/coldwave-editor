/**
 * Where the game goes: Export with its two targets and the checks before it leaves, and the
 * game played in the engine's window and in the browser. The engine's runs are replayed from
 * what r59 printed for the platformer template (`fixtures/studio/export.json`, re-rooted to
 * this project); the engine crate's tests hold its door to reading those same lines into
 * these same answers.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, picturesReady, stubDesktop, test } from "./fixtures";
import { detectStudioProject, PINNED_ENGINE, PINNED_RELEASE, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);

const SHOTS = process.env.STUDIO_SHOTS;
const here = dirname(fileURLToPath(import.meta.url));
const RECORDED = JSON.parse(readFileSync(join(here, "fixtures", "studio", "export.json"), "utf8"));
/** What the engine counted the same game's files to cost (`frost check --costs --json`), as the door reads it. */
const COSTS = (() => {
  const line = readFileSync(join(here, "..", "crates", "ide-engine", "tests", "fixtures", "costs-check.json"), "utf8");
  const costs = JSON.parse(line.trim().split("\n").at(-1)!).costs;
  for (const file of costs.files) {
    file.hintBytes = file.hint_bytes ?? null;
    file.hint = file.hint ?? null;
    delete file.hint_bytes;
  }
  // The time the engine says the check and the count took (`took_ms`, on the same line).
  return { ...costs, tookMs: 3 };
})();

interface ShipStub {
  /** Runs held until `go(name)`: the test, the export. */
  holding: string[];
  go(name: string): void;
  /** The game's test fails: at a step (true), over a stretch, or with neither named. */
  failing: boolean | "stretch" | "none";
  /** The game has no recorded run: the engine passes it with "nothing to replay". */
  unrecorded: boolean;
  /** The engine refuses players of another engine, unless told `anyEngine`. */
  otherEngine: boolean;
  /** The channel of `frost dev --web`, while it runs. */
  served: unknown;
  /** The person closes the exported program's own window: it ends by itself, with a status. */
  closeWindow(): void;
}

declare global {
  interface Window {
    __ship: ShipStub;
  }
}

/** Answers the engine's runs beside the game with what r59 printed and what the door made of it. */
async function stubShip(
  page: Page,
  options: {
    holding?: string[];
    failing?: boolean | "stretch" | "none";
    unrecorded?: boolean;
    otherEngine?: boolean;
    /** The exported web page reads `?mute` (left out: it does). */
    pageMutes?: boolean;
    /** What the running game asks of the display, as r457's game.info answers it. */
    display?: { fps: number; scale: number };
  } = {},
) {
  await page.evaluate(
    ({ recorded, options, costs, engine }) => {
      const h = window.__ipc.handlers;
      const waiting = new Map<string, () => void>();
      const ship: ShipStub = {
        holding: options.holding ?? [],
        go(name) {
          ship.holding = ship.holding.filter((held) => held !== name);
          waiting.get(name)?.();
        },
        failing: options.failing ?? false,
        unrecorded: options.unrecorded ?? false,
        otherEngine: options.otherEngine ?? false,
        served: null,
        closeWindow() {
          closing?.();
        },
      };
      let closing: (() => void) | null = null;
      window.__ship = ship;
      const held = (name: string) =>
        ship.holding.includes(name) ? new Promise<void>((go) => waiting.set(name, go)) : Promise.resolve();
      const say = (channel: unknown, lines: string[]) => {
        for (const text of lines) window.__ipc.send(channel, { kind: "line", text });
      };
      // The Test button's door: `frost test` on the game's folder, as r59 answered it.
      // The game's project file has a page for the web: the inspector names its line.
      const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
      const project = Object.keys(files).find((path) => path.endsWith("/game.toml"))!;
      files[project] += '\n[web]\ntitle = "Acme"\n';
      // The page the engine wrote for the web reads `?mute`, as a page of a game with sounds
      // does from the engine that has it; an older engine's does not.
      if (options.pageMutes !== false)
        files[project.replace(/game\.toml$/, "export/web/index.html")] =
          '<script>var options = new URLSearchParams(location.search); if (options.has("mute")) {}</script>';
      // The person's home folder holds the game: its export's path is written from `~`.
      h["plugin:path|resolve_directory"] = () => "/dev";
      // The engine in use, as the pinned build names itself.
      const status = h.engine_status!;
      h.engine_status = (args) => ({ ...(status(args) as object), frostVersion: engine });
      h.engine_test = async () => {
        await held("test");
        // The time the engine says the test took (`took_ms`).
        if (ship.unrecorded) {
          // As r168 says it of a project file with no `replay`.
          const none = "nothing to replay (no `replay` in the project)";
          const each = [{ run: "game.toml", passed: true, line: none }];
          return { ...recorded.test.result, tookMs: 2, line: none, said: none, steps: null, each };
        }
        if (!ship.failing) return { ...recorded.test.result, tookMs: 131 };
        // As the engine says each: a step it found, a stretch between two checkpoints, or neither.
        const said =
          ship.failing === "stretch"
            ? "the game first goes another way between step 0 and step 256: the run checksum there is 0a1b2c3d4e5f6071, and `checkpoints` says 17ad4c834b971183"
            : ship.failing === "none"
              ? "the run checksum is 0a1b2c3d4e5f6071, and `replay` says 17ad4c834b971183"
              : "step 131 has world checksum 0a1b2c3d4e5f6071, and `replay` says 17ad4c834b971183";
        const step = ship.failing === true ? 131 : null;
        const stretch = ship.failing === "stretch" ? { from: 0, to: 256 } : null;
        return { ...recorded.test.result, passed: false, failed: 1, step, stretch, line: said, said };
      };
      h.engine_export = async ({ target, anyEngine, onEvent }) => {
        const run = ship.otherEngine && !anyEngine ? recorded.refused : recorded[target as string];
        window.__ipc.send(onEvent, { kind: "folder", folder: run.folder, held: false });
        say(onEvent, run.lines);
        await held("export");
        return run.result;
      };
      h.engine_dev = ({ web, onEvent }) =>
        new Promise((done) => {
          if (web) {
            ship.served = onEvent;
            window.__ipc.send(onEvent, { kind: "line", text: "serving http://127.0.0.1:65316/" });
            window.__ipc.send(onEvent, { kind: "serving", url: "http://127.0.0.1:65316/" });
          } else {
            window.__ipc.send(onEvent, { kind: "line", text: "ready in 274 ms" });
          }
          waiting.set(web ? "browser" : "window", () => done({ code: null, stopped: true, refusal: null }));
        });
      h.engine_play_exported = ({ target, onEvent }) =>
        new Promise((done) => {
          if (target === "web") {
            window.__ipc.send(onEvent, { kind: "line", text: "serving http://127.0.0.1:5555/" });
            window.__ipc.send(onEvent, { kind: "serving", url: "http://127.0.0.1:5555/" });
          } else {
            // As the exported player says it once its window is up.
            window.__ipc.send(onEvent, { kind: "line", text: "frost_player: playing game/game.toml" });
            closing = () => done({ code: 1, stopped: false, refusal: null });
          }
          waiting.set(target === "web" ? "browser" : "exported", () =>
            done({ code: null, stopped: true, refusal: null }),
          );
        });
      h.engine_costs = () => costs;
      if (options.display)
        for (const name of ["engine_info", "engine_start"] as const) {
          const was = h[name]!;
          h[name] = async (args) => ({ ...((await was(args)) as object), display: options.display });
        }
      // The project file's [web] table, as the engine door reads it and sets one key of it.
      const page: Record<string, unknown> = {
        title: "Acme",
        loader: null,
        background: null,
        accent: null,
        windowBackground: 0x15171c,
        line: 5,
      };
      h.engine_web_page = () => ({ ...page });
      // The frame's size, [window] size: the engine's own until the file names one.
      let size: { width: number; height: number; written: boolean } = { width: 960, height: 540, written: false };
      h.engine_window_size = () => ({ ...size });
      // Each size set is a step on the engine's stack: undo and redo write the file as it was.
      const sizes = [size];
      let at = 0;
      const steps = () => ({ undo: at, redo: sizes.length - 1 - at });
      const move = (by: number) => {
        at += by;
        size = sizes[at]!;
        return { kind: "value", step: at + (by < 0 ? 1 : 0), files: ["game.toml"], ...steps() };
      };
      h.engine_set_window_size = ({ width, height }) => {
        size =
          width === null
            ? { width: 960, height: 540, written: false }
            : { width: width as number, height: height as number, written: true };
        sizes.splice(at + 1, sizes.length, size);
        at += 1;
        return at;
      };
      // What the game asks of the display ([window] fps and vsync, [render] scale), as the door
      // reads the project file and sets one key of it; a value the engine refuses is refused here.
      const display: Record<string, unknown> = { fps: null, vsync: null, scale: null, threeD: false };
      h.engine_display = () => ({ ...display });
      h.engine_set_display = ({ field, value }) => {
        if (field === "fps" && value !== null && !(Number(value) >= 0 && Number(value) <= 240))
          throw "A cap is a whole number of pictures a second from 0 to 240";
        display[field as string] = value === null ? null : field === "vsync" ? value === "true" : Number(value);
        return 1;
      };
      h.engine_steps = () => ({ kind: at ? "value" : null, step: at, files: at ? ["game.toml"] : [], ...steps() });
      h.engine_trial_undo = () => move(-1);
      h.engine_trial_redo = () => move(1);
      // The game's first picture, as the engine draws it with no window: the platformer's floor and player.
      h.engine_first_picture = () => {
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [96, 54];
        const g = canvas.getContext("2d")!;
        g.fillStyle = "#15171c";
        g.fillRect(0, 0, 96, 54);
        g.fillStyle = "#4b5160";
        g.fillRect(0, 44, 96, 2);
        g.fillStyle = "#f2364b";
        g.fillRect(12, 36, 8, 8);
        return canvas.toDataURL();
      };
      h.engine_set_web_page = ({ field, value }) => {
        page[field as string] =
          value === null || field === "title" || field === "loader" ? value : parseInt(value as string, 16);
        return 1;
      };
      h.engine_run_stop = ({ kind }) => {
        waiting.get(kind as string)?.();
        return true;
      };
    },
    { recorded: RECORDED, options, costs: COSTS, engine: PINNED_ENGINE },
  );
}

/**
 * Where the stub says the engine serves the export, a page stands in for the exported one: the
 * game's real picture (first-2d at step 80), as the page draws it.
 */
async function serveExportPage(page: Page) {
  const picture = readFileSync(join(here, "fixtures", "studio", "frame_00080.png")).toString("base64");
  await page.route("http://127.0.0.1:5555/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><body style="margin:0;height:100vh;display:grid;place-items:center;background:#0b0c10"><img alt="" src="data:image/png;base64,${picture}" style="width:100%;max-width:852px;image-rendering:pixelated"></body>`,
    }),
  );
}

async function openGame(page: Page, options?: Parameters<typeof stubShip>[1]) {
  // Pictures are taken at the frame's size.
  if (SHOTS) await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await stubShip(page, options);
  await serveExportPage(page);
  await detectStudioProject(page);
}

async function chooseExport(page: Page, row: "This computer" | "The web") {
  await page.getByTestId("studio-export").click();
  await page.getByRole("menu").getByRole("menuitem", { name: row }).click();
}

const view = (page: Page) => page.getByRole("region", { name: "Export", exact: true });
/** The left column while the export is shown: the checks before it leaves. */
const checks = (page: Page) => page.getByRole("region", { name: "Before it leaves" });
const check = (page: Page, name: string) => checks(page).getByRole("listitem").filter({ hasText: name });
/** The top of the right column: the picked target's inspector. */
const inspector = (page: Page) => page.getByRole("region", { name: "The export's target" });

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  // The inspector's head shows the exported page's picture: it is there before the shot.
  const head = page.getByRole("region", { name: "The export's target" });
  if (await head.count()) await picturesReady(head, "the export inspector's picture");
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      const { applyThemeAttributes } = await import(/* @vite-ignore */ path);
      applyThemeAttributes(theme);
    }, theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
  await page.evaluate(async () => {
    const path = "/src/workbench/theme.ts";
    const { applyThemeAttributes } = await import(/* @vite-ignore */ path);
    applyThemeAttributes("dark");
  });
}

test("Export for this computer tests the game, then the engine writes it into the game's export folder", async ({
  workbench: page,
}) => {
  await openGame(page, { holding: ["test"] });
  const stage = page.locator("[data-stage]");
  await expect(stage).toBeVisible();
  await expect(page.getByTestId("studio-target")).toHaveText("Desktop");
  await chooseExport(page, "This computer");
  // The export stands in place of the game: the checks in the things' place, the target's
  // inspector at the top of the right column.
  await expect(view(page)).toBeVisible();
  await expect(page.getByTestId("studio-export")).toHaveAttribute("aria-pressed", "true");
  await expect(stage).toBeHidden();
  await expect(page.getByRole("region", { name: "Things" })).toHaveCount(0);
  await expect(view(page)).toContainText("Testing the game before it leaves…");
  await page.evaluate(() => window.__ship.go("test"));

  await expect(view(page)).toContainText("Exported to~/acme-api/export/desktop");
  // The engine's test, in the frame's words: its steps and pictures, not its checksum.
  await expect(check(page, "Tests pass")).toContainText(
    "1 of 1. The 3,509 recorded steps play back the same, and the 3 pictures match.",
  );
  // Each check's time is the engine's own: the test's, then the check that read the files.
  await expect(check(page, "Tests pass")).toContainText("0.13 s");
  await expect(check(page, "No problems")).toContainText("3 ms");
  // What the engine's check read, by its own count of the game's files.
  await expect(check(page, "No problems")).toContainText(
    "game.toml, 1 scene and 2 scripts were read. Nothing in them is wrong.",
  );
  // The engine counted what the files cost: every file the export copies is there.
  await expect(check(page, "Every asset found")).toContainText(
    "The 17 files the export copies are in the game's folder.",
  );
  await expect(check(page, "The same engine")).toContainText(
    `${PINNED_RELEASE}The player is the engine that ran the tests.`,
  );
  await expect(check(page, "Saves need an id")).toContainText(
    'The game saves and names no id, so saves are kept under "acme-api". Write an id',
  );
  await expect(checks(page)).toContainText("Not there yet");
  // Phones are exported by the engine from the command line today; consoles are planned.
  await expect(checks(page)).toContainText(
    "Phones from the command linefrost export ios and frost export android make the apps today. Buttons here are coming.",
  );
  await expect(checks(page)).toContainText(
    "Consoles are plannedA port needs an agreement with each platform holder first.",
  );
  await expect(checks(page)).not.toContainText("No phones, no consoles");
  // The two targets side by side, each with the engine's own count of what it wrote.
  const card = page.getByTestId("studio-export-desktop");
  await expect(card).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByRole("row")).toHaveText([
    /^acme-apithe player, ready-made3\.98 MB$/,
    /^game\/game\.tomlthe project6\.0 KB$/,
    /^game\/level\.tomlthe scenes, as written7\.5 KB$/,
    /^game\/main\.luau \+1the scripts, as written35\.5 KB$/,
    /^game\/sounds art13 files, as they are196\.9 KB$/,
    /^the folder18 files4\.23 MB$/,
  ]);
  await expect(card).toContainText("Exported just now, with the game as it is");
  await expect(page.getByTestId("studio-export-web")).toContainText("Not exported yet.");
  await expect(inspector(page)).toContainText("This computer");
  await expect(inspector(page)).toContainText("none: the folder is the game");
  expect((await ipcCalls(page, "engine_export"))[0]).toMatchObject({
    target: "desktop",
    folder: null,
    anyEngine: false,
  });
  await shoot(page, "export-desktop");

  // The program's window: its two sides, the engine's own shown faint until one is written.
  const width = inspector(page).getByRole("textbox", { name: "Width" });
  await expect(width).toHaveValue("960");
  await expect(inspector(page).getByRole("textbox", { name: "Height" })).toHaveValue("540");
  await width.fill("320");
  await width.press("Enter");
  await expect.poll(() => ipcCalls(page, "engine_set_window_size")).toEqual([{ width: 320, height: 540 }]);
  await expect(width).toHaveValue("320");
  await expect(inspector(page).getByRole("textbox", { name: "Height" })).toHaveValue("540");
  // Break 57: the bar's Undo writes the file back and Redo writes it again; the boxes show the file.
  const height = inspector(page).getByRole("textbox", { name: "Height" });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_trial_undo").then((c) => c.length)).toBe(1);
  await expect(width).toHaveValue("960");
  await expect(height).toHaveValue("540");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_trial_redo").then((c) => c.length)).toBe(1);
  await expect(width).toHaveValue("320");
  await expect(height).toHaveValue("540");
  // This computer's inspector, every section open, as the frame orders them.
  await inspector(page)
    .getByRole("button", { name: /Other systems/ })
    .click();
  await expect(inspector(page).getByRole("region")).toHaveText([
    /^The program/,
    /^The display/,
    /^Plays on/,
    /^The folder/,
    /^Other systems/,
    /^Choices/,
  ]);
  await shoot(page, "export-desktop-sections");

  // The exported program plays in its own window, and closes from here as it was started.
  await view(page).getByRole("button", { name: "Play it in its own window" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_play_exported"))
    .toEqual([expect.objectContaining({ target: "desktop" })]);
  await expect(view(page).getByRole("button", { name: "Close its window" })).toBeVisible();
  await shoot(page, "export-desktop-playing");
  await view(page).getByRole("button", { name: "Close its window" }).click();
  await expect.poll(() => ipcCalls(page, "engine_run_stop")).toContainEqual({ kind: "exported" });
  await expect(view(page).getByRole("button", { name: "Close its window" })).toHaveCount(0);
  await expect(view(page).getByRole("button", { name: "Play it in its own window" })).toBeEnabled();
  // Closed by the person from the window itself: no error is raised for it, whatever its status.
  await view(page).getByRole("button", { name: "Play it in its own window" }).click();
  await expect(view(page).getByRole("button", { name: "Close its window" })).toBeVisible();
  await page.evaluate(() => window.__ship.closeWindow());
  await expect(view(page).getByRole("button", { name: "Play it in its own window" })).toBeVisible();
  await expect(page.getByText("The exported game closed")).toHaveCount(0);

  // The folder holds the player and the game's files, in the engine's counts.
  const folder = inspector(page).getByRole("region", { name: "The folder" });
  await expect(folder).toContainText("The player3.98 MB");
  await expect(folder).toContainText("in 17 files, as written");
  // The engine's own options of the next export: the recording goes along when it is ticked.
  await inspector(page)
    .getByRole("checkbox", { name: /export it too/ })
    .check();
  await view(page).getByRole("button", { name: "Export again" }).click();
  await expect.poll(async () => (await ipcCalls(page, "engine_export")).length).toBe(2);
  expect((await ipcCalls(page, "engine_export"))[1]).toMatchObject({ target: "desktop", slim: false, recording: true });
  await expect(view(page)).toContainText("Exported to~/acme-api/export/desktop");

  await view(page).getByRole("button", { name: "Open the folder" }).click();
  await expect
    .poll(() => ipcCalls(page, "plugin:opener|reveal_item_in_dir"))
    .toEqual([{ paths: ["/dev/acme-api/export/desktop"] }]);
  // Back to the game, from Export's own menu: the things and the picture come back.
  await page.getByTestId("studio-export").click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Back to the game" }).click();
  await expect(view(page)).toHaveCount(0);
  await expect(stage).toBeVisible();
  await expect(page.getByRole("region", { name: "Things" })).toBeVisible();
});

test("The display's cap and its wait for the display are set in the project file, and what the game asks now is said", async ({
  workbench: page,
}) => {
  // The running game asks for 20 pictures a second (a script's frame.fps(20)), as r457's game.info says.
  await openGame(page, { display: { fps: 20, scale: 1 } });
  await chooseExport(page, "This computer");
  const display = inspector(page).getByRole("region", { name: "The display" });
  const cap = display.getByRole("textbox", { name: "Most pictures a second" });
  // Nothing written: the engine's own 0, as many as the display shows; the game's own ask beside it.
  await expect(cap).toHaveValue("");
  await expect(cap).toHaveAttribute("placeholder", "0");
  await expect(display).toContainText("now 20");
  await cap.fill("300");
  await cap.press("Enter");
  await expect(page.getByText("The display was not set")).toBeVisible();
  await cap.fill("30");
  await cap.press("Enter");
  await expect
    .poll(() => ipcCalls(page, "engine_set_display"))
    .toEqual([
      { field: "fps", value: "300" },
      { field: "fps", value: "30" },
    ]);
  await expect(cap).toHaveValue("30");
  // Each picture waits for the display unless the file says it does not.
  const each = display.getByRole("button", { name: "Each picture" });
  await expect(each).toHaveText("Waits for the display");
  await each.click();
  await page.getByRole("menu").getByRole("menuitemcheckbox", { name: "Shown when drawn" }).click();
  await expect
    .poll(() => ipcCalls(page, "engine_set_display").then((c) => c.at(-1)))
    .toEqual({
      field: "vsync",
      value: "false",
    });
  await expect(each).toHaveText("Shown when drawn");
  // A 2D game whose file names no scale has no row for it: its scene is drawn whole.
  await expect(display.getByRole("textbox", { name: "Scene scale" })).toHaveCount(0);
  await shoot(page, "export-desktop-display");
});

test("Export for the web plays the exported page in place, and says what each browser downloads", async ({
  workbench: page,
}) => {
  await openGame(page);
  await chooseExport(page, "The web");
  await expect(view(page)).toContainText("Exported to~/acme-api/export/web");
  await expect(page.getByTestId("studio-target")).toHaveText("Web");
  // The exported page itself, served by the engine as it was written, runs in the picture.
  const page_ = page.getByTitle("The exported page, running here");
  await expect(page_).toHaveAttribute("src", "http://127.0.0.1:5555/");
  // Its sound, beside reload: pressed while the page plays its sound; unpressed, the engine's
  // page is opened again with `?mute`, and pressed again, without it.
  const tools = page.getByTestId("studio-export-stage");
  await expect(tools.getByRole("button", { name: "Load it again" })).toBeVisible();
  const sound = tools.getByRole("button", { name: "Sound" });
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  await sound.click();
  await expect(page_).toHaveAttribute("src", "http://127.0.0.1:5555/?mute");
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  // The pointer off the button, so the shot shows its state and not its hover.
  await page.mouse.move(10, 400);
  await shoot(page, "export-web-muted");
  await sound.click();
  await expect(page_).toHaveAttribute("src", "http://127.0.0.1:5555/");
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  expect((await ipcCalls(page, "engine_play_exported"))[0]).toMatchObject({ target: "web" });
  const stageNow = page.getByTestId("studio-export-stage");
  await expect(stageNow).toContainText(
    "Play in a browser, in the Web menu, uses the engine's dev server, not this export",
  );
  await expect(stageNow).toContainText("served from this computer while the editor is open");
  const card = page.getByTestId("studio-export-web");
  await expect(card).toContainText("898.4 KB to download");
  await expect(card.getByRole("row")).toHaveText([
    /^writtengzipped$/,
    /^index\.htmlthe page, with its loader20\.1 KB6\.5 KB$/,
    /^gpu\/the WebGPU player1\.86 MB787\.3 KB$/,
    /^gl\/the player for older browsers3\.93 MB1\.52 MB$/,
    /^game\/your game's files, as written245\.8 KB104\.5 KB$/,
    /^one browserthe page, your game, one player2\.12 MB898\.4 KB$/,
  ]);
  // The inspector's head: where the export is and where the project file sets the page.
  await expect(inspector(page)).toContainText("The webexport/web · game.toml:5");
  // Its head shows the page as the game first draws it.
  await expect(
    inspector(page).getByRole("img", { name: "The exported page, as the game first draws it" }),
  ).toBeVisible();
  // Export again has its key in the game's layouts: ⌘E, ahead of Recent Files.
  await expect(
    view(page)
      .getByRole("button", { name: /^Export again/ })
      .locator("kbd"),
  ).toHaveText(/^(⌘E|Ctrl\+E)$/);
  await expect(inspector(page)).toContainText("A browser downloads");
  // For the web, the folder opens to what each of the game's files costs, the largest first.
  await inspector(page)
    .getByRole("button", { name: /The folder/ })
    .click();
  await expect(
    inspector(page).getByRole("list", { name: "What the game's files cost" }).getByRole("listitem").first(),
  ).toContainText("sounds/theme.wav");
  // The dock says which engine the player is.
  await expect(view(page).getByTestId("studio-engine-line")).toHaveText(
    `engine ${PINNED_RELEASE} · the player is the engine that tested the game`,
  );
  await expect(inspector(page)).toContainText("most of it");
  await shoot(page, "export-web");
  // The page it shows while the player downloads, written into the project file's [web].
  const thePage = inspector(page).getByRole("region", { name: "The page" });
  await expect(thePage.getByRole("textbox", { name: "Title" })).toHaveValue("Acme");
  await expect(thePage.getByRole("button", { name: "Loader" })).toHaveText("The mark and real progress");
  await expect(thePage.getByRole("textbox", { name: "Behind", exact: true })).toHaveAttribute("placeholder", "15171c");
  await thePage.getByRole("textbox", { name: "Accent", exact: true }).fill("ffec27");
  await thePage.getByRole("textbox", { name: "Accent", exact: true }).press("Enter");
  await expect.poll(() => ipcCalls(page, "engine_set_web_page")).toEqual([{ field: "accent", value: "ffec27" }]);
  await expect(thePage.getByRole("textbox", { name: "Accent", exact: true })).toHaveValue("ffec27");
  await thePage.getByRole("button", { name: "Loader" }).click();
  await page.getByRole("menu").getByRole("menuitemcheckbox", { name: "Nothing of the engine's" }).click();
  await expect.poll(() => ipcCalls(page, "engine_set_web_page")).toHaveLength(2);
  expect((await ipcCalls(page, "engine_set_web_page"))[1]).toEqual({ field: "loader", value: "none" });
  // The browser opens at the same address; the editor did not open it before it was asked.
  expect(await ipcCalls(page, "plugin:opener|open_url")).toEqual([]);
  await view(page).getByRole("button", { name: "Open in the browser" }).click();
  await expect.poll(() => ipcCalls(page, "plugin:opener|open_url")).toEqual([{ url: "http://127.0.0.1:5555/" }]);
  expect(await ipcCalls(page, "engine_dev")).toEqual([]);
  // ⌘E exports again, for the target picked.
  await view(page)
    .getByRole("button", { name: /^Export again/ })
    .focus();
  await page.keyboard.press("ControlOrMeta+KeyE");
  await expect.poll(() => ipcCalls(page, "engine_export")).toHaveLength(2);
  expect((await ipcCalls(page, "engine_export"))[1]).toMatchObject({ target: "web" });
});

test("An exported page that does not read ?mute offers no sound button", async ({ workbench: page }) => {
  await openGame(page, { pageMutes: false });
  await chooseExport(page, "The web");
  await expect(page.getByTitle("The exported page, running here")).toHaveAttribute("src", "http://127.0.0.1:5555/");
  await expect(page.getByTestId("studio-export-stage").getByRole("button", { name: "Load it again" })).toBeVisible();
  await expect(page.getByTestId("studio-export-stage").getByRole("button", { name: "Sound" })).toHaveCount(0);
});

test("A game whose test fails is held until it is told to export anyway", async ({ workbench: page }) => {
  await openGame(page, { failing: true });
  await chooseExport(page, "This computer");
  // The bar's press ends in the row that says why, in the home card's words, and what to do.
  await expect(view(page)).toContainText("Not exported: the test fails at step 131");
  await expect(view(page).getByRole("button", { name: "Export anyway" })).toBeVisible();
  await expect(view(page).getByRole("button", { name: "Go there" })).toBeVisible();
  // The failing check is the first of Before it leaves, with the engine's sentence.
  await expect(checks(page).getByRole("listitem").first()).toContainText("Tests fail");
  await expect(check(page, "Tests fail")).toContainText(
    "Step 131 has world checksum 0a1b2c3d4e5f6071, and replay says 17ad4c834b971183",
  );
  // Nothing is written to the folder until Export anyway.
  expect(await ipcCalls(page, "engine_export")).toEqual([]);
  await shoot(page, "export-held");
  await view(page).getByRole("button", { name: "Export anyway" }).click();
  await expect(view(page)).toContainText("Exported to~/acme-api/export/desktop");
  // The test still fails, and is still said to.
  await expect(check(page, "Tests fail")).toBeVisible();
});

test("A game with no recorded run is exported, its test check a warning that it played nothing", async ({
  workbench: page,
}) => {
  await openGame(page, { unrecorded: true });
  await chooseExport(page, "This computer");
  await expect(view(page)).toContainText("Exported to~/acme-api/export/desktop");
  // Nothing played is no pass: not "Tests pass", not "1 of 1".
  const none = check(page, "No run recorded yet");
  await expect(none).toHaveAttribute("data-state", "warn");
  await expect(none).toContainText(
    "The game has no recorded run, so its test plays nothing. Record one with Record this run.",
  );
  await expect(none).toContainText("2 ms");
  await expect(check(page, "Tests pass")).toHaveCount(0);
  await shoot(page, "export-norun");
});

test("Go there leaves the held export for the game, at the step its test fails at", async ({ workbench: page }) => {
  await openGame(page, { failing: true });
  await chooseExport(page, "This computer");
  await view(page).getByRole("button", { name: "Go there" }).click();
  await expect(view(page)).toBeHidden();
  await expect(page.getByTestId("studio-surface")).toBeVisible();
  await expect.poll(() => ipcCalls(page, "engine_seek_recorded")).toEqual([{ step: 131 }]);
});

test("A test that fails over a stretch holds the export, and Go there goes to the stretch's start", async ({
  workbench: page,
}) => {
  await openGame(page, { failing: "stretch" });
  await chooseExport(page, "This computer");
  await expect(view(page)).toContainText("Not exported: the test fails between step 0 and step 256");
  await shoot(page, "export-held-stretch");
  await view(page).getByRole("button", { name: "Go there" }).click();
  await expect(view(page)).toBeHidden();
  await expect.poll(() => ipcCalls(page, "engine_seek_recorded")).toEqual([{ step: 0 }]);
});

test("A test that names no step holds the export, and offers the tests themselves", async ({ workbench: page }) => {
  await openGame(page, { failing: "none" });
  await chooseExport(page, "This computer");
  await expect(view(page)).toContainText("Not exported: the test fails");
  // Nowhere to go: no Go there, the tests instead.
  await expect(view(page).getByRole("button", { name: "Go there" })).toHaveCount(0);
  await expect(view(page).getByRole("button", { name: "Export anyway" })).toBeVisible();
  await shoot(page, "export-held-none");
  await view(page).getByRole("button", { name: "Open the tests" }).click();
  await expect(view(page)).toBeHidden();
  await expect(page.getByRole("region", { name: "Tests" })).toBeVisible();
});

test("The engine's refusal of another engine's players is said in its words, and answered by one press", async ({
  workbench: page,
}) => {
  await openGame(page, { otherEngine: true });
  await chooseExport(page, "This computer");
  await expect(view(page).getByRole("alert")).toHaveText("Not exported: its players would be another engine's.");
  // The check of the engine has the engine's own words, with its code.
  const engine = check(page, "Another engine's players");
  await expect(engine).toContainText("E0517");
  // What the engine writes between backticks is set as a name, without them.
  await expect(engine).toContainText("This frost was built from the engine at commit 0502bda95149");
  await expect(engine).toContainText("--any-engine exports all the same.");
  await expect(engine.locator("code").first()).toHaveText("frost");
  await shoot(page, "export-refused");
  await view(page).getByRole("button", { name: "Export with those players" }).click();
  await expect(view(page)).toContainText("Exported to~/acme-api/export/desktop");
  expect((await ipcCalls(page, "engine_export")).map((c) => c.anyEngine)).toEqual([false, true]);
});

test("The game plays in the engine's window and in the browser, by the engine's own commands", async ({
  workbench: page,
}) => {
  await openGame(page);
  const target = page.getByTestId("studio-target");
  // At rest, as the frame draws it: the target and Export at the bar's right end, a line on
  // each side, with the game's picture drawn.
  await expect(target).toBeVisible();
  await expect(
    page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await shoot(page, "bar-rest");
  await target.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitemcheckbox")).toHaveText(["Desktop", "Web"]);
  await menu.getByRole("menuitem", { name: "Play in a window" }).click();
  expect((await ipcCalls(page, "engine_dev"))[0]).toMatchObject({ web: false });
  await expect(target).toHaveAttribute("data-playing", "");

  await target.click();
  await menu.getByRole("menuitem", { name: "Play in the browser" }).click();
  // The browser opens where the engine serves the game.
  await expect.poll(() => ipcCalls(page, "plugin:opener|open_url")).toEqual([{ url: "http://127.0.0.1:65316/" }]);
  await expect(target).toHaveAttribute("title", "The game is served to the browser at http://127.0.0.1:65316/");
  await target.click();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Play in a window",
    "Close the game's window",
    "Open the game in the browser again",
    "Stop serving the game to the browser",
  ]);
  await shoot(page, "target-menu");
  await menu.getByRole("menuitem", { name: "Stop serving the game to the browser" }).click();
  expect((await ipcCalls(page, "engine_run_stop")).at(-1)).toEqual({ kind: "browser" });
  await target.click();
  await menu.getByRole("menuitem", { name: "Close the game's window" }).click();
  await expect(target).not.toHaveAttribute("data-playing");
});

/** A kit token as the page resolves it now, to compare a computed colour with. */
async function token(page: Page, name: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = `var(${name})`;
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);
}

test("The export's inspector, cards and tags are drawn in the kit's sizes and inks, as the frame's", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await openGame(page);
  await chooseExport(page, "The web");
  await expect(view(page)).toContainText("Exported to~/acme-api/export/web");
  const inks = await Promise.all(
    ["--ink", "--ink2", "--ink3", "--ink4", "--s3", "--ln2"].map((name) => token(page, name)),
  );
  const [ink, ink2, ink3, ink4, s3, ln2] = inks as [string, string, string, string, string, string];
  const stage = page.getByTestId("studio-export-stage");
  // The picture's tags: the note about the dev server quiet, the address a link in the first ink.
  await expect(stage.getByText("Play in a browser, in the Web menu", { exact: false })).toHaveCSS("color", ink3);
  const address = stage.getByText("http://127.0.0.1:5555/");
  await expect(address).toHaveCSS("color", ink);
  await expect(address).toHaveCSS("text-decoration-line", "underline");

  // The row under the picture: its buttons 6 apart.
  const again = view(page).getByRole("button", { name: "Export again" });
  const folder = view(page).getByRole("button", { name: "Open the folder" });
  const a = (await again.boundingBox())!;
  const b = (await folder.boundingBox())!;
  expect(Math.round(b.x - (a.x + a.width))).toBe(6);

  // The cards: what each is, and that nothing is built while the ready players are copied.
  const web = page.getByTestId("studio-export-web");
  const desktop = page.getByTestId("studio-export-desktop");
  await expect(web).toContainText("A page, your game's files and two players; a browser takes one. Nothing is built.");
  // The player named as the engine names it (no title here: the folder's name), as the frame names it.
  await expect(desktop).toContainText(
    "The player, named acme-api, with your game's files beside it. Nothing is built: a ready player and your game's files.",
  );
  await expect(web.getByRole("columnheader", { name: "written" })).toHaveCSS("color", ink4);
  const sum = web.getByRole("row").filter({ hasText: "one browser" });
  await expect(sum.getByRole("cell").nth(2)).toHaveCSS("color", ink2);
  const foot = web.locator("[class*='cardFoot']");
  expect(Math.round((await foot.boundingBox())!.height)).toBe(28);
  await expect(foot).toHaveCSS("font-size", "11.5px");
  await expect(foot.locator("svg")).toHaveAttribute("data-icon", "check");
  await expect(foot.getByText("20 files")).toHaveCSS("color", ink3);

  // The inspector, in the kit's rows: a head of 22, rows of 26 with the name in 76 and the
  // Why? column kept, fields 22 high in mono, the select filled.
  const insp = inspector(page);
  await expect(insp.getByText(/^export\/web · game\.toml/)).toHaveCSS("font-size", "11px");
  await expect(insp.getByText(/^export\/web · game\.toml/)).not.toHaveCSS("font-family", /Mono/);
  const head = insp.getByRole("button", { name: "The page", exact: true });
  expect(Math.round((await head.boundingBox())!.height)).toBe(22);
  expect(Math.round((await head.boundingBox())!.y)).toBe(37 + 46 + 4);
  const title = insp.getByRole("textbox", { name: "Title" });
  const t = (await title.boundingBox())!;
  expect([Math.round(t.x), Math.round(t.height), Math.round(t.x + t.width)]).toEqual([
    1102 + 28 + 76,
    22,
    1442 - 6 - 34,
  ]);
  await expect(title).toHaveCSS("font-family", /Mono/);
  await expect(title).toHaveCSS("font-weight", "500");
  await expect(title).toHaveCSS("border-top-color", ln2);
  const loader = insp.getByRole("button", { name: "Loader" });
  await expect(loader).toHaveCSS("background-color", s3);
  expect(Math.round((await loader.boundingBox())!.height)).toBe(22);
  // A colour the file does not name is the engine's own, a value like any, with a title that says so.
  const behind = insp.getByRole("textbox", { name: "Behind", exact: true });
  await expect(behind).toHaveValue(/^[0-9a-f]{6}$/);
  await expect(behind).toHaveCSS("color", ink);
  await expect(behind.locator("xpath=..")).toHaveAttribute(
    "title",
    "The engine's own colour; type to set it in game.toml",
  );
  await expect(behind.locator("xpath=..").getByText("#")).toHaveCSS("color", ink3);
  // What is said in words is quiet; what is counted is mono 11.
  await expect(insp.getByText("only what the game uses")).toHaveCSS("color", ink3);
  await expect(insp.getByText("from the folder's name")).toHaveCSS("color", await token(page, "--amb"));
  await expect(insp.getByText("898.4 KB with gzip")).toHaveCSS("font-size", "11px");
  const counted = insp.getByText("6.5 KB", { exact: true });
  await expect(counted).toHaveCSS("font-size", "11px");
  await expect(counted).toHaveCSS("color", ink2);
  // The largest file is a link: pressed, it opens where a file of its kind is read, a sound in
  // the viewer (never the system's program); shut, the export is there again.
  const largest = insp.getByRole("button", { name: "theme.wav" });
  await expect(largest).toHaveCSS("text-decoration-line", "underline");
  await largest.click();
  await expect(page.locator("[data-viewer]")).toHaveAttribute("data-viewer", "sounds/theme.wav");
  expect(await ipcCalls(page, "fs_open_with_system")).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-viewer]")).toHaveCount(0);
  await expect(largest).toBeVisible();
  // The folder's files, the largest first: the path, a bar of 64, the size in the first ink.
  await insp.getByRole("button", { name: /^The folder/ }).click();
  const cost = insp.getByRole("listitem").first();
  await expect(cost).toHaveCSS("grid-template-columns", /64px 58px$/);
  await expect(cost.locator("span").last()).toHaveCSS("color", ink);
  await shoot(page, "export-web-kit");

  // With the players built here, nothing says that nothing is built.
  await insp.getByRole("checkbox").first().check();
  await expect(web).not.toContainText("Nothing is built");
  await expect(web).toContainText("A page, your game's files and two players; a browser takes one.");
});

test("Export's menu shows its key on one row: where the game goes now", async ({ workbench: page }) => {
  await openGame(page);
  await page.getByTestId("studio-export").click();
  const rows = page.getByRole("menu").getByRole("menuitem");
  const keyed = async () =>
    (await rows.allInnerTexts())
      .filter((text) => /[⌘E]{2}|Ctrl\+E/.test(text.replace(/\s/g, "")))
      .map((text) => text.split("\n")[0]);
  // The game goes to this computer: the key exports for it, so its row alone shows the key.
  expect(await keyed()).toEqual(["This computer"]);
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    const ship = "/src/features/studio/ship.ts";
    (await import(/* @vite-ignore */ ship)).useShip.setState({ target: "web" });
  });
  await page.getByTestId("studio-export").click();
  expect(await keyed()).toEqual(["The web"]);
});

test("A game the browser's player cannot play is said calmly in the dock and the export, never as a balloon", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.evaluate(() => {
    // As r191 refuses a 3D game with physics: its gpu player was built without physics3d.
    const message =
      "The gpu player in /opt/coldwave/players cannot be used for this game: it was built without physics3d";
    window.__ipc.handlers.engine_dev = () => ({ code: 2, stopped: false, refusal: { code: "E0518", message } });
  });
  const target = page.getByTestId("studio-target");
  await target.click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Play in the browser" }).click();
  const words = "This engine's player for the browser has no 3D physics, so this game cannot play there yet.";
  await expect(page.getByText(`The game did not open in the browser: ${words}`)).toBeVisible();
  // No balloon at all, red or other, over the composer.
  await expect(page.locator('[role="alert"]').filter({ hasText: "did not open in the browser" })).toHaveCount(0);
  await expect(page.getByText(/E0518/)).toHaveCount(0);
});
