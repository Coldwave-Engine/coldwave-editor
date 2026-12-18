import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { thingAt } from "./Unopened";

describe("the thing a problem is written in", () => {
  const things = [
    { name: "camera", parts: [], file: "/g/common.toml", line: 0 },
    { name: "ground", parts: [], file: "/g/room.toml", line: 1 },
    { name: "player", parts: [], file: "/g/room.toml", line: 4 },
  ];

  it("is the last table written at or before the line, in that file", () => {
    expect(thingAt(things, "/g/room.toml", 5)?.name).toBe("player");
    expect(thingAt(things, "/g/room.toml", 4)?.name).toBe("player");
    expect(thingAt(things, "/g/room.toml", 2)?.name).toBe("ground");
  });

  it("is none before the first table, in another file, or with no line", () => {
    expect(thingAt(things, "/g/room.toml", 0)).toBeNull();
    expect(thingAt(things, "/g/hero.luau", 9)).toBeNull();
    expect(thingAt(things, "/g/room.toml", null)).toBeNull();
    expect(thingAt(things, null, 3)).toBeNull();
  });
});
