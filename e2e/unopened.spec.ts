/**
 * A game that does not open (home.html, frame w6): the window opens all the same, with the
 * problem where the timeline would be. HOME_SHOTS names a folder for the stills.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { theme } from "./homeFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.HOME_SHOTS;

/** The engine's own words for a part a scene names and nothing declares (`frost check`, `frost serve`). */
const E0103 =
  "demo.toml: E0103 line 6: entity `player` uses component `Playr`, which is not declared. Declared components: Player, Solid, Sprite.";

async function openBroken(page: Page) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((message) => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    for (const path of Object.keys(files))
      if (path.endsWith("/demo.toml")) files[path] = files[path]!.replace("Player = {", "Playr = {");
    // The folder's project files, as the engine door lists them: one game, of one scene.
    window.__ipc.handlers.engine_project_files = () => ({
      files: [{ file: "game.toml", space: "2d", scenes: 1 }],
      open: "game.toml",
    });
    window.__studio.startProblem = `frost serve: ${message}`;
    window.__studio.problems = [{ file: "demo.toml", line: 5, message, code: "E0103", error: true }];
  }, E0103);
  await detectStudioProject(page);
}

test("a game that does not open: the window opens on its text, with the problem where the timeline would be", async ({
  workbench: page,
}) => {
  await openBroken(page);
  const surface = page.getByTestId("studio-surface");

  // The transport says so; nothing of it can be stepped or played.
  const said = page.getByTestId("studio-did-not-open");
  await expect(said).toHaveText("acme-api did not open");
  const keys = page.getByRole("toolbar", { name: "Game" });
  for (const name of ["From the start", "Step back", "Play", "Step"])
    await expect(keys.getByRole("button", { name, exact: true })).toBeDisabled();

  // Under it, in the timeline's place: the sentence, the ways on, the line between its neighbours.
  const stop = surface.getByRole("alert");
  // The engine's first sentence is the headline, the rest of what it said the line under it.
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.toml, line 6: entity `player` uses component `Playr`, which is not declared.",
  );
  await expect(stop.locator("p")).toHaveText("Declared components: Player, Solid, Sprite.");
  await expect(stop).not.toContainText("frost serve");
  await expect(stop).not.toContainText("The game starts by itself");
  // Its fix, filled (home w6's "Write art/slime.png"): the part declared near the one named; and
  // the quiet way to the line itself (home.html, .vx-btn.q).
  await expect(stop.getByRole("button")).toHaveText(["Write Player", "Open demo.toml at line 6"]);
  const [ln, clear] = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = getComputedStyle(document.documentElement).getPropertyValue("--ln").trim();
    const colours = [getComputedStyle(probe).color, "rgba(0, 0, 0, 0)"];
    probe.remove();
    return colours;
  });
  expect(
    await stop.getByRole("button", { name: "Open demo.toml at line 6" }).evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.borderTopColor, style.height];
    }),
  ).toEqual([clear, ln, "24px"]);
  // The line stands third of four, and the name the engine quotes is underlined on it in red.
  const lines = stop.locator("pre > span");
  await expect(lines).toHaveText([/^4\s*$/, /^5\[player\]\s*$/, /^6Playr = \{ grounded = true \}\s*$/, /^7\s*$/]);
  await expect(lines.nth(2)).toHaveAttribute("data-at", "true");
  await expect(lines.nth(2).locator("u")).toHaveText("Playr");
  expect(
    await lines
      .nth(2)
      .locator("u")
      .evaluate((el) => getComputedStyle(el).textDecorationStyle),
  ).toBe("wavy");
  const well = (await stop.locator("pre").boundingBox())!;
  expect([well.x, well.width, well.height]).toEqual([749, 336, 80]);
  // What was read; the engine's code for the problem is that line's tip, not drawn.
  await expect(stop.getByTestId("studio-stop-read")).toHaveText("1 problem · game.toml, 1 scene, 1 script read");
  await expect(stop.getByTestId("studio-stop-read")).toHaveAttribute("title", "E0103");
  // It is under the transport, not over the stage.
  const transport = (await keys.boundingBox())!;
  expect((await stop.boundingBox())!.y).toBeGreaterThan(transport.y + transport.height);

  // Said once: the dock does not repeat it, and counts no things.
  await expect(page.getByText("Does not start")).toHaveCount(0);
  await expect(page.getByTestId("studio-stats")).toHaveCount(0);

  // Nothing covers the stage: the game's frame, empty, and why.
  await expect(page.getByTestId("studio-read-tag")).toHaveText("demono picture: it did not open");
  await expect(page.getByTestId("studio-read-frame")).toBeVisible();

  // The things are the scene's text, the one the problem is written in marked.
  const things = page.getByTestId("studio-read-things");
  await expect(things.locator("[data-thing]")).toHaveText([
    "ground",
    "player",
    "platform",
    "note_1",
    "note_2",
    "score",
    "walker",
  ]);
  await expect(things.locator('[data-thing="player"]')).toHaveAttribute("aria-selected", "true");
  await expect(things.locator('[data-thing="player"]').getByRole("img", { name: "The problem is here" })).toBeVisible();
  // The inspector is that thing's, as its table writes it: the part the engine refuses is open,
  // underlined in red, with the engine's words under it.
  const inspector = page.getByTestId("studio-read-inspector");
  await expect(inspector.getByTestId("studio-read-thing")).toHaveText("playerdemo.toml:5");
  const part = inspector.getByRole("region", { name: "Playr" });
  await expect(part.getByRole("button", { name: "Playr" })).toHaveAttribute("aria-expanded", "true");
  await expect(part.locator("[data-wrong]")).toHaveText("Playr");
  expect(await part.locator("[data-wrong]").evaluate((el) => getComputedStyle(el).textDecorationStyle)).toBe("wavy");
  await expect(part).toContainText("groundedtrue");
  await expect(part.getByRole("note")).toHaveText(
    "entity `player` uses component `Playr`, which is not declared. Declared components: Player, Solid, Sprite.",
  );
  await expect(inspector).not.toContainText("read as text");
  // Loop is on, as the frame draws it (home w6).
  await expect(page.getByTestId("studio-loop")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-loop")).toBeEnabled();

  if (SHOTS)
    for (const mode of ["dark", "light"] as const) {
      await theme(page, mode);
      await page.screenshot({ path: `${SHOTS}/home-w6-${mode}.png`, animations: "disabled" });
    }
});

test("a game that does not open starts by itself when a fix is saved, or when asked again", async ({
  workbench: page,
}) => {
  await openBroken(page);
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  const starts = (await ipcCalls(page, "engine_start")).length;
  // Asking again is an action of the editor's (Try the game again), with no button of its own here.
  const again = () =>
    page.evaluate(async () => {
      const actions = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ actions)).executeAction("studio.stop.retry");
    });
  await again();
  await expect.poll(async () => (await ipcCalls(page, "engine_start")).length).toBeGreaterThan(starts);
  await expect(stop).toBeVisible();
  // Fixed: it opens, and the window is the running game's.
  await page.evaluate(() => {
    window.__studio.startProblem = null;
    window.__studio.problems = [];
  });
  await again();
  await expect(stop).toHaveCount(0);
  await expect(page.getByTestId("studio-did-not-open")).toHaveCount(0);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
});

test("a game that does not open after another starts clean: no panel of the last one over its reason, and the transport leads to it", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  // The last game: its State panel open in the dock.
  await page.getByRole("button", { name: /^State/ }).click();
  await expect(page.getByRole("region", { name: "State" })).toBeVisible();
  // The next game does not open: the reason stands where the timeline would be, not the last game's state.
  await openBroken(page);
  await expect(page.getByRole("region", { name: "State" })).toHaveCount(0);
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  await expect(stop.getByRole("heading")).toHaveText(/^demo\.toml, line 6: entity `player`/);
  // The transport's words carry the reason, and lead to it when a panel lies over it.
  const said = page.getByTestId("studio-did-not-open").getByRole("button", { name: "acme-api did not open" });
  await expect(said).toHaveAttribute("title", /^demo\.toml, line 6: entity `player` uses component `Playr`/);
  await page.getByRole("button", { name: "Tests", exact: true }).click();
  await expect(stop).toHaveCount(0);
  await said.click();
  await expect(stop.getByRole("heading")).toBeVisible();
});

/** The host's fix of one line, as `engine_fix_line` writes it; the engine then opens the game. */
async function stubFix(page: Page) {
  await page.evaluate(() => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    window.__ipc.handlers.engine_fix_line = ({ file, line, from, to }) => {
      const path = Object.keys(files).find((p) => p.endsWith(`/${file as string}`))!;
      const lines = files[path]!.split("\n");
      lines[line as number] = lines[line as number]!.replace(from as string, to as string);
      files[path] = lines.join("\n");
      window.__studio.startProblem = null;
      window.__studio.problems = [];
      return 7;
    };
  });
}

test("a part that is not declared is written as the declared one by one press, and the game opens", async ({
  workbench: page,
}) => {
  await openBroken(page);
  await stubFix(page);
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  const fix = stop.getByRole("button", { name: "Write Player" });
  await expect(fix).toHaveAttribute("title", "demo.toml, line 6");
  // Filled, as the frame's: the first ink, the surface's ink on it.
  expect(await fix.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  await fix.click();
  await expect
    .poll(() => ipcCalls(page, "engine_fix_line"))
    .toEqual([{ file: "demo.toml", line: 5, from: "Playr", to: "Player" }]);
  await expect(stop).toHaveCount(0);
  await expect(page.getByTestId("studio-did-not-open")).toHaveCount(0);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
});

test("a picture the game names that is not in its folder is written as the one near it, found on its line", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  const message =
    "E0401: cannot read art/slime.pgn (No such file or directory (os error 2)). Check the path: on the command line it is relative to the current folder; inside a project file or a scene, to the project file's folder, or to the scene's own folder when the scene is run with no project.";
  await page.evaluate((message) => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    const root = Object.keys(files)[0]!.replace(/\/[^/]*$/, "");
    const demo = `${root}/demo.toml`;
    files[demo] = `${files[demo]}\n[slime]\nSprite = { image = "art/slime.pgn" }\n`;
    const entry = (name: string, kind: string) => ({
      name,
      path: name,
      kind,
      size: 1,
      mtimeMs: null,
      ignored: false,
      excluded: false,
      hidden: false,
    });
    window.__ipc.handlers.fs_read_dir = ({ path }) =>
      path === root
        ? [entry("game.toml", "file"), entry("demo.toml", "file"), entry("demo.luau", "file"), entry("art", "dir")]
        : path === `${root}/art`
          ? [entry("slime.png", "file"), entry("hero.png", "file")]
          : [];
    window.__studio.startProblem = `frost serve: ${message}`;
    window.__studio.problems = [{ file: "art/slime.pgn", line: null, message, code: "E0401", error: true }];
  }, message);
  await detectStudioProject(page);
  await stubFix(page);
  const stop = page.getByTestId("studio-surface").getByRole("alert");
  const fix = stop.getByRole("button", { name: "Write art/slime.png" });
  await expect(fix).toBeVisible();
  await fix.click();
  const lines = await page.evaluate(() => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    return Object.entries(files)
      .find(([p]) => p.endsWith("/demo.toml"))![1]
      .split("\n").length;
  });
  await expect
    .poll(() => ipcCalls(page, "engine_fix_line"))
    .toEqual([{ file: "demo.toml", line: lines - 2, from: "art/slime.pgn", to: "art/slime.png" }]);
  await expect(stop).toHaveCount(0);
});
