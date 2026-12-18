/**
 * The game's own test in the editor: a run the engine places only between two of its
 * checkpoints, each recorded run's row in the Tests panel, and where a failing one goes.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, saveStudioFile, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
}

const display = (page: Page) => page.getByRole("img", { name: "The game" });

async function pictureDrawn(page: Page, step: number) {
  await expect(display(page)).toHaveAttribute("data-step", String(step));
  await expect
    .poll(() =>
      display(page).evaluate((canvas: HTMLCanvasElement) => {
        // Drawn, not only sized: the middle of the real picture is not empty.
        const pixel = canvas.getContext("2d")!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
        return pixel[3] === 255 ? canvas.width : 0;
      }),
    )
    .toBe(960);
}

test("a run the engine places only between two checkpoints is shown as that stretch, and gone to at its start", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  const test = page.getByRole("group", { name: "The game's test" });
  await expect(test.getByText("The run is the test, and it passes", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    // As r124 says it when the game as accepted cannot be played beside the game now.
    const said =
      "the game first goes another way between step 0 and step 256: the run checksum there is 9d4be3a3f5b8d7a4, and `checkpoints` says 3bc3443af7e4ed70. The game as accepted (by `frost test --write`) cannot say where: its step 0 fails. E0101: no run file. The engine changed too: `replay` was written by engine 0.0.1 r294 and this is 0.0.1 r375.";
    const message = "The test fails: the game first goes another way between step 0 and step 256";
    window.__studio.test = {
      passed: false,
      runs: 1,
      failed: 1,
      run: "demo.toml",
      own: true,
      said,
      line: "the game first goes another way between step 0 and step 256",
      step: null,
      steps: 600,
      until: null,
      against: "checkpoints",
      stretch: { from: 0, to: 256 },
      reason: "The game as accepted cannot say where: its step 0 fails",
      problem: { file: null, line: null, code: null, error: true, message },
    };
  });
  await saveStudioFile(page, "demo.luau", "-- the player\nlocal speed = 4\n");

  // Where it lies, and why the engine can say no more. Accept is the person's word that the
  // change is meant: the engine writes what the game comes to now whether or not it can say
  // where it first went another way, so the card offers it here too (the transport does not).
  const card = page.getByTestId("studio-test-card");
  await expect(card).toContainText(/the run\s*differs somewhere between step 0 and step 256/);
  // The engine the run was recorded with, when another plays it now, before the engine's reason.
  await expect(card).toContainText(
    "Recorded with engine r294, played here on r375. The game as accepted cannot say where: its step 0 fails",
  );
  await expect(card.getByRole("button", { name: "Accept" })).toBeVisible();
  await expect(test.getByRole("button", { name: "Accept" })).toHaveCount(0);
  // The Differs row marks the stretch, dashed, with no single step.
  await expect(page.getByRole("group", { name: "Differs" })).toContainText("in a stretch");
  await expect(page.getByTestId("studio-test-stretch")).toContainText("somewhere in steps 0–256");
  await expect(page.getByTestId("studio-test-differs")).toHaveCount(0);

  // To the stretch's start.
  await card.getByRole("button", { name: "Go there" }).click();
  await expect.poll(async () => (await ipcCalls(page, "engine_seek_recorded")).at(-1)).toMatchObject({ step: 0 });
  await pictureDrawn(page, 0);

  // Its row in the dock's Problems names where it goes: the stretch's start.
  await page.getByRole("list", { name: "Checks" }).getByRole("button", { name: "1 problem" }).click();
  const listed = page.getByTestId("studio-problems");
  await expect(listed).toContainText("the game first goes another way between step 0 and step 256");
  await listed.getByRole("button", { name: "Go to step 0" }).click();
  await expect.poll(async () => (await ipcCalls(page, "engine_seek_recorded")).length).toBeGreaterThan(1);
  expect((await ipcCalls(page, "engine_seek_recorded")).at(-1)).toMatchObject({ step: 0 });
});

test("each failing run is a row of the Tests panel, saying where it first differs: at a step, or in a stretch", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    window.__studio.test = {
      ...window.__studio.test,
      passed: false,
      runs: 3,
      failed: 2,
      each: [
        { run: "demo.toml", passed: true, line: "120 steps" },
        {
          run: "tests/jump.toml",
          passed: false,
          line: "at step 120: player.Transform.y is 40.0 and was 38.5",
          step: 120,
        },
        {
          run: "tests/pad.toml",
          passed: false,
          line: "the game first goes another way between step 0 and step 256",
          stretch: { from: 0, to: 256 },
        },
      ],
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  await page.getByRole("button", { name: /^Tests\s*1\/3$/ }).click();
  const tests = page.getByRole("region", { name: "Tests" });
  await expect(tests.getByText("demo.toml replays the same")).toBeVisible();
  await expect(tests.getByText("tests/jump.toml differs from step 120")).toBeVisible();
  await expect(tests.getByText("player.Transform.y is 40.0 and was 38.5", { exact: true })).toBeVisible();
  await expect(tests.getByText("tests/pad.toml differs somewhere between step 0 and step 256")).toBeVisible();
  // Its stretch is said once, not again beside it; and no row says a failing run replays the same.
  await expect(tests.getByText("the game first goes another way between step 0 and step 256")).toHaveCount(0);
  await expect(tests.getByText(/tests\/(jump|pad)\.toml replays the same/)).toHaveCount(0);
});

test("a project file with no recording is no pass: its row, the panel and the tab say it has no recorded run", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    const line = "nothing to replay (no `replay` in the project)";
    window.__studio.test = {
      ...window.__studio.test,
      passed: true,
      runs: 1,
      failed: 0,
      run: "game3d.toml",
      line,
      said: line,
      each: [{ run: "game3d.toml", passed: true, line }],
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  // Nothing played is no pass: the tab has no count, the panel no "1 of 1".
  await page.getByRole("button", { name: /^Tests$/ }).click();
  const tests = page.getByRole("region", { name: "Tests" });
  await expect(tests.getByText("game3d.toml has no recorded run")).toBeVisible();
  await expect(tests.getByText("game3d.toml replays the same")).toHaveCount(0);
  await expect(tests).toContainText("No run recorded yet");
  await expect(tests).not.toContainText("pass on this run");
});

test("the engine's own state for a file with no recorded run is what the editor goes by, not its words", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  // r182 on: each run says its state (the door's noReplay), and the test counts them apart.
  await page.evaluate(() => {
    const line = "no recording in this project file";
    window.__studio.test = {
      ...window.__studio.test,
      passed: true,
      runs: 1,
      failed: 0,
      noReplay: 1,
      run: "game.toml",
      own: true,
      line,
      said: line,
      each: [{ run: "game.toml", passed: true, noReplay: true, line }],
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  await expect(page.getByRole("group", { name: "The game's test" })).toHaveText("No run recorded yet");
  await page.getByRole("button", { name: /^Tests$/ }).click();
  const tests = page.getByRole("region", { name: "Tests" });
  await expect(tests.getByText("game.toml has no recorded run")).toBeVisible();
  await expect(tests).toContainText("No run recorded yet");
  await expect(tests).not.toContainText("pass on this run");
});

test("a Tests row puts its test on screen: its card and its two runs, and Escape the game's own again", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    const problem = (line: number, message: string) => ({
      file: "demo.luau",
      line,
      code: null,
      error: true,
      message,
      entity: null,
    });
    const own = "at step 80: player.Transform.x is 131.5 and was 131.0";
    const jump = "at step 120: player.Transform.y is 40.0 and was 38.5";
    window.__studio.test = {
      passed: false,
      runs: 2,
      failed: 2,
      run: "demo.toml",
      own: true,
      said: own,
      line: "player.Transform.x is 131.5 and was 131.0",
      step: 80,
      steps: 600,
      until: null,
      against: "accepted",
      problem: problem(1, "The test fails at step 80: player.Transform.x is 131.5 and was 131.0"),
      each: [
        { run: "demo.toml", passed: false, line: own, step: 80, steps: 600, against: "accepted" },
        {
          run: "tests/jump.toml",
          passed: false,
          line: jump,
          step: 120,
          steps: 300,
          against: "accepted",
          problem: problem(2, "The test fails at step 120: player.Transform.y is 40.0 and was 38.5"),
        },
      ],
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  const card = page.getByTestId("studio-test-card");
  await expect(card).toContainText(/the run\s*differs at step 80/);
  // While it fails the lanes are the two runs (the frame's T3): each one's events, the value they
  // part on in a row of 76, and where; no Input and no step cost until it passes.
  await expect(page.getByTestId("studio-test-differs")).toBeVisible();
  const lanes = await page
    // The lanes, not the rows of a tree kept in a hidden window.
    .locator("[data-row]:not([role=treeitem])")
    .evaluateAll((rows) => rows.map((r) => [r.getAttribute("data-row"), Math.round(r.getBoundingClientRect().height)]));
  expect(lanes).toEqual([
    ["time", 22],
    ["recorded", 26],
    ["events", 26],
    ["runs", 76],
    ["differs", 26],
  ]);
  // From the first step that differs: a red line 3 thick at 18.5 of the row's 26, a mark down to it.
  const red = await page.getByTestId("studio-test-differs").evaluate((lane) => {
    const [line, mark] = [...lane.querySelectorAll("path")];
    return [
      line!.getAttribute("d")!.replace(/^M\d+ /, ""),
      getComputedStyle(line!).strokeWidth,
      mark!.getAttribute("d")!.replace(/^M[\d.]+ /, ""),
    ];
  });
  expect(red[1]).toBe("3px");
  expect(red[0]).toMatch(/^18\.5H\d+$/);
  expect(red[2]).toBe("5V20");
  if (process.env.STUDIO_SHOTS) {
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, theme);
      await page.screenshot({ path: `${process.env.STUDIO_SHOTS}/T3-fails-${theme}.png`, animations: "disabled" });
    }
  }
  await page.getByRole("button", { name: /^Tests\s*0\/2$/ }).click();
  const tests = page.getByRole("region", { name: "Tests" });
  const own = tests.getByRole("button", { name: /^demo\.toml differs from step 80/ });
  const jump = tests.getByRole("button", { name: /^tests\/jump\.toml differs from step 120/ });
  await expect(own).toHaveAttribute("aria-pressed", "true");

  // Pressed: that test's card, named by its file; its recording is not played here, so no Go there.
  await jump.click();
  await expect(jump).toHaveAttribute("aria-pressed", "true");
  await expect(own).toHaveAttribute("aria-pressed", "false");
  await expect(card).toContainText(/tests\/jump\.toml\s*differs at step 120:\s*player\.y\s*is\s*40\.0/);
  await expect(card.getByRole("button", { name: "Go there" })).toHaveCount(0);
  // Its two runs are read beside the game served (engine ask 47).
  await expect
    .poll(async () =>
      (await ipcCalls(page, "engine_read"))
        .filter((c) => c.method === "world.series")
        .some((c) => JSON.parse(c.params as string).run === "tests/jump.toml"),
    )
    .toBe(true);
  // Escape: the game's own test again; pressed again, the other.
  await page.keyboard.press("Escape");
  await expect(own).toHaveAttribute("aria-pressed", "true");
  await expect(card).toContainText(/the run\s*differs at step 80/);
  await jump.click();
  await expect(jump).toHaveAttribute("aria-pressed", "true");

  // Its Accept is that run's alone.
  await card.getByRole("button", { name: "Accept" }).click();
  await expect
    .poll(async () => (await ipcCalls(page, "engine_test")).at(-1))
    .toMatchObject({ accept: "tests/jump.toml" });
});

test("after Accept of one test while another still differs, the card says what was rewritten and the transport does not say all pass", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    const own = "at step 80: player.Transform.x is 131.5 and was 131.0";
    const jump = "at step 120: player.Transform.y is 40.0 and was 38.5";
    window.__studio.test = {
      passed: false,
      runs: 2,
      failed: 2,
      run: "demo.toml",
      own: true,
      said: own,
      line: "player.Transform.x is 131.5 and was 131.0",
      step: 80,
      steps: 600,
      problem: null,
      each: [
        { run: "demo.toml", passed: false, line: own, step: 80, steps: 600 },
        { run: "tests/jump.toml", passed: false, line: jump, step: 120, steps: 300 },
      ],
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  const card = page.getByTestId("studio-test-card");
  await card.getByRole("button", { name: "Accept" }).click();
  // The run accepted passes, and the card says what the Accept rewrote, with its Undo.
  await expect(card).toContainText(
    /the run\s*is the test again, and it passes\s*·\s*demo\.toml and its 3 shots rewritten/,
  );
  // The dock counts one of two; the transport says the same of the game's tests, not that all pass.
  await expect(page.getByRole("button", { name: /^Tests\s*1\/2$/ })).toBeVisible();
  const slot = page.getByRole("group", { name: "The game's test" });
  // In the frame's words for several tests.
  await expect(slot).toHaveText("1 of 2 tests pass");
  await expect(slot).not.toContainText("The run is the test, and it passes");
  // The Tests panel opens by itself, where the other is; shut, the transport's words open it again.
  const tests = page.getByRole("region", { name: "Tests" });
  await expect(tests).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.dock.close");
  });
  await expect(tests).toBeHidden();
  await slot.getByRole("button").click();
  await expect(tests).toBeVisible();
});

test("a run placed only in a stretch is accepted from its card, as the real engine answers it, and the others are shown", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  // As r185 answers a game whose rules changed and that no earlier game is kept beside (Ballast,
  // walk 35): no step, a stretch between checkpoints, and why, for each of its runs.
  await page.evaluate(() => {
    const reason =
      "No earlier game is kept to play beside this one: nothing was accepted and the folder is not a repository.";
    const own = "the game first goes another way between step 0 and step 256";
    const other = "the game goes another way after step 0";
    const problem = (message: string) => ({ file: null, line: null, code: null, error: true, entity: null, message });
    window.__studio.test = {
      passed: false,
      runs: 2,
      failed: 2,
      run: "demo.toml",
      own: true,
      line: own,
      said: `${own}: the run checksum there is 64dda229f8d8c4fa, and \`checkpoints\` says 634b194dfea8d0e0.`,
      step: null,
      steps: 600,
      until: null,
      against: "checkpoints",
      stretch: { from: 0, to: 256 },
      reason,
      problem: problem(`The test fails: ${own}`),
      each: [
        { run: "demo.toml", passed: false, line: own, step: null, stretch: { from: 0, to: 256 }, steps: 600, reason },
        {
          run: "tests/jump.toml",
          passed: false,
          line: other,
          step: null,
          stretch: { from: 0, to: 209 },
          steps: 209,
          reason,
        },
      ],
    } as typeof window.__studio.test;
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  const card = page.getByTestId("studio-test-card");
  await expect(card).toContainText(/the run\s*differs somewhere between step 0 and step 256/);
  await card.getByRole("button", { name: "Accept" }).click();
  await expect.poll(async () => (await ipcCalls(page, "engine_test")).at(-1)).toMatchObject({ accept: "demo.toml" });
  await expect(card).toContainText(/the run\s*is the test again, and it passes/);
  const slot = page.getByRole("group", { name: "The game's test" });
  await expect(slot).toHaveText("1 of 2 tests pass");
  // The other run still differs: the Tests panel is open on it.
  await expect(page.getByRole("region", { name: "Tests" })).toBeVisible();
});

test("after Accept the card says the run is the test again and what the Accept rewrote, until the game is tested again", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    const message = "The test fails at step 80: player.Transform.x is 131.5 and was 131.0";
    window.__studio.test = {
      passed: false,
      runs: 1,
      failed: 1,
      run: "demo.toml",
      own: true,
      said: "at step 80: player.Transform.x is 131.5 and was 131.0",
      line: "player.Transform.x is 131.5 and was 131.0",
      step: 80,
      problem: { file: "demo.luau", line: 1, code: null, error: true, message, entity: null },
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  const card = page.getByTestId("studio-test-card");
  await card.getByRole("button", { name: "Accept" }).click();
  // In the card's place: it passes, and what the Accept rewrote (time frame 3).
  await expect(card).toContainText(
    /the run\s*is the test again, and it passes\s*·\s*demo\.toml and its 3 shots rewritten/,
  );
  await expect(card).toHaveAttribute("role", "status");
  // The next test of the game is not an Accept: the line goes.
  await saveStudioFile(page, "notes.txt", "another change\n");
  await expect(card).toHaveCount(0);
});

test("Undo takes an Accept back: the run's file and its pictures as they were, and the card and the bar say so only while it is the last step", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    const message = "The test fails at step 80: player.Transform.x is 131.5 and was 131.0";
    const failing = {
      passed: false,
      runs: 1,
      failed: 1,
      run: "demo.toml",
      own: true,
      said: "at step 80: player.Transform.x is 131.5 and was 131.0",
      line: "player.Transform.x is 131.5 and was 131.0",
      step: 80,
      problem: { file: "demo.luau", line: 1, code: null, error: true, message, entity: null },
    };
    window.__studio.test = failing;
    // The run names three pictures, as the reference writes them (`shots = [{ name, step }]`).
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    const run = Object.keys(files).find((path) => path.endsWith("/demo.toml"))!;
    files[run] +=
      'shots = [{ name = "title", step = 60 }, { name = "mid", step = 300 }, { name = "end", step = 590 }]\n';
    // The game as accepted before, kept beside the run's file as the engine keeps it
    // (`.frost/accepted/NAME`: its list and each text file); an Accept writes it again.
    const place = run.replace(/demo\.toml$/, ".frost/accepted/demo");
    files[`${place}/manifest.json`] = '{ "files": [] }';
    const readDir = window.__ipc.handlers.fs_read_dir!;
    window.__ipc.handlers.fs_read_dir = (args) =>
      args.path === `${place}/files`
        ? [
            {
              name: "0-demo.toml",
              path: `${place}/files/0-demo.toml`,
              kind: "file",
              size: 1,
              mtimeMs: null,
              ignored: false,
              excluded: false,
              hidden: false,
            },
          ]
        : readDir(args);
    // The host's undo stack, one step deep: files noted before they are written, put back by undo.
    const h = window.__ipc.handlers;
    const stack = { noted: null as string[] | null, at: 0 };
    h.engine_files_step = ({ paths }) => {
      stack.noted = paths as string[];
      stack.at = 1;
      return 1;
    };
    const steps = () => ({ undo: stack.at, redo: stack.noted && !stack.at ? 1 : 0 });
    h.engine_steps = () => ({ kind: stack.at ? "files" : null, step: stack.at, files: stack.noted ?? [], ...steps() });
    h.engine_trial_undo = () => {
      stack.at = 0;
      // The run's file is as it was before the Accept: the run differs again.
      window.__studio.test = failing;
      return { kind: "files", step: 1, files: stack.noted, ...steps(), live: false };
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  const card = page.getByTestId("studio-test-card");
  const undo = page.getByRole("banner").getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeDisabled();
  await card.getByRole("button", { name: "Accept" }).click();
  await expect(card).toContainText("demo.toml and its 3 shots rewritten");
  // Noted before the engine wrote: the run's file, each picture it names, and the game as accepted.
  expect((await ipcCalls(page, "engine_files_step")).at(-1)).toEqual({
    paths: [
      "demo.toml",
      "shots/title.png",
      "shots/mid.png",
      "shots/end.png",
      // And what the engine writes beside a picture that changed: what changed, the frame now.
      ...["title", "mid", "end"].flatMap((name) => [`shots/${name}.diff.png`, `shots/${name}.new.png`]),
      ".frost/accepted/demo/manifest.json",
      ".frost/accepted/demo/files/0-demo.toml",
      // The game was kept as accepted before: the engine (r185) sets that copy aside first.
      ".frost/accepted/demo.before/manifest.json",
      ".frost/accepted/demo.before/files/0-demo.toml",
    ],
  });
  const calls = await page.evaluate(() => window.__ipc.calls.map((c) => c.cmd));
  const accept = await page.evaluate(() =>
    window.__ipc.calls.findLastIndex((c) => c.cmd === "engine_test" && c.args.accept),
  );
  expect(calls.lastIndexOf("engine_files_step")).toBeLessThan(accept);
  // The card's Undo and the bar's say what they take back.
  const back = card.getByRole("button", { name: "Undo", exact: true });
  await expect(back).toHaveAttribute("title", /^Puts demo\.toml and its 3 shots back as they were before Accept/);
  await expect(undo).toBeEnabled();
  await expect(undo).toHaveAttribute("title", /^Undo: you accepted demo\.toml/);
  if (process.env.STUDIO_SHOTS) {
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.screenshot({ path: `${process.env.STUDIO_SHOTS}/accept-undo-${theme}.png`, animations: "disabled" });
    }
  }
  await back.focus();
  await page.keyboard.press("Enter");
  // One step undone, with no second press asked: the run differs again and can be accepted again.
  await expect.poll(async () => (await ipcCalls(page, "engine_trial_undo")).length).toBe(1);
  await expect(card.getByRole("button", { name: "Accept" })).toBeVisible();
  await expect(card).toContainText("131.5");
  await expect(card.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await expect(undo).toHaveAttribute("title", "Nothing to undo");
  await expect(page.getByRole("banner").getByRole("button", { name: "Redo", exact: true })).toBeEnabled();
});

test("a first Accept notes the folder the engine keeps the game as accepted in whole, so Undo leaves none of it", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    const message = "The test fails at step 80: player.Transform.x is 131.5 and was 131.0";
    window.__studio.test = {
      passed: false,
      runs: 1,
      failed: 1,
      run: "demo.toml",
      own: true,
      said: "at step 80: player.Transform.x is 131.5 and was 131.0",
      line: "player.Transform.x is 131.5 and was 131.0",
      step: 80,
      problem: { file: "demo.luau", line: 1, code: null, error: true, message, entity: null },
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  const card = page.getByTestId("studio-test-card");
  await card.getByRole("button", { name: "Accept" }).click();
  // Nothing was kept as accepted, nor is there a .frost folder: the engine's copies, which it names
  // as it writes them (".frost/accepted/demo/files/0-demo.toml" …), go with the folder noted whole.
  await expect
    .poll(async () => (await ipcCalls(page, "engine_files_step")).at(-1))
    .toEqual({
      paths: ["demo.toml", ".frost/"],
    });
});

test("an Accept that leaves changed pictures as they are says so, and takes them only on a second press", async ({
  workbench: page,
}) => {
  await openGame(page);
  await pictureDrawn(page, 0);
  await page.evaluate(() => {
    const message = "The test fails at step 109: hero.Hero.vx is 90.0 and was 100.0";
    const failing = {
      passed: false,
      runs: 1,
      failed: 1,
      run: "demo.toml",
      own: true,
      said: "at step 109: hero.Hero.vx is 90.0 and was 100.0",
      line: "hero.Hero.vx is 90.0 and was 100.0",
      step: 109,
      problem: { file: "demo.luau", line: 1, code: null, error: true, message, entity: null },
    };
    window.__studio.test = failing;
    const plain = window.__ipc.handlers.engine_test!;
    // As r375 answers: the run is written and fails by its pictures, until they are taken.
    window.__ipc.handlers.engine_test = (args) => {
      const said = plain(args) as Record<string, unknown>;
      if (!args.accept) return said;
      const accepted = {
        run: args.accept,
        shots: args.take ? 2 : 0,
        held: args.take ? [] : ["shots/mid.png", "shots/end.png"],
      };
      return {
        ...said,
        accepted,
        ...(args.take ? { passed: true, failed: 0, step: null, problem: null } : { ...failing, problem: null }),
      };
    };
  });
  await saveStudioFile(page, "notes.txt", "a change\n");
  const card = page.getByTestId("studio-test-card");
  await card.getByRole("button", { name: "Accept" }).click();
  await expect(card).toContainText(
    /demo\.toml rewritten\s*·\s*2 pictures look different; the old ones stay until you take the new/,
  );
  // Read whole at every width, its buttons in the card: the window as wide as the frames', the
  // narrowest it goes, and beside the code, where the card is narrowest; in both languages.
  const shot = async (name: string) => {
    if (process.env.STUDIO_SHOTS) await page.screenshot({ path: `${process.env.STUDIO_SHOTS}/${name}.png` });
  };
  const whole = () =>
    card.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const inside = [...el.children].every((child) => {
        const b = child.getBoundingClientRect();
        return b.left >= box.left && b.right <= box.right && b.top >= box.top && b.bottom <= box.bottom;
      });
      const cut = [...el.children].some(
        (child) => child.scrollWidth > child.clientWidth + 1 && child.tagName === "SPAN",
      );
      return { inside, cut, onScreen: box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight };
    });
  for (const locale of ["zh", "en"] as const) {
    await page.evaluate(async (locale) => {
      const path = "/src/platform/i18n.ts";
      await (await import(/* @vite-ignore */ path)).setLocale(locale);
    }, locale);
    await expect(card).toContainText(locale === "zh" ? "2 张画面看起来不同" : "2 pictures look different");
    for (const layout of ["studio", "code"] as const) {
      await page.evaluate(async (layout) => {
        const path = "/src/platform/actions.ts";
        await (await import(/* @vite-ignore */ path)).executeAction(`studio.layout.${layout}`);
      }, layout);
      // At 400, the least the window goes to, the code has the window and the game's column is folded.
      for (const width of layout === "studio" ? [1442, 900, 400] : [1442, 900]) {
        await page.setViewportSize({ width, height: 862 });
        await expect(card).toBeVisible();
        await expect
          .poll(whole, `${locale}, ${layout}, ${width}`)
          .toEqual({ inside: true, cut: false, onScreen: true });
        await shot(`accept-held-${locale}-${layout}-${width}`);
      }
    }
  }
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.layout.studio");
  });
  await page.setViewportSize({ width: 1442, height: 862 });
  // Until they are taken the run is not said to pass.
  await expect(page.getByRole("group", { name: "The game's test" })).toContainText("The run differs from step 109");
  // That its shots are rewritten is said only once they are: after the second press.
  await expect(card).not.toContainText("shots rewritten");
  // The first press never takes them.
  expect((await ipcCalls(page, "engine_test")).at(-1)).toMatchObject({ accept: "demo.toml", take: false });
  if (process.env.STUDIO_SHOTS)
    for (const look of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, look);
      await page.screenshot({ path: `${process.env.STUDIO_SHOTS}/accept-held-${look}.png`, animations: "disabled" });
    }
  await card.getByRole("button", { name: "Take the pictures" }).click();
  await expect(card).toContainText(
    /the run\s*is the test again, and it passes\s*·\s*demo\.toml and its 2 shots rewritten/,
  );
  expect((await ipcCalls(page, "engine_test")).at(-1)).toMatchObject({ accept: "demo.toml", take: true });
});
