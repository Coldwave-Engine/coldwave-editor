import { describe, expect, it, vi } from "vitest";

vi.mock("@/platform/ipc", () => ({ call: async (run: Promise<unknown>) => run, commands: {} }));

import { declaredFix, missingFix, nearest } from "./startFix";
import type { Stop } from "./stop";

const stop = (over: Partial<Stop>): Stop => ({
  when: "start",
  file: null,
  name: null,
  line: null,
  code: null,
  message: "",
  ...over,
});

describe("a game that did not open, and its one fix", () => {
  it("names the one near name, and none when two are as near or none is", () => {
    expect(nearest("Sprit", ["Sprite", "Spin", "Text"])).toBe("Sprite");
    expect(nearest("art/slime.pgn", ["art/slime.png", "art/hero.png"])).toBe("art/slime.png");
    expect(nearest("Ab", ["Abc", "Abd"])).toBeNull();
    expect(nearest("Sprite", ["Tilemap"])).toBeNull();
  });

  it("E0103: the part the line names, written as the declared one the engine lists near it", () => {
    const said = stop({
      code: "E0103",
      name: "demo.toml",
      line: 5,
      message:
        "entity `player` uses component `Playr`, which is not declared. Declared components: Player, Solid, Sprite.",
    });
    expect(declaredFix(said)).toEqual({ file: "demo.toml", line: 5, from: "Playr", to: "Player" });
    expect(declaredFix({ ...said, message: said.message.replace("Player, ", "") })).toBeNull();
    expect(declaredFix({ ...said, code: "E0104" })).toBeNull();
  });

  it("E0401: the one file of the folder near the missing one, on the one line that writes it", async () => {
    const files = ["game.toml", "room1.toml", "room2.toml", "art/slime.png", "art/hero.png"];
    const texts: Record<string, string> = {
      "game.toml": 'scene = "room1.toml"\n',
      "room1.toml": '[a]\nSprite = { image = "art/slime.pgn" }\n',
      "room2.toml": "[b]\n",
    };
    const read = async (file: string) => texts[file] ?? null;
    const missing = stop({ code: "E0401", name: "art/slime.pgn" });
    expect(await missingFix(missing, files, read)).toEqual({
      file: "room1.toml",
      line: 1,
      from: "art/slime.pgn",
      to: "art/slime.png",
    });
    // Written in two places: no one line to fix.
    texts["room2.toml"] = '[b]\nSprite = { image = "art/slime.pgn" }\n';
    expect(await missingFix(missing, files, read)).toBeNull();
    // No file near it.
    expect(await missingFix(stop({ code: "E0401", name: "art/boss.png" }), files, read)).toBeNull();
  });
});
