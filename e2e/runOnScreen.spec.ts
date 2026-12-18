/**
 * The transport's test line speaks of the run on screen, the game's own, and never counts runs:
 * how many pass is the dock's Tests, and another run's failure is told there.
 */
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const problem = { file: "demo.luau", line: 1, code: null, error: true, entity: null };
const base = { line: "player.x is 131.5 and was 131.0", steps: 600, until: null, against: "accepted" };

const cases = [
  {
    what: "the game's own run fails, and another too",
    test: { ...base, passed: false, runs: 2, failed: 2, run: "demo.toml", own: true, step: 80 },
    says: "The run differs from step 80",
    tests: "0/2",
  },
  {
    what: "the game's own run differs somewhere in a stretch",
    test: {
      ...base,
      passed: false,
      runs: 2,
      failed: 1,
      run: "demo.toml",
      own: true,
      step: null,
      stretch: { from: 0, to: 256 },
    },
    says: "The run differs between step 0 and step 256",
    tests: "1/2",
  },
  {
    what: "another recorded run fails; the game's own passes",
    test: { ...base, passed: false, runs: 4, failed: 1, run: "tests/jump.toml", own: false, step: 131 },
    // Not that all is well: of the tests as a whole, in the frame's words for several tests.
    says: "3 of 4 tests pass",
    tests: "3/4",
  },
  {
    what: "no run is recorded (no `replay` in the project): nothing was tested, and no mark",
    test: {
      ...base,
      line: "nothing to replay (no `replay` in the project)",
      passed: true,
      runs: 1,
      failed: 0,
      run: "demo.toml",
      own: true,
      step: null,
    },
    says: "No run recorded yet",
    // the tab counts only the runs that played: none here, so it is the plain word
    tests: "",
  },
  {
    what: "every run passes",
    test: { ...base, passed: true, runs: 4, failed: 0, run: "demo.toml", own: true, step: null },
    says: "The run is the test, and it passes",
    tests: "4/4",
  },
];

for (const { what, test: told, says, tests } of cases) {
  test(`the transport says the run on screen, counted only when another test fails: ${what}`, async ({
    workbench: page,
  }) => {
    await stubDesktop(page);
    await stubStudioEngine(page);
    await detectStudioProject(page);
    const line = page.getByRole("group", { name: "The game's test" });
    await expect(line).toHaveText("The run is the test, and it passes");
    await page.evaluate(
      async ({ told, problem }) => {
        const message = `The test fails: ${told.line}`;
        window.__studio.test = { ...told, said: told.line, problem: told.passed ? null : { ...problem, message } };
        const path = "/src/platform/actions.ts";
        await (await import(/* @vite-ignore */ path)).executeAction("studio.game.test");
      },
      { told, problem },
    );
    await expect(line).toHaveText(says);
    await expect(line.locator("[data-ok]")).toHaveCount(says === "No run recorded yet" ? 0 : 1);
    if (says !== "3 of 4 tests pass") await expect(line).not.toContainText(/\d+ of \d+|recorded run/);
    await expect(
      page.getByRole("button", { name: new RegExp(`^Tests\\s*${tests.replace("/", "\\/")}$`) }),
    ).toBeVisible();
  });
}

test("with no recorded run: the quiet words from 700 up, and beside the code no test line and no Record", async ({
  workbench: page,
}) => {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const transport = page.getByRole("toolbar", { name: "Game" }).locator("..");
  const line = transport.getByRole("group", { name: "The game's test" });
  await expect(line).toHaveText("The run is the test, and it passes");
  await page.evaluate(async () => {
    const line = "nothing to replay (no `replay` in the project)";
    window.__studio.test = {
      ...window.__studio.test,
      passed: true,
      runs: 1,
      failed: 0,
      noReplay: 1,
      own: true,
      line,
      said: line,
      each: [{ run: "game.toml", passed: true, noReplay: true, line }],
    };
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.game.test");
  });
  await expect(line).toHaveText("No run recorded yet");
  const record = transport.getByRole("button", { name: "Record this run" });
  const separator = record.evaluate((el) => getComputedStyle(el.previousElementSibling!).display);
  const ink3 = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--ink3)";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  // The Game layout (852): the words in --ink3, no mark, the separator, Record.
  await expect(line.locator("span")).toHaveCSS("color", ink3);
  expect(await separator).not.toBe("none");
  const at = async (width: number, shown: boolean) => {
    await transport.evaluate((el: HTMLElement, width) => (el.style.width = `${width}px`), width);
    await expect(line).toBeVisible({ visible: shown });
    expect((await record.evaluate((el) => getComputedStyle(el.previousElementSibling!).display)) !== "none").toBe(
      shown,
    );
  };
  await at(700, true);
  await at(699, false);
  // Beside the code (340) the frame keeps the keys and the clock: no test line, and no Record.
  await transport.evaluate((el: HTMLElement) => (el.style.width = ""));
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await expect(line).toBeHidden();
  await expect(record).toBeHidden();
});
