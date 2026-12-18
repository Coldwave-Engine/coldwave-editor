import { describe, expect, it } from "vitest";
import { aside, byFolder, folded, names, projectSays, ranked, type GameWithin } from "./within";

const game = (file: string, more: Partial<GameWithin> = {}): GameWithin => ({
  folder: "/w/harbor",
  under: "harbor",
  file,
  space: "3d",
  scenes: 1,
  records: false,
  csharp: false,
  named: false,
  ...more,
});

describe("the games inside a folder, ranked", () => {
  it("puts a bench, a sweep, a try and a lab file last", () => {
    expect(["bench1080.toml", "sweep.toml", "try.toml", "fxlab.toml"].every(aside)).toBe(true);
    expect(aside("harbor.toml") || aside("game.toml")).toBe(false);
  });

  it("offers the one the folder's words name first, then one that records a run, then by place", () => {
    const order = ranked([
      game("try.toml", { records: true }),
      game("game.toml", { records: true }),
      game("zebra.toml"),
      game("harbor.toml", { named: true, records: true }),
      game("bench1080.toml", { named: true }),
    ]).map((g) => g.file);
    expect(order).toEqual(["harbor.toml", "game.toml", "zebra.toml", "bench1080.toml", "try.toml"]);
  });

  it("reads from a project file whether it records a run and whether its scripts are C#", () => {
    expect(projectSays('scene = "a.toml"\nscripts = ["Game.cs"]\nreplay = { steps = 1 }\n')).toEqual({
      records: true,
      csharp: true,
    });
    expect(projectSays('scene = "a.toml"\nscripts = ["world.luau"]\n# replay = later\n')).toEqual({
      records: false,
      csharp: false,
    });
  });

  it("finds a file named in a README or a script as a word, not inside another name", () => {
    expect(names(["exec $BIN dev harbor/harbor.toml"], "harbor.toml")).toBe(true);
    expect(names(["see myharbor.toml"], "harbor.toml")).toBe(false);
    expect(names(["run harbor.toml-old"], "harbor.toml")).toBe(false);
  });

  it("folds a game's tests, benches and labs, by file and by folder, and groups by folder in rank order", () => {
    expect(folded(game("harbor.toml"))).toBe(false);
    expect(folded(game("fxlab.toml"))).toBe(true);
    expect(folded(game("smoke.toml", { under: "harbor/tests" }))).toBe(true);
    const groups = byFolder([
      game("a.toml", { under: "x" }),
      game("b.toml", { under: "y" }),
      game("c.toml", { under: "x" }),
    ]);
    expect(groups.map((g) => [g.under, g.games.map((x) => x.file)])).toEqual([
      ["x", ["a.toml", "c.toml"]],
      ["y", ["b.toml"]],
    ]);
  });
});
