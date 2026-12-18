import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyChanges, fixChanges, fixOf } from "./checkFixes";

/** What engine r336 answers of the first 2D game with two mistakes (`game.check`), as recorded. */
const recorded = JSON.parse(readFileSync("e2e/fixtures/studio/code-intel-r336.json", "utf8")) as {
  check: Record<"typo" | "outside", { problems: { file: string; line: number; message: string }[] }>;
};
const SCRIPT = readFileSync("crates/ide-engine/tests/fixtures/first-2d/demo.luau", "utf8");

describe("the fix a check names", () => {
  it("writes the name the check means where it says one was misspelt", () => {
    const problem = recorded.check.typo.problems[0]!;
    const fix = fixOf(problem)!;
    expect(fix).toEqual({ kind: "rename", title: "Write Player", was: "Playr", now: "Player" });
    const script = SCRIPT.replace('get(player, "Player", "vy")', 'get(player, "Playr", "vy")');
    const { file, changes } = fixChanges(fix, problem.line, { script, project: null });
    expect(file).toBe("script");
    expect(applyChanges(script, changes)).toBe(SCRIPT);
  });

  it("moves a local a function writes into state, every use of it, and no other name", () => {
    const script = SCRIPT.replace(
      "local function move(player, dt)",
      "local facing = 1 -- which way\nlocal function turn(dx)\n    facing = dx\nend\n\nlocal function move(player, dt)",
    ).replace(
      "local x, y, w, h = shape(player)\n    local vy",
      "local x, y, w, h = shape(player)\n    local facing_too = facing\n    local vy",
    );
    const problem = recorded.check.outside.problems[0]!;
    const fix = fixOf(problem)!;
    expect(fix).toEqual({ kind: "toState", title: "Move it into state", name: "facing", line: 23 });
    const after = applyChanges(script, fixChanges(fix, problem.line, { script, project: null }).changes);
    expect(after).toContain("if state.facing == nil then state.facing = 1 end -- which way\n");
    expect(after).toContain("    state.facing = dx\n");
    expect(after).toContain("local facing_too = state.facing\n");
    expect(after).not.toMatch(/local facing\b/);
  });

  it("leaves a local that is not declared alone on the line it says", () => {
    const fix = fixOf(recorded.check.outside.problems[0]!)!;
    expect(fixChanges(fix, 25, { script: "local a, facing = 1, 2\n", project: null }).changes).toEqual([]);
  });

  it("offers the field the check lists that is the one misspelt, and none for a name far from all", () => {
    const said = (was: string) => ({
      file: "demo.luau",
      message: `E0302: E0004: component "Rect" has no field "${was}". Its fields: w, h, color, layer. See \`frost reference get\`.`,
    });
    expect(fixOf(said("colour"))).toMatchObject({ was: "colour", now: "color" });
    expect(fixOf(said("width"))).toMatchObject({ was: "width", now: "w" });
    expect(fixOf(said("speed"))).toBeNull();
  });

  it("lists a sound the check says was not loaded, and adds a tuning number it says is missing", () => {
    const sound = fixOf({
      file: null,
      message:
        'E0421: a script asked for the sound "jmp.wav", which was not loaded with the game. Loaded: none. A sound is loaded when the project file lists it under `sounds`; add "jmp.wav" there.',
    })!;
    const project = 'scene = "demo.toml"\nscripts = ["demo.luau"]\n\n[input]\nactions = ["jump"]\n';
    const listed = applyChanges(project, fixChanges(sound, null, { script: null, project }).changes);
    expect(listed).toBe(
      'scene = "demo.toml"\nscripts = ["demo.luau"]\nsounds = ["jmp.wav"]\n\n[input]\nactions = ["jump"]\n',
    );
    const again = applyChanges(
      listed,
      fixChanges({ ...sound, sound: "hit.wav" } as typeof sound, null, { script: null, project: listed }).changes,
    );
    expect(again).toContain('sounds = ["jmp.wav", "hit.wav"]');

    const tuning = fixOf({
      file: "demo.luau",
      message:
        'E0302: there is no tuning value named "sped". The project\'s: none. A tuning value is a number under `[tuning]` in the project file, as `sped = 1`.',
    })!;
    expect(tuning).toMatchObject({ kind: "addTuning", name: "sped", value: "1" });
    expect(applyChanges(project, fixChanges(tuning, 30, { script: null, project }).changes)).toBe(
      `${project}\n[tuning]\nsped = 1\n`,
    );
    const tuned = "[tuning]\nspeed = 48\n\n[input]\n";
    expect(applyChanges(tuned, fixChanges(tuning, 30, { script: null, project: tuned }).changes)).toBe(
      "[tuning]\nspeed = 48\nsped = 1\n\n[input]\n",
    );
  });

  it("names no fix where the message names none", () => {
    expect(
      fixOf({ file: "demo.luau", message: "E0302: attempt to call a nil value: `shpe` is not a function" }),
    ).toBeNull();
  });

  it("writes the engine's own call in a C# script where the check says the machine's differs", () => {
    const problem = {
      file: "Hero.cs",
      line: 23,
      message:
        "E0309 Hero.cs line 23: the script did not compile: CW104: `Math.Sin` gives different answers on different machines (measured: Linux against macOS, one in twenty); `Maths.Sin` is the engine's own and the same everywhere. Fix that line and save it again.",
    };
    const fix = fixOf(problem)!;
    expect(fix).toEqual({ kind: "call", title: "Use Maths.Sin", was: "Math.Sin", now: "Maths.Sin" });
    const script = "a\n".repeat(22) + "        double s = System.Math.Sin(game.Steps * 0.1);\n";
    expect(applyChanges(script, fixChanges(fix, 23, { script, project: null }).changes)).toContain(
      "double s = Maths.Sin(game.Steps * 0.1);",
    );
  });

  it("names no fix for a C# clock read: the check says to count the steps, which only the person can", () => {
    const clock =
      "E0309 Hero.cs line 13: the script did not compile: CW105: `DateTime.Now` reads the machine's clock, which a replay, a rollback and another player's machine read otherwise, so the game would go another way on each: count the steps, or add up the `dt` each `Step` is given, for time. Fix that line and save it again.";
    expect(fixOf({ file: "Hero.cs", message: clock })).toBeNull();
  });
});
