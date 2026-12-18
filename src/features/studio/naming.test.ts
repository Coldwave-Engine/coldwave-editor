import { describe, expect, it } from "vitest";
import type { EngineInfo } from "@/platform/ipc";
import { nameSaid, otherStart } from "./naming";

const info = (scenes: string[], scripts: string[]) => ({ scenes, scripts }) as unknown as EngineInfo;

describe("the name card", () => {
  it("says which file a name makes, beside the game's others of its kind", () => {
    const game = info(["levels/one.toml", "levels/two.toml"], ["code/main.luau", "code/flicker.luau"]);
    expect(nameSaid("scene", "boss", game, "levels/one.toml")).toEqual({
      ok: true,
      file: "levels/boss.toml",
      after: null,
    });
    // A script runs after the last of the game's scripts.
    expect(nameSaid("script", "patrol.luau", game, null)).toEqual({
      ok: true,
      file: "code/patrol.luau",
      after: "code/flicker.luau",
    });
  });

  it("waits for a name the door takes, and says why one will not do", () => {
    const game = info([], ["demo.luau"]);
    expect(nameSaid("scene", "  ", game, "demo.toml")).toMatchObject({ ok: false, why: "none" });
    expect(nameSaid("scene", "Level 2", game, "demo.toml")).toMatchObject({ ok: false, why: "letters" });
    expect(nameSaid("script", "enemy-ai", game, null)).toMatchObject({ ok: false, why: "letters" });
    // A game of one scene lists no scenes: the one it is in is still taken.
    expect(nameSaid("scene", "demo", game, "demo.toml")).toEqual({ ok: false, why: "taken", file: "demo.toml" });
    expect(nameSaid("script", "demo", game, null)).toEqual({ ok: false, why: "taken", file: "demo.luau" });
  });
});

describe("how a new one can start", () => {
  const game = (starts: EngineInfo["starts"] | undefined, scene: string | null = null) =>
    ({ scenes: [], scripts: ["demo.luau"], scene, starts }) as unknown as EngineInfo;
  const both = { copy: true, empty: true };

  it("offers a copy of the scene open now, and an empty script, when the engine's add makes them", () => {
    expect(otherStart("scene", game(both), "levels/room1.toml")).toEqual({ copy: "levels/room1.toml", of: "room1" });
    expect(otherStart("script", game(both), "levels/room1.toml")).toEqual({ empty: true });
    // A game of one scene: the scene the engine says it is in.
    expect(otherStart("scene", game(both, "demo.toml"), null)).toEqual({ copy: "demo.toml", of: "demo" });
    // No scene to copy: nothing to offer.
    expect(otherStart("scene", game(both), null)).toBeNull();
  });

  it("offers the engine's stub alone from an engine that makes nothing else (r414 and before)", () => {
    // r414's door says neither; an older door says nothing at all.
    for (const starts of [{ copy: false, empty: false }, undefined]) {
      expect(otherStart("scene", game(starts), "room1.toml")).toBeNull();
      expect(otherStart("script", game(starts), "room1.toml")).toBeNull();
    }
    expect(otherStart("scene", null, "room1.toml")).toBeNull();
    // Each is asked of the engine by itself.
    expect(otherStart("scene", game({ copy: false, empty: true }), "room1.toml")).toBeNull();
    expect(otherStart("script", game({ copy: true, empty: false }), "room1.toml")).toBeNull();
  });
});
