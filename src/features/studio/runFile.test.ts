import { describe, expect, it } from "vitest";
import { assetKindOf } from "./assetsCooked";
import { kindOf, usesOf } from "./gameFiles";
import { viewKindOf } from "./viewer";

describe("recorded run files", () => {
  it("recognises only runs in tests, leaving unknown files alone", () => {
    expect(assetKindOf("tests/speed_run1.run")).toBe("run");
    expect(kindOf("tests/speed_run1.run", {}, "game.toml", [])).toBe("run");
    expect(viewKindOf("tests/speed_run1.run")).toBe("run");
    expect(viewKindOf("notes.bin")).toBe("other");
    expect(viewKindOf("art/notes.run")).toBe("other");
  });
  it("names the test that plays the run, even though it is not the open project", () => {
    const texts = { "speed_run1.toml": 'scene = "room.toml"\n[input]\nrecording = "tests/speed_run1.run"\n' };
    expect(usesOf("tests/speed_run1.run", texts, "game.toml", [])).toEqual([
      { file: "speed_run1.toml", line: 3, what: "project", name: "" },
    ]);
  });
});
