/**
 * A script that fails on a value an operator was given, as the frame's M7 draws it: "state.speed
 * has no value, so it cannot be multiplied.", "no value since step 250 · last written by
 * lever.luau:9" with the way to that line, and "Why has it no value?" answered from the line the
 * engine says last wrote it.
 *
 * The stub answers as the pinned engine does: its failed step names the
 * value for arithmetic, a comparison, `..` and `#` (`nil.how`, `nil.op`) and says
 * `nil.last_written` (crates/ide-engine/tests/real_nil.rs holds the real answers). An engine
 * before it (r414) says none of these: the last two tests here are the card as it stands for one.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { shots } from "./surfaceShots";
import { detectStudioProject, stubStudioEngine, type StudioProblem } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

interface Nil {
  name: string;
  how: string;
  key: string | null;
  op?: string | null;
  also?: string[];
  since: number | null;
  /** The file is named from the game's folder; the stub's door makes it a path as the editor's does. */
  lastWritten?: { name: string; line: number; step: number } | null;
}
type NilProblem = StudioProblem & { nil?: Nil | null };

/** The stub's game played to step 251, where line 14 of its script fails with `nil`. */
async function failAt251(page: Page, message: string, nil: Nil | null, line14 = "local vx = move * state.speed") {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  const problem: NilProblem = { file: "demo.luau", line: 13, message, code: "E0302", error: true, entity: "player" };
  await page.evaluate(
    ({ problem, nil, line14 }) => {
      const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
      const script = Object.keys(files).find((path) => path.endsWith("/demo.luau"))!;
      const root = script.slice(0, -"/demo.luau".length);
      const lines = Array.from({ length: 16 }, (_, i) => `-- line ${i + 1}`);
      lines[12] = 'local move = input.get(0, "move_x")';
      lines[13] = line14;
      lines[14] = 'set(find("player"), "Mover", "vx", vx)';
      files[script] = lines.join("\n");
      files[`${root}/lever.luau`] = Array.from({ length: 12 }, (_, i) => `-- lever ${i + 1}`).join("\n");
      const wrote = nil?.lastWritten;
      (window as unknown as { __failed: unknown }).__failed = {
        ...problem,
        nil: nil && { ...nil, lastWritten: wrote ? { ...wrote, file: `${root}/${wrote.name}` } : null },
      };
    },
    { problem, nil, line14 },
  );
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => window.__studio.frame(251));
  await page.evaluate(() => {
    const failed = (window as unknown as { __failed: StudioProblem }).__failed;
    window.__studio.stop(failed.message, failed);
  });
  return page.getByTestId("studio-stop");
}

const MUL = "E0302 demo.luau line 14: attempt to perform arithmetic (mul) on number and nil: `state.speed` is nil.";

test("arithmetic on a value with none says it cannot be multiplied, since when, and the line that last wrote it", async ({
  workbench: page,
}) => {
  const stop = await failAt251(page, MUL, {
    ...{ name: "state.speed", how: "arithmetic", key: null, op: "mul", also: [], since: 250 },
    lastWritten: { name: "lever.luau", line: 8, step: 250 },
  });
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.luau, line 14: state.speed has no value, so it cannot be multiplied.",
  );
  await expect(stop).not.toContainText("attempt to perform arithmetic");
  await expect(stop.locator("[data-at] [data-nil]")).toHaveText("state.speed");
  await expect(stop.getByTestId("studio-stop-since")).toHaveText(
    "no value since step 250 · last written by lever.luau:9",
  );
  await shots(page, "stop-nil-writer");

  // "Why has it no value?" is answered from what the engine said, in the card.
  const why = stop.getByRole("button", { name: "Why has it no value?" });
  await expect(stop.getByTestId("studio-stop-why")).toHaveCount(0);
  await why.click();
  await expect(stop.getByTestId("studio-stop-why")).toHaveText(
    "Line 9 of lever.luau left state.speed with no value at step 250, and it has had none since.",
  );
  await expect(why).toHaveAttribute("aria-pressed", "true");
  await shots(page, "stop-nil-why");
  await why.click();
  await expect(stop.getByTestId("studio-stop-why")).toHaveCount(0);

  // The line that last wrote it is a way there: its file opens in Code.
  await stop.getByTestId("studio-stop-writer").click();
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "lever.luau" })).toBeVisible();
});

test("a joining says what could not be done, and a value never given one answers why without a line", async ({
  workbench: page,
}) => {
  const stop = await failAt251(
    page,
    "E0302 demo.luau line 14: attempt to concatenate string with nil: `state.best` is nil.",
    { name: "state.best", how: "concatenate", key: null, op: "..", also: [], since: 0, lastWritten: null },
    'print("best: " .. state.best)',
  );
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.luau, line 14: state.best has no value, so it cannot be joined to text.",
  );
  // Never written: since the start, and no line to go to.
  await expect(stop.getByTestId("studio-stop-since")).toHaveText("no value since step 0");
  await expect(stop.getByTestId("studio-stop-writer")).toHaveCount(0);
  await stop.getByRole("button", { name: "Why has it no value?" }).click();
  await expect(stop.getByTestId("studio-stop-why")).toHaveText(
    "Nothing has given state.best a value since the game started.",
  );
});

test("two values on the line the engine cannot tell apart are both named and both marked, with no step said for either", async ({
  workbench: page,
}) => {
  // As the engine answers `if state.n > 10 and state.best > 0`: the first candidate named, the other in `also`.
  const stop = await failAt251(
    page,
    "E0302 demo.luau line 14: attempt to compare number < nil",
    { name: "state.n", how: "compare", key: null, op: ">", also: ["state.best"], since: null, lastWritten: null },
    "if state.n > 10 and state.best > 0 then print(1) end",
  );
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.luau, line 14: state.n or state.best has no value, so it cannot be compared.",
  );
  await expect(stop.locator("[data-at] [data-nil]")).toHaveText(["state.n", "state.best"]);
  await expect(stop.getByTestId("studio-stop-since")).toHaveCount(0);
  await expect(stop.getByRole("button", { name: "Why has it no value?" })).toHaveCount(0);
});

test("an engine before the pin (r414) names no operator and no writer: its own sentence stands, and no question is offered", async ({
  workbench: page,
}) => {
  // r401 to r414 on arithmetic: no `nil` at all (they name one only when it was indexed or called).
  const stop = await failAt251(
    page,
    "E0302 demo.luau line 14: attempt to perform arithmetic (mul) on number and nil",
    null,
  );
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.luau, line 14: attempt to perform arithmetic (mul) on number and nil.",
  );
  await expect(stop.locator("[data-nil]")).toHaveCount(0);
  await expect(stop.getByRole("button", { name: "Why has it no value?" })).toHaveCount(0);
  await expect(stop.getByRole("button", { name: "Open demo.luau at line 14" })).toBeVisible();
});

test("that engine's record of an index (no op, no also, no writer) is said as before, with its step and no question", async ({
  workbench: page,
}) => {
  const stop = await failAt251(
    page,
    "E0302 demo.luau line 14: attempt to index nil with 'hp': `state.boss` is nil.",
    { name: "state.boss", how: "index", key: "hp", since: 41 },
    "local hp = state.boss.hp",
  );
  await expect(stop.getByRole("heading")).toHaveText(
    "demo.luau, line 14: state.boss has no value, so it has no hp to read.",
  );
  await expect(stop.getByTestId("studio-stop-since")).toHaveText("no value since step 41");
  await expect(stop.getByTestId("studio-stop-writer")).toHaveCount(0);
  await expect(stop.getByRole("button", { name: "Why has it no value?" })).toHaveCount(0);
});
