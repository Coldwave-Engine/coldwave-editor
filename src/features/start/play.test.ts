import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineEvent, EngineKeys } from "@/platform/ipc";
import { playedBytes } from "@/platform/enginePlayed";
/** What the door sends for the engine's event. */
const sent = (event: object) => playedBytes(event as EngineEvent);

const setInput = vi.fn(async (_player: number, _action: string, _value: number) => ({ status: "ok", data: null }));
const stop = vi.fn(async (_game: string) => ({ status: "ok", data: true }));
/** The template's copy as it is being made: the test lets it land when it chooses. */
let copying: Promise<void> = Promise.resolve();
const play = vi.fn(async (..._args: unknown[]) => ({ status: "ok", data: null }));
const KEYS: EngineKeys = {
  keys: [
    { action: "move_x", player: 0, key: null, negative: "A", positive: "D" },
    { action: "move_x", player: 0, key: null, negative: "Left", positive: "Right" },
    { action: "shoot", player: 0, key: "MouseLeft", negative: null, positive: null },
    { action: "move_x", player: 1, key: null, negative: "J", positive: "L" },
  ],
  names: [
    { name: "A", code: "KeyA" },
    { name: "D", code: "KeyD" },
    { name: "Left", code: "ArrowLeft" },
    { name: "Right", code: "ArrowRight" },
    { name: "J", code: "KeyJ" },
    { name: "L", code: "KeyL" },
    { name: "MouseLeft", code: "MouseLeft" },
  ],
  pointer: { player: 0, x: "aim_x", y: "aim_y" },
};

const played = (template: string) => ({
  status: "ok",
  data: {
    info: { scripts: ["main.luau"], scenes: [], actions: ["move_x"] },
    pictures: 4,
    runSteps: 2124,
    madeMs: 310,
    game: `/engine-play/main/${template}/game.toml`,
  },
});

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
      enginePlayTemplate: async (_frost: string | null, template: string) => {
        await copying;
        return played(template);
      },
      engineKeys: async () => ({ status: "ok", data: KEYS }),
      enginePlayTemplateTest: async () => ({
        status: "ok",
        data: { errors: 0, test: { passed: true, runs: 1, failed: 0 }, ms: 640 },
      }),
      engineShow: async () => ({ status: "ok", data: null }),
      enginePlay: (...args: unknown[]) => play(...args),
      engineSetInput: (player: number, action: string, value: number) => setInput(player, action, value),
      engineStop: (game: string) => stop(game),
    },
  };
});

const {
  _resetPlayingForTests,
  bindingValue,
  keyChanged,
  playTemplate,
  pointerMoved,
  pointerPressed,
  setKeyboard,
  stopPlaying,
  usePlaying,
} = await import("./play");
const { groupKeys, knownChosen } = await import("./Landing");

beforeEach(() => {
  _resetPlayingForTests();
  setInput.mockClear();
  stop.mockClear();
  play.mockClear();
});

describe("a finished game playing on the landing", () => {
  it("is served by the engine and plays, its pictures coming as it does", async () => {
    await playTemplate("pong");
    expect(usePlaying.getState()).toMatchObject({ template: "pong", played: { pictures: 4, runSteps: 2124 } });
    // Its test was played against the same copy.
    await vi.waitFor(() => expect(usePlaying.getState().checked).toMatchObject({ test: { passed: true }, ms: 640 }));
    expect(play).toHaveBeenCalledTimes(1);
    const channel = play.mock.calls[0]![2] as { onmessage: (event: unknown) => void };
    channel.onmessage(sent({ kind: "frame", step: 12, png: "AAAA", width: 4, height: 4, ms: null }));
    expect(usePlaying.getState()).toMatchObject({ url: expect.stringMatching(/^blob:/), step: 12 });
    await stopPlaying();
    expect(stop.mock.calls).toEqual([["/engine-play/main/pong/game.toml"]]);
    expect(usePlaying.getState().template).toBeNull();
  });

  it("stops a game left while it was copied by its own file, once its copy is served", async () => {
    let land = () => {};
    copying = new Promise((resolve) => (land = resolve));
    const playing = playTemplate("breaker");
    await stopPlaying();
    // Nothing is served yet: no stop is sent that could reach a game opened meanwhile.
    expect(stop).not.toHaveBeenCalled();
    land();
    await playing;
    copying = Promise.resolve();
    expect(stop.mock.calls).toEqual([["/engine-play/main/breaker/game.toml"]]);
    expect(usePlaying.getState().template).toBeNull();
  });

  it("has the keys only once given them, sends what changed, and lets go of all on Esc", async () => {
    await playTemplate("shooter");
    keyChanged("KeyD", true);
    expect(setInput).not.toHaveBeenCalled();
    setKeyboard(true);
    keyChanged("KeyD", true);
    expect(setInput).toHaveBeenLastCalledWith(0, "move_x", 1);
    keyChanged("ArrowLeft", true);
    // Two bindings of one action: the stronger is told, and it is the same 1.
    expect(setInput).toHaveBeenCalledTimes(1);
    keyChanged("KeyD", false);
    expect(setInput).toHaveBeenLastCalledWith(0, "move_x", -1);
    pointerPressed(0, true);
    expect(setInput).toHaveBeenLastCalledWith(0, "shoot", 1);
    pointerMoved({ x: 0.75, y: 0.25 });
    expect(setInput).toHaveBeenCalledWith(0, "aim_x", 0.5);
    expect(setInput).toHaveBeenCalledWith(0, "aim_y", 0.5);
    setInput.mockClear();
    setKeyboard(false);
    expect(setInput).toHaveBeenCalledWith(0, "move_x", 0);
    expect(setInput).toHaveBeenCalledWith(0, "shoot", 0);
    expect(usePlaying.getState().keyboard).toBe(false);
  });

  it("reads a binding's value from the keys held", () => {
    const held = (names: string[]) => (name: string) => names.includes(name);
    const axis = KEYS.keys[0]!;
    expect(bindingValue(axis, held(["A"]))).toBe(-1);
    expect(bindingValue(axis, held(["A", "D"]))).toBe(0);
    expect(bindingValue(KEYS.keys[2]!, held(["MouseLeft"]))).toBe(1);
  });

  it("shows the first player's keys by action, the pointer's buttons left to the pointer's line", () => {
    expect(groupKeys(KEYS.keys)).toEqual([{ action: "move_x", names: ["A", "D", "Left", "Right"] }]);
  });

  it("says a project file was opened last only when the list shows a choice was kept", () => {
    // game.toml leads by itself: nothing says it was chosen.
    expect(knownChosen(["game.toml", "game3d.toml"])).toBe(false);
    // Another file leads only once it was opened in game.toml's place.
    expect(knownChosen(["game3d.toml", "game.toml"])).toBe(true);
    // With no game.toml the first by name leads: no choice is shown either.
    expect(knownChosen(["a.toml", "b.toml"])).toBe(false);
  });
});
