import { describe, expect, it } from "vitest";
import { excerpt, explanation, holds, nilAt, sceneName, sentenceEnd, stopOf, stopTask } from "./stop";

describe("a script that stops part way through a step holds the game in view", () => {
  const step = {
    when: "step",
    file: "/g/hero.luau",
    name: "hero.luau",
    line: 13,
    code: "E0302",
    message: "x",
  } as const;

  it("holds only a failed step that has a picture; a game that never started has none to hold", () => {
    expect(holds(step, true)).toBe(true);
    expect(holds(step, false)).toBe(false);
    expect(holds({ ...step, when: "start" }, true)).toBe(false);
    expect(holds({ ...step, when: "reload" }, true)).toBe(false);
    expect(holds(null, true)).toBe(false);
  });

  it("names the scene as a person says it", () => {
    expect(sceneName("scenes/room1.toml")).toBe("room1");
    expect(sceneName("demo.toml")).toBe("demo");
    expect(sceneName(null)).toBeNull();
  });

  it("ends the engine's words as a sentence, once", () => {
    expect(sentenceEnd("attempt to index nil with 'field'")).toBe("attempt to index nil with 'field'.");
    expect(sentenceEnd("it cannot be multiplied.")).toBe("it cannot be multiplied.");
    expect(sentenceEnd("  why? ")).toBe("why?");
  });

  it("shows the line it stopped at with one line each side, numbered as a person counts", () => {
    const text = "a\n\tb\nc\nd";
    expect(excerpt(text, 1)).toEqual([
      { number: 1, text: "a", at: false },
      { number: 2, text: "    b", at: true },
      { number: 3, text: "c", at: false },
    ]);
    expect(excerpt(text, 0).map((l) => l.number)).toEqual([1, 2]);
    expect(excerpt(text, 3).map((l) => l.number)).toEqual([3, 4]);
    expect(excerpt(text, 9)).toEqual([]);
  });
});

const base = {
  phase: "ready",
  project: "/games/pong/game.toml",
  problem: null,
  problemAt: null,
  refusal: null,
  check: [],
  reloads: [],
};
const E0301 =
  "E0301 pong.luau line 15: the script is not valid Luau: Expected identifier when parsing expression, got '='. Fix that line and load it again.";
const checked = { file: "/games/pong/pong.luau", line: 14, message: E0301, code: "E0301", error: true, entity: null };

describe("why the game is not going on", () => {
  it("names the thing a script was running for, and tells the agent", () => {
    const stop = stopOf({
      ...base,
      phase: "ready",
      problem: "boom",
      problemAt: "step",
      refusal: { ...checked, entity: "paddle_0" },
    });
    expect(stop).toMatchObject({ when: "step", entity: "paddle_0" });
    expect(stopTask(stop!)).toContain("While running for: paddle_0");
  });

  it("is nothing while the game is fine", () => {
    expect(stopOf(base)).toBeNull();
    expect(
      stopOf({ ...base, reloads: [{ number: 1, script: "pong.luau", step: 4, ok: true, error: null }] }),
    ).toBeNull();
  });

  it("takes a game that will not start from the check's fields, not from the tool's line", () => {
    const stop = stopOf({
      ...base,
      phase: "stopped",
      problem: `frost serve: ${E0301}`,
      problemAt: "start",
      check: [{ ...checked, error: false, code: "W1", message: "W1 a warning" }, checked],
    });
    expect(stop).toEqual({
      when: "start",
      file: "/games/pong/pong.luau",
      name: "pong.luau",
      line: 14,
      code: "E0301",
      message:
        "the script is not valid Luau: Expected identifier when parsing expression, got '='. Fix that line and load it again.",
      entity: null,
    });
  });

  it("shows the tool's words without its own name until the check has answered", () => {
    const stop = stopOf({ ...base, phase: "stopped", problem: `frost serve: ${E0301}`, problemAt: "start" });
    expect(stop).toMatchObject({ when: "start", file: null, line: null, code: null, message: E0301 });
    expect(
      stopOf({ ...base, phase: "stopped", problem: "The frost tool was not found.", problemAt: "tool" }),
    ).toMatchObject({
      when: "tool",
      message: "The frost tool was not found.",
    });
  });

  it("takes a script that failed at a step from the engine's refusal", () => {
    const stop = stopOf({
      ...base,
      problem: "E0302 hero.luau line 20: attempt to index nil with 'field'",
      problemAt: "step",
      refusal: {
        file: "/games/pong/hero.luau",
        line: 19,
        code: "E0302",
        message: "E0302 hero.luau line 20: attempt to index nil with 'field'",
        error: true,
        entity: null,
      },
      // A problem of the files is not what stopped the step.
      check: [checked],
    });
    expect(stop).toMatchObject({
      when: "step",
      name: "hero.luau",
      line: 19,
      message: "attempt to index nil with 'field'",
    });
  });

  it("takes a reload that did not load from the check, or from the reload's own words", () => {
    const reloads = [{ number: 2, script: "pong.luau", step: 90, ok: false, error: E0301 }];
    expect(stopOf({ ...base, reloads, check: [checked] })).toMatchObject({
      when: "reload",
      name: "pong.luau",
      line: 14,
    });
    expect(stopOf({ ...base, reloads })).toMatchObject({
      when: "reload",
      name: "pong.luau",
      line: null,
      message: E0301,
    });
  });

  it("takes off only a head its own fields rebuild", () => {
    expect(explanation("E1 a.luau line 3: broke", "E1", "a.luau", 2)).toBe("broke");
    expect(explanation("E1: broke", "E1", null, null)).toBe("broke");
    expect(explanation("E1 a.luau line 4: broke", "E1", "a.luau", 2)).toBe("a.luau line 4: broke");
    expect(explanation("the script broke", null, "a.luau", 2)).toBe("the script broke");
  });

  it("takes off a scene's head, which names the file as the engine was given it, then the code and line", () => {
    // `frost check` and `frost serve` on a part a scene names and nothing declares.
    const said = "games/bad/level.toml: E0103 line 27: entity `sky` uses component `Sprit`, which is not declared.";
    const words = "entity `sky` uses component `Sprit`, which is not declared.";
    expect(explanation(said, "E0103", "level.toml", 26)).toBe(words);
    expect(explanation(`level.toml: E0103 line 27: ${words}`, "E0103", "level.toml", 26)).toBe(words);
    // Another line, or words before the path, are not its head.
    expect(explanation(said, "E0103", "level.toml", 3)).toBe(said);
    expect(explanation(`in ${said}`, "E0103", "level.toml", 26)).toBe(`in ${said}`);
  });

  it("hands an agent the place and the engine's words", () => {
    const task = stopTask({
      when: "step",
      file: "/g/hero.luau",
      name: "hero.luau",
      line: 19,
      code: "E0302",
      message: "nil",
    });
    expect(task).toContain("Where: hero.luau, line 20");
    expect(task).toContain("Engine code: E0302");
    expect(task).toContain("Engine message: nil");
  });
});

describe("the value a failed step found with none", () => {
  it("comes with the stop when the engine names it", () => {
    const nil = { name: "state.boss", how: "index", key: "hp", since: 4 };
    const stop = stopOf({ ...base, phase: "ready", problem: "boom", problemAt: "step", refusal: { ...checked, nil } });
    expect(stop?.nil).toEqual(nil);
    expect(
      stopOf({ ...base, phase: "ready", problem: "boom", problemAt: "step", refusal: checked })?.nil,
    ).toBeUndefined();
  });

  it("is found on its line where the line names it whole, not inside a longer name", () => {
    expect(nilAt("local vx = move * state.speed", "state.speed")).toEqual({ from: 18, to: 29 });
    expect(nilAt("local hp = mystate.boss.hp + state.boss.hp", "state.boss")).toEqual({ from: 29, to: 39 });
    expect(nilAt("t:go()", "t:go")).toEqual({ from: 0, to: 4 });
    expect(nilAt("local x = state.bossy", "state.boss")).toBeNull();
    expect(nilAt("local x = 1", "")).toBeNull();
  });
});
