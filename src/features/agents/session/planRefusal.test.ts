import { describe, expect, it } from "vitest";
import { engineStepTitle, engineTool } from "./engineSteps";
import { planRefusal, refusalRuns, refusalWords, type Refusal } from "./planRefusal";

const TAIL =
  " is refused: this hand is planning: it reads and does not change the game. Reads, pictures and world.series stay open; the editor's session.mode takes it out of planning.";
const refused = (command: string, given = "") => `E0447: ${command}${given ? ` with ${given}` : ""}${TAIL}`;
const same = (text: string) => text;
const words = (...outputs: string[]) =>
  refusalWords(
    outputs.map((o) => planRefusal(o)!),
    same,
  );

describe("a planning agent's refused step", () => {
  it("reads what was tried from the engine's sentence, and nothing from any other step", () => {
    expect(planRefusal(refused("game.seek", "step 240"))).toEqual({ command: "game.seek", tried: { step: "240" } });
    expect(planRefusal(refused("world.set", "entity platform, component Transform, field x, value 300.0"))).toEqual({
      command: "world.set",
      tried: { entity: "platform", component: "Transform", field: "x", value: "300.0" },
    });
    // An engine that quotes text as JSON: a name holding ", " or a quote is read whole.
    expect(
      planRefusal(refused("world.set", 'entity "a, b \\"c\\"", component "Transform", field "x", value 300.0')),
    ).toEqual({
      command: "world.set",
      tried: { entity: 'a, b "c"', component: "Transform", field: "x", value: "300.0" },
    });
    expect(words(refused("script.reload", 'name "hero"'))).toBe("Could not reload hero.luau");
    // An engine before r151 names the command alone.
    expect(planRefusal(refused("game.step"))).toEqual({ command: "game.step", tried: {} });
    expect(planRefusal("E0448: only the editor sets a hand's mode")).toBeNull();
    expect(planRefusal("Stepped to 12")).toBeNull();
    expect(planRefusal(null)).toBeNull();
  });

  it("says what it tried in the person's words, naming what the engine names", () => {
    expect(words(refused("game.step", "steps 1"))).toBe("Could not step the game");
    expect(words(refused("game.seek", "step 240"))).toBe("Could not move the run to step 240");
    expect(words(refused("world.set", "entity crate_a, component Body, field mass, value 2"))).toBe(
      "Could not change crate_a",
    );
    expect(words(refused("script.reload", "name hero"))).toBe("Could not reload hero.luau");
    expect(words(refused("tuning.set", "name jump, value 9"))).toBe("Could not change the game");
  });

  it("says the act alone where an older engine names nothing", () => {
    expect(words(refused("game.seek"))).toBe("Could not move the run");
    expect(words(refused("script.reload"))).toBe("Could not reload a script");
    expect(words(refused("world.set"))).toBe("Could not change the game");
  });

  it("counts a run of them as the timeline counts: one act by its words, mixed ones as changing the game", () => {
    expect(words(refused("game.step"), refused("game.step"))).toBe("Could not step the game ×2");
    expect(words(refused("world.set", "entity a"), refused("game.step"), refused("world.spawn"))).toBe(
      "Could not change the game ×3",
    );
  });

  it("folds refusals in a row onto the first, and only those in a row", () => {
    const runs = refusalRuns([
      refused("game.step"),
      refused("world.set"),
      "Read demo.luau",
      refused("game.seek"),
      null,
    ]);
    expect(runs.map((r) => r?.map((x: Refusal) => x.command) ?? null)).toEqual([
      ["game.step", "world.set"],
      [],
      null,
      ["game.seek"],
      null,
    ]);
  });
});

describe("our engine's steps", () => {
  it("are named as acts; another server's tool is not ours", () => {
    expect(engineTool("mcp__coldwave__world_get")).toBe("world_get");
    expect(engineTool("mcp__fetch__get")).toBeNull();
    expect(engineTool("Read demo.luau")).toBeNull();
    expect(engineStepTitle("world_get", same)).toBe("Looked at the game's things");
    expect(engineStepTitle("game_step", same)).toBe("Stepped the game");
    expect(engineStepTitle("game_seek", same)).toBe("Moved the run");
    expect(engineStepTitle("script_reload", same)).toBe("Reloaded a script");
    expect(engineStepTitle("frame_capture", same)).toBe("Asked the engine");
  });
});
