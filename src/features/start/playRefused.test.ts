import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: ((event: unknown) => void) | null = null;
  },
}));
vi.mock("@/platform/ipc", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...real,
    isTauri: () => true,
    commands: {
      ...real.commands,
      enginePlayTemplate: async () => ({
        status: "ok",
        data: {
          info: { scripts: [], scenes: [], actions: [] },
          pictures: 0,
          runSteps: null,
          madeMs: 1,
          game: "/copy/game.toml",
        },
      }),
      engineKeys: async () => ({ status: "ok", data: { keys: [], names: [], pointer: null } }),
      enginePlayTemplateTest: async () => ({ status: "ok", data: { errors: 0, test: null, ms: 1 } }),
      engineShow: async () => ({ status: "ok", data: null }),
      // The walk's answer: the landing's play refused, as the window has no project.
      enginePlay: async () => ({
        status: "error",
        error: { kind: "notFound", message: "no project is open in this window" },
      }),
      engineStop: async () => ({ status: "ok", data: true }),
    },
  };
});

const { playTemplate, stageState, usePlaying } = await import("./play");

describe("the landing's stage says what the engine answered", () => {
  it("keeps the game it was asked for and says it stopped when the engine refuses to play it", async () => {
    await playTemplate("cinder");
    const state = usePlaying.getState();
    expect(state.template).toBe("cinder");
    expect(state.problem).toContain("no project is open");
    expect(stageState(state)).toBe("stopped");
  });

  it("is playing only once a picture came and nothing stopped it", () => {
    expect(stageState(null)).toBe("starting");
    expect(stageState({ url: null, problem: null })).toBe("starting");
    expect(stageState({ url: "data:x", problem: null })).toBe("playing");
    expect(stageState({ url: "data:x", problem: "E0400: stopped" })).toBe("stopped");
  });
});
