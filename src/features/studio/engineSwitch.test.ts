import { beforeEach, describe, expect, it, vi } from "vitest";

const moved = vi.hoisted(() => ({ calls: 0, answer: null as { same: boolean; step: number } | null }));
vi.mock("./store", () => ({
  switchEngine: async () => {
    moved.calls++;
    return moved.answer;
  },
}));

import { useProject } from "@/platform/project";
import { installEngineSwitch } from "./engineSwitch";

const settle = () => new Promise((r) => setTimeout(r, 0));
const engine = (frostPath: string, root = "/games/pong") =>
  useProject.setState({
    project: { root, name: "pong" } as never,
    settings: { plugins: { "coldwave-engine": { frostPath } } } as never,
  });

describe("another engine chosen in Settings", () => {
  beforeEach(() => {
    moved.calls = 0;
    moved.answer = null;
    engine("/frost/r80/frost");
  });

  it("moves the running game to it at once, each time Settings names another", async () => {
    const off = installEngineSwitch();
    moved.answer = { same: true, step: 80 };
    engine("/frost/r93/frost");
    await settle();
    expect(moved.calls).toBe(1);
    moved.answer = { same: false, step: 80 };
    engine("/frost/r80/frost");
    await settle();
    expect(moved.calls).toBe(2);
    off();
  });

  it("leaves the game alone when the engine is the same, or when another game opens", async () => {
    const off = installEngineSwitch();
    engine("/frost/r80/frost");
    engine("/frost/r93/frost", "/games/other");
    await settle();
    expect(moved.calls).toBe(0);
    off();
  });
});
