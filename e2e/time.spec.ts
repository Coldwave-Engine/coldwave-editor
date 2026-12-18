import { nextTrialRefresh, trialRefreshed, studioPicturesReady } from "./steadyFixture";
/** Time: going anywhere in a run, and what it cost, as the Editor tab's Time frames draw it. */
import { mkdirSync, readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import {
  changeOnTrial,
  detectStudioProject,
  PINNED_RELEASE,
  saveStudioFile,
  stubStudioEngine,
  testLineSettled,
} from "./studioFixture";
import { stubLoop } from "./loopStub";

/** Set to a folder to save the screenshots of both themes there. */
const SHOTS = process.env.STUDIO_SHOTS;

async function openGame(page: Page, costs?: Record<number, number>) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  if (costs) await page.evaluate((costs) => (window.__studio.costs = costs), costs);
  await detectStudioProject(page);
}

/** `testHeld`: the spec holds the game's test answer on purpose, to picture the moment before it. */
async function shots(page: Page, name: string, { testHeld = false } = {}) {
  if (!SHOTS) return;
  if (!testHeld) await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const [mode, label] of [
    ["dark", "dusk"],
    ["light", "dawn"],
  ] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, mode);
    await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${label}.png`, animations: "disabled" });
  }
}

const seek = (page: Page, step: number) =>
  page.evaluate(async (step) => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.seek", step);
  }, step);

test("going back to a moment says where the game was played on from, how many steps, and what it took", async ({
  workbench: page,
}) => {
  await openGame(page, { 1250: 0.38 });
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(1300));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  const line = page.getByTestId("studio-seek-line");
  await expect(line).toHaveCount(0);

  // From the moment kept at 1,200: fifty steps, and the time it took.
  await seek(page, 1250);
  await expect(line).toHaveText("Step 1,250 from the keyframe at 1,200: 50 steps, 3 ms");
  // Time frame 1 draws what the step took under Step cost, when the engine says.
  await expect(page.getByRole("group", { name: "Step cost" }).getByText("0.38 ms", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Step counter")).toContainText("step 1,250");
  await expect(line).toHaveAttribute("title", /the editor's/);
  await shots(page, "seek-line");
  // Before the first kept moment there is only the start.
  await seek(page, 80);
  await expect(line).toHaveText("Step 80 from the start: 80 steps, 3 ms");
  // The game moving on leaves it behind: the engine's own line again.
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect(line).toHaveCount(0);
  await expect(page.getByTestId("studio-engine-line")).toContainText("same on every machine");
});

test("a run is recorded from step 0 with the person's keys, named, and kept as a test with the shots picked", async ({
  workbench: page,
}) => {
  await openGame(page);
  const transport = page.getByRole("toolbar", { name: "Game" }).locator("..");
  await transport.getByRole("button", { name: "Record this run" }).click();
  // The game starts again from its start and plays; the picture and the clock say it records.
  await expect.poll(() => ipcCalls(page, "engine_reset")).toHaveLength(1);
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await expect(page.getByTestId("studio-recording")).toHaveText("Recordingfrom step 0 · your keys are kept");
  await expect(page.getByLabel("Step counter")).toContainText("recording · step");
  const stop = transport.getByRole("button", { name: "Stop recording" });
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  await expect(transport.getByRole("group", { name: "The game's test" })).toHaveCount(0);
  await page.evaluate(() => window.__studio.frame(540));
  await expect(page.getByTestId("studio-engine-line")).toHaveCount(0);
  await shots(page, "record-on");

  // Stopped, the run is kept and asks for its name.
  await stop.click();
  await expect.poll(() => ipcCalls(page, "engine_keep_run")).toHaveLength(1);
  const dialog = page.getByRole("dialog", { name: "A test from this run" });
  await expect(dialog).toContainText("0:00.0 – 0:09.0 · 540 steps");
  await expect(dialog.getByRole("textbox", { name: "The test's name" })).toHaveValue("run_1");
  await expect(page.getByTestId("studio-test-files")).toHaveText("run_1.toml · tests/run_1.run");
  await expect(dialog).toContainText("the end");
  await expect(transport.getByRole("button", { name: "Record again" })).toBeVisible();
  await expect(page.locator("footer")).toContainText("Recorded 540 steps · name it to keep it as a test");
  // Time frame 7 draws Step cost by its name alone while the run is named.
  await expect(page.getByRole("group", { name: "Step cost" }).getByText(/^\d+\.\d+ ms$/)).toHaveCount(0);

  // A picture of a moment on the rail, besides the end.
  await seek(page, 330);
  await dialog.getByRole("button", { name: "A shot at the moment on the rail" }).click();
  await expect(dialog.locator("figcaption")).toHaveText(["0:05.5", "the end"]);
  await dialog.getByRole("textbox", { name: "The test's name" }).fill("Bridge coins");
  await expect(page.getByTestId("studio-test-files")).toHaveText("bridge_coins.toml · tests/bridge_coins.run");
  await shots(page, "record-name");
  await dialog.getByRole("button", { name: "Save the test" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __savedTest: unknown }).__savedTest))
    .toEqual({ name: "bridge_coins", shots: [330] });
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("footer")).toContainText("Saved tests/bridge_coins.run · 540 steps · 2 shots · it passes");
  // The tests were run again: the new one is among them.
  await expect(transport.getByRole("group", { name: "The game's test" })).toContainText(
    "The run is the test, and it passes",
  );
  await expect(transport.getByRole("button", { name: "Record this run" })).toBeVisible();
  await shots(page, "record-saved");
});

for (const waiting of [false, true]) {
  test(`a test saved from a recorded run is the person's, never a change on trial (${waiting ? "with" : "without"} one waiting)`, async ({
    workbench: page,
  }) => {
    await openGame(page);
    const trial = page.locator('[data-toolwindow="agents"]').getByRole("group", { name: "A change on trial" });
    if (waiting) {
      // An agent's change waits on trial before the person records.
      await changeOnTrial(page, ["demo.luau"]);
      await expect(trial).toContainText("1 change on trial");
    }
    // Everything the trial's bar says from here on.
    await page.evaluate(() => {
      const w = window as unknown as { __trialSaid: string[] };
      w.__trialSaid = [];
      new MutationObserver(() => {
        for (const bar of document.querySelectorAll('[role="group"][aria-label="A change on trial"]'))
          w.__trialSaid.push(bar.textContent ?? "");
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    // As the door saves a test: its files land on disk while the engine holds it to the run,
    // and are kept as written before the door answers.
    await page.evaluate(() => {
      const h = window.__ipc.handlers;
      const save = h.engine_save_test!;
      const files = ["bridge.toml", "tests/bridge.run", "shots/bridge-end.png"];
      h.engine_save_test = async (args) => {
        window.__studio.trial = [...window.__studio.trial, ...files];
        window.__ipc.emit({ type: "fsChanged", created: [], modified: [], removed: [] });
        await new Promise<void>((done) => {
          (window as unknown as { __finishTestSave: () => void }).__finishTestSave = done;
        });
        window.__studio.trial = window.__studio.trial.filter((path) => !files.includes(path));
        return save(args);
      };
    });
    const transport = page.getByRole("toolbar", { name: "Game" }).locator("..");
    await transport.getByRole("button", { name: "Record this run" }).click();
    await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
    await page.evaluate(() => window.__studio.frame(540));
    await transport.getByRole("button", { name: "Stop recording" }).click();
    const dialog = page.getByRole("dialog", { name: "A test from this run" });
    await dialog.getByRole("textbox", { name: "The test's name" }).fill("bridge");
    await nextTrialRefresh(page, "test");
    await dialog.getByRole("button", { name: "Save the test" }).click();
    await expect
      .poll(() => page.evaluate(() => typeof (window as unknown as { __finishTestSave?: () => void }).__finishTestSave))
      .toBe("function");
    // Drive the file-change refresh into the real writing barrier, then let the save finish.
    await page.evaluate(async () => {
      const path = "/src/features/studio/trial.ts";
      const refreshed = (await import(/* @vite-ignore */ path)).refreshTrial();
      (window as unknown as { __finishTestSave: () => void }).__finishTestSave();
      await refreshed;
    });
    await expect(page.locator("footer")).toContainText("Saved tests/bridge.run");
    // The trial is asked again once the test is written, and has none of its files.
    await trialRefreshed(page);
    if (waiting) await expect(trial).toHaveText(/^1 change on trial/);
    else await expect(trial).toHaveCount(0);
    const said = await page.evaluate(() => (window as unknown as { __trialSaid: string[] }).__trialSaid);
    expect(said.filter((text) => !text.startsWith("1 change on trial"))).toEqual([]);
    if (!waiting) expect(said).toEqual([]);
  });
}

test("letting go of the rail back in the run keeps the rest of it, until the game plays on from there", async ({
  workbench: page,
}) => {
  await openGame(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(2200));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  const counter = page.getByLabel("Step counter");
  await expect(counter).toContainText("0:36.6 of 0:40.0 · step 2,200");

  // Back to 0:10: the rail still runs to the end of what was played, and the rest is still there.
  const rail = page.getByRole("slider", { name: "Moment of the game" });
  const box = (await rail.boundingBox())!;
  const x = (step: number) => box.x + (box.width * step) / 2400;
  await page.mouse.move(x(2200), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x(600), box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(counter).toContainText("0:10.0 of 0:40.0 · step 600");
  await expect(rail).toHaveAttribute("aria-valuemax", "2200");
  await shots(page, "kept-run");
  // Forward again along it, by a press on the rail.
  await page.mouse.click(x(1800), box.y + box.height / 2);
  await expect(counter).toContainText("step 1,800");

  // A script saved while back in the run: the same keys are played again, with the change.
  await seek(page, 600);
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 260\n");
  await expect.poll(() => ipcCalls(page, "engine_reload")).toHaveLength(1);
  await seek(page, 1800);
  await expect(page.getByLabel("Step counter")).toContainText("step 1,800");

  // Played on from a moment, the game goes along the kept run: its end is still there.
  await seek(page, 600);
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(660));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(rail).toHaveAttribute("aria-valuemax", "2200");
});

test("a long run shows a window of itself under a strip of the whole, which moves with a press, a drag and the wheel", async ({
  workbench: page,
}) => {
  // A spike of step cost in the middle of the run, quiet steps around it.
  const costs: Record<number, number> = {};
  for (let step = 1; step <= 23872; step += 7) costs[step] = 0.3 + (step % 5) * 0.03;
  costs[14184] = 4.8;
  await openGame(page, costs);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(23872));
  await game.getByRole("button", { name: "Pause", exact: true }).click();

  // The whole run in the strip over the ruler; the lanes show thirty seconds around the moment.
  const act = page.getByRole("group", { name: "The whole run" });
  await expect(act).toContainText("This run23,872 steps");
  // Its name as the frame's two-line row heads: 12/16 in --ink2, the steps 10.5/14 mono in --ink3, 2 apart.
  const said = await act
    .locator("span")
    .first()
    .evaluate((el) => {
      const [b, small] = [el.children[0]!, el.children[1]!].map(
        (c) => [getComputedStyle(c), c.getBoundingClientRect()] as const,
      );
      const probe = (name: string) => {
        const i = document.createElement("i");
        i.style.color = `var(${name})`;
        el.append(i);
        const is = getComputedStyle(i).color;
        i.remove();
        return is;
      };
      return {
        name: [b![0].fontSize, b![0].lineHeight, b![0].color === probe("--ink2")],
        steps: [small![0].fontSize, small![0].lineHeight, small![0].color === probe("--ink3")],
        gap: small![1].top - b![1].bottom,
      };
    });
  expect(said).toEqual({ name: ["12px", "16px", true], steps: ["10.5px", "14px", true], gap: 2 });
  const strip = act.getByRole("slider");
  await expect(strip).toHaveAttribute("data-to", "23872");
  await expect(strip).toHaveAttribute("data-from", String(23872 - 1800));

  // Gone back to 14,212: the window goes with it; the dock says what it cost.
  await seek(page, 14212);
  await expect(strip).toHaveAttribute("data-from", String(14212 - 900));
  await expect(page.getByTestId("studio-seek-line")).toContainText("Step 14,212 from the keyframe at 13,800");
  await shots(page, "act");

  // The wheel with ⌘ zooms the window about the pointer.
  const ruler = page.locator('[data-row="time"]');
  const rbox = (await ruler.boundingBox())!;
  await page.mouse.move(rbox.x + rbox.width * 0.6, rbox.y + rbox.height / 2);
  await page.keyboard.down("Meta");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Meta");
  await expect
    .poll(async () => Number(await strip.getAttribute("data-to")) - Number(await strip.getAttribute("data-from")))
    .toBe(1440);

  // A press on the strip moves the window and the game there.
  const sbox = (await strip.boundingBox())!;
  await page.mouse.click(sbox.x + sbox.width * 0.25, sbox.y + sbox.height / 2);
  await expect.poll(() => ipcCalls(page, "engine_seek").then((c) => c.at(-1)?.step as number)).toBeGreaterThan(5900);
  const went = (await ipcCalls(page, "engine_seek")).at(-1)!.step as number;
  expect(went).toBeLessThan(6100);
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", String(went));
  const from = Number(await strip.getAttribute("data-from"));
  expect(went - from).toBe(720);
});

test("a held script's stop is shown in one place, and the card beside the files keeps its values above the watches", async ({
  workbench: page,
}) => {
  await openGame(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => {
    window.__ipc.handlers.engine_debug_evaluate = (args) => ({
      value: { name: args.text as string, kind: "number", value: "1", reference: null, entity: null, entityName: null },
      thing: null,
      entity: null,
      note: null,
    });
    window.__studio.holdAt(18, 257, "player");
  });
  // Watches kept in the panel, then the files beside the game: the card shows the stop there.
  const field = page
    .getByRole("region", { name: "Stopped" })
    .getByRole("textbox", { name: "Watch a value: Luau where the script stands" });
  for (const text of ["dt * 60", "x + 1", "home - x", "dir"]) {
    await field.fill(text);
    await field.press("Enter");
  }
  // In the Game layout the stop is the dock's panel, and no card covers the picture.
  const panel = page.getByRole("region", { name: "Stopped" });
  await expect(panel.getByRole("group", { name: "Watches" }).locator("[data-watch]")).toHaveCount(4);
  const card = page.getByTestId("studio-pause");
  await expect(card).toHaveCount(0);
  // Beside the files the stop is the same panel in the dock under the code, with the same
  // watches, and still no card.
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  const dock = page.getByTestId("studio-code-dock");
  const under = dock.getByRole("region", { name: "Stopped" });
  await expect(under.getByRole("group", { name: "Watches" }).locator("[data-watch]")).toHaveCount(4);
  await expect(card).toHaveCount(0);
  // That panel shut, the stop is the card over the game's picture, with the same watches.
  const tab = dock.getByRole("button", { name: "Stopped", exact: true });
  await tab.click();
  await expect(card.getByRole("group", { name: "Watches" }).locator("[data-watch]")).toHaveCount(4);
  await expect(panel).toHaveCount(0);
  // The call path and the values keep three rows at least: the watches give way first.
  const lists = card.locator('[class*="lists"]');
  expect((await lists.boundingBox())!.height).toBeGreaterThanOrEqual(3 * 22);
  await shots(page, "stop-card-code");
  // The panel opened again, the card gives way; back in the Game layout, the panel over the lanes.
  await tab.click();
  await expect(under).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  await expect(panel).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("a held script's stop shut in one layout is shown again in the layout arrived at", async ({ workbench: page }) => {
  await openGame(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.holdAt(18, 257, "player"));
  const panel = page.getByRole("region", { name: "Stopped" });
  const card = page.getByTestId("studio-pause");
  await expect(panel).toBeVisible();
  // In Code the Stopped tab is shut: the card beside the files is the stop's one place.
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  const dock = page.getByTestId("studio-code-dock");
  await expect(dock.getByRole("region", { name: "Stopped" })).toBeVisible();
  await dock.getByRole("button", { name: "Stopped", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(card).toBeVisible();
  // Back in Game, where no card stands, the script is still held: its panel is over the lanes again.
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  await expect(panel).toBeVisible();
  await expect(card).toHaveCount(0);
  // Shut there too, and Code arrived at: the panel under the code, and no card beside it.
  await page.locator("footer").getByRole("button", { name: "Stopped", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await expect(dock.getByRole("region", { name: "Stopped" })).toBeVisible();
  await expect(card).toHaveCount(0);
  // Game again and the tab shut, where nothing else shows the stop; the conversation takes the
  // window and gives it back: the script is still held, and its panel is over the lanes again.
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  await expect(panel).toBeVisible();
  await page.locator("footer").getByRole("button", { name: "Stopped", exact: true }).click();
  await expect(panel).toHaveCount(0);
  const alone = page.getByRole("button", { name: "Only the conversation" }).first();
  await alone.click();
  await expect(page.getByRole("tab", { name: "Game", exact: true })).toHaveAttribute("aria-selected", "false");
  await alone.click();
  await expect(page.getByRole("tab", { name: "Game", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(panel).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("Loop plays the run kept again from its start, and a key in a lap ends it with a new run from there", async ({
  workbench: page,
}) => {
  await openGame(page);
  await stubLoop(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(540));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  // Loop is on as the game opens; gone back, a run is kept past the moment, and the engine is told.
  await seek(page, 0);
  await expect.poll(() => ipcCalls(page, "engine_set_loop")).toEqual([{ on: true }]);
  await game.getByRole("button", { name: "Play", exact: true }).click();
  // A lap: along the run kept to its end, then the door starts it again (the playhead goes back).
  await page.evaluate(() => window.__studio.frame(480));
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "480");
  await page.evaluate(() => window.__studio.frame(0));
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "0");
  await page.evaluate(() => window.__studio.frame(120));
  await expect(page.getByLabel("Step counter")).toHaveAttribute("data-step", "120");
  const looping = () =>
    page.evaluate(async () => {
      const path = "/src/features/studio/loop.ts";
      return (await import(/* @vite-ignore */ path)).useLoop.getState().engaged as boolean;
    });
  expect(await looping()).toBe(true);
  // A key in the lap: a new run from step 120, said in the dock; the engine's loop is over, the
  // setting stays on (its button pressed).
  await page.getByLabel("The game: focus it to play with the keyboard").focus();
  await page.keyboard.down("Space");
  await expect.poll(() => ipcCalls(page, "engine_set_input")).not.toHaveLength(0);
  await page.keyboard.up("Space");
  await expect.poll(looping).toBe(false);
  await page.keyboard.press("Escape");
  // A step on, so that the key's mark on the Input lane stands clear of the playhead.
  await page.evaluate(() => window.__studio.frame(150));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByTestId("studio-new-run")).toHaveText("From step 120: a new run, with your keys");
  // The test plays the recorded run, which no key changes: it said it passes, before step 120.
  const test = game.locator("..").getByRole("group", { name: "The game's test" });
  await expect(test).toHaveText("Passed before step 120");
  await shots(page, "loop-keys");
  // Gone back before the key, the run on screen is the run kept again: the test's own line.
  await seek(page, 60);
  await expect(test).toHaveText("The run is the test, and it passes");
  await expect(page.getByTestId("studio-new-run")).toHaveCount(0);
  // A run is kept past the moment again: Loop, still on, is told again.
  await expect(game.getByRole("button", { name: "Loop", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => ipcCalls(page, "engine_set_loop")).toEqual([{ on: true }, { on: true }]);
});

test("a lap of Loop's jump back to the start is not counted as the game falling behind", async ({
  workbench: page,
}) => {
  await openGame(page);
  // The window asks thirty pictures a second and is sent forty-one. A busy machine shows fewer, and
  // the dock may say so: that note is the pictures', and true. The game's own note, that it makes
  // fewer than sixty steps a second, is what a lap's jump must not make.
  await page.evaluate(async () => {
    const path = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ path);
    const settings = useProject.getState().settings ?? {};
    const plugins = settings.plugins ?? {};
    const engine = { ...(plugins["coldwave-engine"] ?? {}), frameRate: 30 };
    useProject.setState({ settings: { ...settings, plugins: { ...plugins, "coldwave-engine": engine } } });
  });
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  // Every line the dock says, from here on; then sixty steps a second for three seconds, and
  // the run from step 0 again (a lap's jump), sixty steps a second on.
  await page.evaluate(() => {
    const w = window as unknown as { __said: string[]; __t0: number; __pace: number };
    const foot = document.querySelector("footer")!;
    w.__said = [];
    new MutationObserver(() => w.__said.push(foot.textContent ?? "")).observe(foot, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    w.__t0 = performance.now();
    w.__pace = window.setInterval(() => {
      const s = (performance.now() - w.__t0) / 1000;
      window.__studio.frame(Math.floor((s < 3 ? s : s - 3) * 60));
    }, 1000 / 41);
  });
  const since = () => page.evaluate(() => (performance.now() - (window as unknown as { __t0: number }).__t0) / 1000);
  const behind = page.getByTestId("studio-pace").filter({ hasText: "steps a second, counted here" });
  // From the jump (3 s) until 1.9 s after it: the game is not behind, as design2 ruled (a quiet dock).
  while ((await since()) < 3.2) await page.waitForTimeout(100);
  while ((await since()) < 4.9) {
    await expect(behind).toHaveCount(0);
    await page.waitForTimeout(200);
  }
  // Past two seconds after the jump the game keeps up: still no note of it, to 3.5 s after it.
  while ((await since()) < 6.5) {
    await expect(behind).toHaveCount(0);
    await page.waitForTimeout(200);
  }
  await shots(page, "loop-lap");
  await page.evaluate(() => clearInterval((window as unknown as { __pace: number }).__pace));
  // Across the whole run the dock never said a negative count or "behind" (before: "-12 of 60 … behind").
  const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said);
  expect(said.length).toBeGreaterThan(0);
  expect(said.filter((text) => /-\d+ of \d+ steps a second|behind/.test(text))).toEqual([]);
});

test("a script held at a line opens the dock's Stopped panel, with the step keys in the transport", async ({
  workbench: page,
}) => {
  await openGame(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.holdAt(18, 257, "player"));

  // The panel over the lanes: the call path, the values of the function picked there.
  const panel = page.getByRole("region", { name: "Stopped" });
  await expect(panel).toBeVisible();
  const rows = panel.locator("button, div").filter({ hasText: /^(patrol|called by)/ });
  await expect(rows).toHaveText(["patroldemo.luau:18", "called by stepdemo.luau:27", "called by the enginestep 257"]);
  await expect(panel).toContainText("Values in patrol");
  await expect(panel).toContainText("x29.8");
  // The three column heads on one line: the watches' + does not set its row's height.
  const tops = await Promise.all(
    ["Call path", "Values in patrol", "Watches"].map(async (head) =>
      Math.round((await panel.getByText(head, { exact: true }).boundingBox())!.y),
    ),
  );
  expect(new Set(tops).size, `${tops}`).toBe(1);
  await panel.getByRole("button", { name: /^s/ }).click();
  await expect(panel).toContainText("home45");
  // The transport: Go on, and the step keys in the frame's words; the clock says which step.
  await expect(game.getByRole("button", { name: "Go on" })).toBeVisible();
  await expect(page.getByLabel("Step counter")).toContainText("inside step 257");
  await expect(game.locator("..").getByRole("status")).toHaveText("Stopped at demo.luau:18");
  await expect(game.getByRole("button")).toHaveText(["", "", "", ""]);
  // The dock: the Stopped tab, the line, the step that waits, and Ask about this stop.
  await expect(page.getByTestId("studio-stop-line")).toHaveText(
    // The engine says no column: the file and line (with one it would be "demo.luau:18:9", pause.test.ts).
    `Stopped at demo.luau:18 · engine ${PINNED_RELEASE} · the rest of step 257 waits`,
  );
  await expect(page.locator("footer").getByRole("button", { name: "Ask about this stop" })).toBeVisible();
  // Over the picture: the thing the script ran for, and no card covering the game.
  await expect(page.getByTestId("studio-held-for")).toHaveText("The script was running for player");
  await shots(page, "stopped");

  // The caller: its line opens beside the game, where the dock's panel under the code shows the
  // stop with the caller picked and no card covers the game; back in the Game layout the panel
  // has the caller's values. Then the next line, and on.
  await panel.getByRole("button", { name: /^called by step/ }).click();
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("studio-code-dock").getByRole("button", { name: /^called by step/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByTestId("studio-pause")).toHaveCount(0);
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  await expect(panel).toContainText("Values in step");
  await game.getByRole("button", { name: "Next line" }).click();
  await expect.poll(() => ipcCalls(page, "engine_debug_step")).toEqual([{ kind: "over" }]);
  await expect(page.getByTestId("studio-stop-line")).toContainText("at demo.luau:19 · ");
  await game.getByRole("button", { name: "Go on" }).click();
  await expect(panel).toHaveCount(0);
});

test("the Debug layout puts the stop under the game: where, the moves, the script's lines and the call path", async ({
  workbench: page,
}) => {
  await openGame(page);
  // The script as the game has it: the first 2D game's rules.
  const source = readFileSync(
    new URL("../crates/ide-engine/tests/fixtures/first-2d/demo.luau", import.meta.url),
    "utf8",
  );
  const lines = source.split("\n");
  const at = 1 + lines.findIndex((l) => l.includes("vy -= TUNING.gravity"));
  const caller = 1 + lines.findIndex((l) => l.trim() === "move(player, dt)");
  await page.evaluate((text) => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    for (const path of Object.keys(files)) if (path.endsWith("/demo.luau")) files[path] = text;
  }, source);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(({ at, caller }) => window.__studio.holdAt(at, 257, "player", "move", caller), { at, caller });
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.layout.debug");
  });

  // The bar says the layout in use; the stop is under the ruler, not over the lanes.
  await expect(page.getByTestId("studio-arrangement")).toHaveText("Debug");
  const stop = page.getByRole("region", { name: "Stopped" });
  await expect(stop).toContainText(`Stopped at demo.luau:${at}`);
  await expect(stop).toContainText("in move, for player, inside step 257");
  await expect(stop.locator("[data-at]")).toContainText("vy -= TUNING.gravity * dt");
  await expect(stop.getByRole("button", { name: /^move, for player/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-row="input"]')).toBeHidden();
  // The thing it ran for is picked, outlined and named, with no tag over the picture.
  await expect(page.locator("[data-entity]")).toHaveAttribute("data-entity", "e3.0");
  await expect(page.getByTestId("studio-held-for")).toHaveCount(0);
  // Its outline is the stop's red, as its name is, never the picked thing's ink (time frame 6).
  const ink = (query: string, name?: string) =>
    page.locator(query).evaluate((el, name) => {
      if (!name) return getComputedStyle(el).borderTopColor;
      const i = document.createElement("i");
      i.style.color = `var(${name})`;
      el.append(i);
      const is = getComputedStyle(i).color;
      i.remove();
      return is;
    }, name);
  expect(await ink("[data-entity]")).toBe(await ink("[data-entity]", "--red"));
  // The call path at rest draws no row as picked: the stop's own function is where it starts.
  const first = stop.getByRole("button", { name: /^move, for player/ });
  expect(await first.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  // The whole transport stays: From the start ends the stop; a step back or on waits for the script.
  await expect(game.getByRole("button", { name: "Go on" })).toBeEnabled();
  await expect(game.getByRole("button", { name: "From the start" })).toBeEnabled();
  await expect(game.getByRole("button", { name: "Step back" })).toBeDisabled();
  await expect(game.getByRole("button", { name: "Step", exact: true })).toBeDisabled();
  await expect(page.locator("footer").getByRole("button", { name: "No problems" })).toBeVisible();
  await shots(page, "debug");
  await stop.getByRole("button", { name: "Next line" }).click();
  await expect.poll(() => ipcCalls(page, "engine_debug_step")).toEqual([{ kind: "over" }]);
  await expect(stop).toContainText(`Stopped at demo.luau:${at + 1}`);

  // Back to the window at rest from the bar's menu: the stop goes over the lanes again.
  await page.getByTestId("studio-arrangement").click();
  await page.getByRole("menuitemcheckbox", { name: "Game" }).click();
  await expect(page.getByTestId("studio-arrangement")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Stopped" }).getByText("Call path")).toBeVisible();
  await expect(page.getByRole("region", { name: "Stopped" }).getByText("Values in move")).toBeVisible();
});

test("a script saved while dragged back makes a new run from there, said in the dock, the transport and on the ruler", async ({
  workbench: page,
}) => {
  await openGame(page);
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(3000));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  // The run is the test, tested by itself once the game is up; no panel is opened for it.
  const transport = game.locator("..");
  await expect(transport.getByRole("group", { name: "The game's test" })).toContainText(
    "The run is the test, and it passes",
  );

  // The run is tested by itself after a change: its answer is held here, to see the moment before it.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const answer = h.engine_test!;
    const w = window as unknown as { __answerTest?: () => void };
    h.engine_test = (args) => new Promise((done) => (w.__answerTest = () => done(answer(args))));
  });
  // Dragged back to 1,800 and the script saved there: the run is new from there.
  await seek(page, 1800);
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 260\n");
  await expect.poll(() => ipcCalls(page, "engine_reload")).toHaveLength(1);
  const line = page.getByTestId("studio-new-run");
  await expect(line).toHaveText("From step 1,800: a new run, with your change");
  // Time frame 5 keeps the counts beside it, and draws Step cost by its name alone.
  await expect(page.getByTestId("studio-stats")).toBeVisible();
  await expect(page.getByRole("group", { name: "Step cost" }).getByText(/^\d+\.\d+ ms$/)).toHaveCount(0);
  // Until the test of the change answers, the transport says what it said before the change.
  const said = transport.getByRole("group", { name: "The game's test" });
  await expect(said).toHaveText("Passed before this changeTest again");
  await expect(page.locator("[data-saved-at]")).toHaveAttribute("data-saved-at", "1800");
  await expect(page.locator("[data-saved-at]")).toHaveAttribute("title", "You saved demo.luau at step 1,800");

  // Played on, the new run grows; dragged before the save, the moment is as recorded.
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate(() => window.__studio.frame(2160));
  await game.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(line).toHaveText("From step 1,800: a new run, with your change");
  await shots(page, "new-run", { testHeld: true });
  await seek(page, 900);
  await expect(line).toHaveText("Step 900 · before your change, as recorded");

  // The test of the change answers: what the transport says is the run's as it is now.
  await expect
    .poll(() => page.evaluate(() => typeof (window as unknown as { __answerTest?: unknown }).__answerTest))
    .toBe("function");
  await page.evaluate(() => (window as unknown as { __answerTest: () => void }).__answerTest());
  await expect(said).toHaveText("The run is the test, and it passes");
});

test("the dock says what the step on screen took, as the engine measured it, and nothing when it cannot say", async ({
  workbench: page,
}) => {
  await openGame(page, { 1: 0.4, 2: 3.25 });
  const stats = page.getByTestId("studio-stats");
  const step = page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true });
  await step.click();
  await expect(stats).toHaveText(/^0\.40 ms\s*·/);
  await step.click();
  await expect(stats).toHaveText(/^3\.25 ms\s*·/);
});

test("an engine that does not say what a step took leaves the dock without a time", async ({ workbench: page }) => {
  await openGame(page);
  // On purpose: the stub answers as the pinned engine does, with what each step took; this one does not.
  await page.evaluate(() => (window.__studio.costs = null));
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.getByTestId("studio-stats")).toHaveText(/^12 draws\s*·\s*8 things$/);
});
