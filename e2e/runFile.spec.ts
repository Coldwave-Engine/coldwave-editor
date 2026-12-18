/**
 * A recorded run opened from Assets is shown as a run and plays on the stage, and a file in the
 * viewer always has a way back to the game in words. Stubbed IPC; RUN_SHOTS keeps each state in
 * both themes.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.RUN_SHOTS;
const PATH = "tests/speed_run1.run";
test.use({ viewport: { width: 1442, height: 862 } });

async function action(page: Page, id: string, arg?: unknown) {
  await page.evaluate(
    async ({ id, arg }) => {
      const { executeAction } = await import(/* @vite-ignore */ `${"/src/platform/actions.ts"}`);
      await executeAction(id, arg);
    },
    { id, arg },
  );
}

async function shots(page: Page, state: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      (await import(/* @vite-ignore */ `${"/src/workbench/theme.ts"}`)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/run-${state}-${theme}.png` });
  }
}

type State = "passed" | "failed" | "untested" | "orphan" | "refused";

/** The game up with its folder, a recorded run in tests and (but for an orphan) the test that plays it. */
async function game(page: Page, state: State) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await page.evaluate(async (state) => {
    const { useProject } = await import(/* @vite-ignore */ `${"/src/platform/project.ts"}`);
    const root: string = useProject.getState().project.root;
    const h = window.__ipc.handlers;
    const readDir = h.fs_read_dir!;
    const readText = h.fs_read_text!;
    const inputs = [
      { player: 0, action: "move_x", value: 1, from: 0, to: 60 },
      { player: 0, action: "jump", value: 1, from: 30, to: 33 },
    ];
    h.fs_read_dir = (args) => {
      const path = args.path as string;
      const add = (name: string, kind: "file" | "dir") => ({
        name,
        path: `${path}/${name}`,
        kind,
        size: 14000,
        mtimeMs: null,
        hidden: false,
        ignored: false,
        excluded: false,
      });
      if (path === `${root}/tests`) return [add("speed_run1.run", "file")];
      const files = readDir(args) as unknown[];
      if (path === root)
        return [
          ...files,
          add("tests", "dir"),
          add("notes.bin", "file"),
          ...(state === "orphan" ? [] : [add("speed_run1.toml", "file")]),
        ];
      return files;
    };
    h.fs_read_text = (args) =>
      (args.path as string).endsWith("/speed_run1.toml")
        ? 'scene = "demo.toml"\nreplay = { steps = 90 }\n[input]\nrecording = "tests/speed_run1.run"'
        : readText(args);
    h.fs_probe = () => ({ size: 14000, binary: true, tooLarge: false });
    h.engine_run_file = ({ mode }) => {
      if (state === "refused" && mode === "play")
        throw { kind: "invalidInput", message: "E0413: the game has no input action jump" };
      return JSON.stringify({
        steps: 90,
        rate: 60,
        inputs,
        projects: state === "orphan" ? [] : ["speed_run1.toml"],
        ...(mode === "play"
          ? { frame: { ...(h.engine_seek_recorded!({ step: 0 }) as object), keptTo: 90, keyframes: [] } }
          : {}),
      });
    };
    h.engine_input = () => inputs;
    const original = h.engine_test!;
    h.engine_test = (args) => ({
      ...(original(args) as object),
      each:
        state === "untested" || state === "orphan"
          ? []
          : [
              {
                run: "speed_run1.toml",
                passed: state !== "failed",
                noReplay: false,
                steps: 90,
                step: state === "failed" ? 30 : null,
                line: state === "failed" ? "at step 30: hero.Transform.x is 7 and was 6" : "90 steps, the same",
                problem: null,
                stretch: null,
              },
            ],
    });
  }, state);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
}

/** Opened from the Assets tab beside the game. */
async function open(page: Page, state: State = "passed") {
  await game(page, state);
  const left = page.getByRole("region", { name: "Things" });
  await left.getByRole("tab", { name: "Assets", exact: true }).click();
  const file = left.locator(`[data-asset='${PATH}']`);
  await expect(file).toHaveAttribute("data-kind", "run");
  await file.click();
  await expect(viewer(page)).toHaveAttribute("data-kind", "run");
}

/** As a person did it: in Code, Assets opened in the dock, the run opened from there. */
async function openFromCode(page: Page, state: State = "passed") {
  await game(page, state);
  await action(page, "studio.layout.code");
  await action(page, "studio.assets.show");
  const dock = page.getByTestId("studio-assets");
  await expect(dock).toBeVisible();
  const tile = dock.locator(`[data-asset='${PATH}']`);
  await tile.dblclick();
  await expect(viewer(page)).toHaveAttribute("data-kind", "run");
  // The file stands over the Game layout, with the Inspector beside it.
  await expect(card(page)).toBeVisible();
}

const viewer = (page: Page) => page.locator("[data-viewer]");
const card = (page: Page) => page.getByTestId("studio-asset-card");
const picture = (page: Page) => page.getByRole("img", { name: "The game", exact: true });
const layout = (page: Page) =>
  page.evaluate(
    async () =>
      (await import(/* @vite-ignore */ `${"/src/features/studio/layout.ts"}`)).useStudioLayout.getState().layout,
  );
const calls = (page: Page, mode: string) =>
  page.evaluate(
    (mode) => window.__ipc.calls.filter((call) => call.cmd === "engine_run_file" && call.args?.mode === mode).length,
    mode,
  );
const played = (page: Page) => page.evaluate(() => window.__ipc.calls.filter((c) => c.cmd === "engine_play").length);

test("from Code's Assets a recorded run is a run with its test and why it never ships, and the way back to the game is said in words", async ({
  workbench: page,
}) => {
  await openFromCode(page);
  await expect(viewer(page)).not.toContainText("This is a file the editor does not show.");
  await expect(viewer(page).locator("[data-facts]")).toHaveText("90 steps · 0:01.5");
  await expect(viewer(page)).toContainText("move_x · held once · 60 steps");
  await expect(viewer(page)).toContainText("jump · held once · 3 steps");
  await expect(viewer(page)).toContainText("The test passes");
  // The Inspector: the test that plays it, never "nothing yet", and why it is not in the export.
  await expect(card(page)).toContainText("speed_run1.toml");
  await expect(card(page)).not.toContainText("nothing yet");
  await expect(card(page)).not.toContainText("Nothing in the scenes, the scripts or the project names it.");
  await expect(card(page)).toContainText("not in the export · tests never ship");
  expect(await calls(page, "read")).toBeGreaterThanOrEqual(1);
  expect(await calls(page, "play")).toBe(0);
  await shots(page, "code-ready");
  // The file stands where the game is; the way back is one button that says so.
  const back = viewer(page).getByRole("button", { name: "Back to the game", exact: true });
  await expect(back).toBeVisible();
  await back.click();
  await expect(viewer(page)).toHaveCount(0);
  await expect(picture(page)).toBeVisible();
  expect(await layout(page)).toBe("code");
  expect(await calls(page, "play")).toBe(0);
  await shots(page, "code-back");
});

test("Play this run leaves the person at the game playing from step 0 with Input filled, and says when it finished", async ({
  workbench: page,
}) => {
  await openFromCode(page);
  await viewer(page).getByRole("button", { name: "Play this run", exact: true }).click();
  // Looking at the game, not at the file.
  await expect(viewer(page)).toHaveCount(0);
  await expect(picture(page)).toBeVisible();
  await expect(picture(page)).toHaveAttribute("data-step", "0");
  expect(await layout(page)).toBe("studio");
  await expect.poll(() => calls(page, "play")).toBeGreaterThanOrEqual(1);
  await expect.poll(() => played(page)).toBeGreaterThanOrEqual(1);
  await expect(page.locator("[data-row='input'] [data-action='move_x']")).toBeVisible();
  await expect(page.locator("[data-row='input'] [data-action='jump']")).toBeVisible();
  const foot = page.locator("footer").filter({ has: page.getByRole("toolbar", { name: "Game" }) });
  await expect(foot).toContainText("tests/speed_run1.run · Playing this run");
  await shots(page, "playing");
  await page.evaluate(() => {
    window.__studio.frame(90);
    window.__studio.playing = false;
    window.__ipc.send(window.__studio.channel, { kind: "paused" });
  });
  await expect(foot).toContainText("tests/speed_run1.run · Finished at step 90");
  await shots(page, "finished");
  // Opened again, the file says the same.
  await action(page, "studio.viewer.open", { path: PATH });
  await expect(viewer(page)).toContainText("Finished at step 90");
});

test("beside the game the run opens the same, and Show in Tests picks the test that plays it", async ({
  workbench: page,
}) => {
  await open(page);
  await expect(viewer(page)).toContainText("The test passes");
  await expect(viewer(page).getByRole("button", { name: "Back to the game", exact: true })).toBeVisible();
  await shots(page, "ready");
  await viewer(page).getByRole("button", { name: "Show in Tests", exact: true }).click();
  // The Tests panel is under the game: the file gives way to it.
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.getByTestId("studio-tests")).toBeVisible();
  await expect(page.getByTestId("studio-tests")).toContainText("speed_run1.toml");
  await shots(page, "tests");
});

for (const state of ["failed", "untested", "orphan", "refused"] as const) {
  test(`the run says ${state} without inventing a result`, async ({ workbench: page }) => {
    await openFromCode(page, state);
    if (state === "failed") await expect(viewer(page)).toContainText("at step 30: hero.Transform.x is 7 and was 6");
    if (state === "untested") await expect(viewer(page)).toContainText("Not run yet");
    if (state === "orphan") {
      await expect(viewer(page)).toContainText("Recorded, but not kept as a test.");
      await expect(card(page)).toContainText("Recorded, but not kept as a test.");
      await expect(viewer(page).getByRole("button", { name: "Show in Tests", exact: true })).toHaveCount(0);
    }
    if (state === "refused") {
      await viewer(page).getByRole("button", { name: "Play this run", exact: true }).click();
      // The engine's own refusal, and the file stays: nothing played.
      await expect(viewer(page).getByRole("alert")).toHaveText("E0413: the game has no input action jump");
      expect(await played(page)).toBe(0);
    }
    await shots(page, state);
    if (state === "orphan") {
      await viewer(page).getByRole("button", { name: "Save the recorded run as a test", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "A test from this run", exact: true })).toBeVisible();
      expect(await calls(page, "keep")).toBeGreaterThanOrEqual(1);
      await shots(page, "keep");
    }
  });
}

for (const phase of ["recording", "naming"] as const) {
  test(`there is no Play while ${phase}, and unknown files still have the fallback`, async ({ workbench: page }) => {
    await open(page);
    await page.evaluate(async (phase) => {
      (await import(/* @vite-ignore */ `${"/src/features/studio/record.ts"}`)).useRecord.setState({
        phase,
        steps: 90,
        name: "speed_run1",
      });
    }, phase);
    await expect(viewer(page).getByRole("button", { name: "Play this run", exact: true })).toHaveCount(0);
    await expect(viewer(page)).toContainText(
      phase === "recording" ? "A run is being recorded." : "A recorded run is being named.",
    );
    await action(page, "studio.run.playFile", { path: PATH });
    expect(await calls(page, "play")).toBe(0);
    await shots(page, phase);
    await page.evaluate(async () => {
      (await import(/* @vite-ignore */ `${"/src/features/studio/record.ts"}`)).resetRecord();
    });
    await action(page, "studio.viewer.open", { path: "notes.bin" });
    await expect(viewer(page)).toContainText("This is a file the editor does not show.");
    await expect(viewer(page).getByRole("button", { name: "Back to the game", exact: true })).toBeVisible();
    await shots(page, `unknown-${phase}`);
  });
}
