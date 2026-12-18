import { beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
const door = vi.hoisted(() => ({ calls: [] as string[], failure: null as string | null, generation: 1 }));
vi.mock("@/platform/ipc", () => ({
  call: (answer: unknown) => answer,
  commands: {
    engineRunFile: async (path: string, mode: string) => {
      door.calls.push(`${mode}:${path}`);
      if (door.failure) throw { message: door.failure };
      return JSON.stringify({ steps: 90, rate: 60, inputs: [], projects: ["speed.toml"], frame: { step: 0 } });
    },
  },
}));
vi.mock("./store", () => {
  const useStudio = create(() => ({
    project: "/game/game.toml",
    phase: "ready",
    step: 17,
    playing: false,
    seeking: false,
  }));
  return {
    useStudio,
    game: {
      inOrder: (f: () => Promise<void>) => f(),
      generation: () => door.generation,
      set: useStudio.setState,
      notPlaying: { playing: false },
      fine: {},
      showFrame: () => door.calls.push("frame"),
      readPause: async () => {},
    },
    play: async () => {
      door.calls.push("play");
      useStudio.setState({ playing: true });
    },
    refreshGame: async () => {},
    setKeyboard: () => door.calls.push("release keys"),
  };
});
vi.mock("./record", () => ({ useRecord: create(() => ({ phase: "idle", name: "" })) }));
vi.mock("./loop", () => ({ useLoop: create(() => ({ on: true, engaged: true })) }));
vi.mock("./gameTest", () => ({ useGameTest: create(() => ({ picked: null })) }));
vi.mock("./dock", () => ({ useDock: create(() => ({ panel: null })) }));
vi.mock("./viewer", () => ({ closeViewer: () => door.calls.push("close") }));
vi.mock("./library", () => ({ useLibrary: create(() => ({ files: [] })) }));
vi.mock("./layout", () => ({ setStudioLayout: () => door.calls.push("stage") }));
vi.mock("./input", () => ({
  readInput: async () => {
    door.calls.push("input");
  },
}));
import { inputSummary, keepRunFile, playRunFile, showRunTests, useRunPlayback } from "./runFile";
import { useRecord } from "./record";
import { useStudio } from "./store";
import { useGameTest } from "./gameTest";

beforeEach(() => {
  door.calls = [];
  door.failure = null;
  useRecord.setState({ phase: "idle" });
  useStudio.setState({ project: "/game/game.toml", phase: "ready", seeking: false, step: 17 });
});
describe("saved run playback", () => {
  it("loads at zero, fills Input, shows the stage, then uses the existing player", async () => {
    await playRunFile("tests/speed.run");
    expect(door.calls).toEqual(["release keys", "play:tests/speed.run", "frame", "input", "close", "stage", "play"]);
    expect(useStudio.getState().step).toBe(0);
    expect(useRunPlayback.getState().steps).toBe(90);
  });
  it.each(["recording", "naming", "saving"] as const)("does not play or keep a file while %s", async (phase) => {
    useRecord.setState({ phase });
    await playRunFile("tests/speed.run");
    await keepRunFile("tests/speed.run");
    expect(door.calls).toEqual([]);
  });
  it("keeps a refusal in the engine's words and does not start the player", async () => {
    door.failure = "E0413: the game has no input action jump";
    await playRunFile("tests/speed.run");
    expect(useRunPlayback.getState().failure).toBe(door.failure);
    expect(door.calls).toEqual(["release keys", "play:tests/speed.run"]);
  });
  it("keeps an orphan for the existing naming and save flow, under a fresh suggested name", async () => {
    await keepRunFile("tests/speed.run");
    expect(useRecord.getState()).toMatchObject({ phase: "naming", name: "speed", steps: 90 });
    expect(door.calls).toEqual(["keep:tests/speed.run", "close", "stage"]);
  });
  it("selects the real owning project in Tests without toggling the selection off", async () => {
    await showRunTests("tests/speed.run");
    await showRunTests("tests/speed.run");
    expect(useGameTest.getState().picked).toBe("speed.toml");
    // The panel is under the game: the file gives way to it.
    expect(door.calls.slice(-2)).toEqual(["close", "stage"]);
  });
  it("counts an action's holds, a change of value with no rest between being one hold, and tells players apart", () => {
    expect(
      inputSummary(
        [
          { player: 0, action: "move", value: 1, from: 0, to: 3 },
          { player: 0, action: "move", value: -1, from: 3, to: 5 },
          { player: 0, action: "move", value: 1, from: 7, to: null },
          { player: 1, action: "jump", value: 1, from: 2, to: 5 },
        ],
        10,
      ),
    ).toEqual([
      { player: 0, action: "move", holds: 2, steps: 8 },
      { player: 1, action: "jump", holds: 1, steps: 3 },
    ]);
  });
  it("forgets the run once the game is played on past its end, and keeps it while its tape is gone along", async () => {
    await playRunFile("tests/speed.run");
    useStudio.setState({ step: 90, playing: false });
    expect(useRunPlayback.getState().path).toBe("tests/speed.run");
    useStudio.setState({ seeking: true, step: 30 });
    useStudio.setState({ seeking: false });
    expect(useRunPlayback.getState().path).toBe("tests/speed.run");
    useStudio.setState({ step: 96 });
    expect(useRunPlayback.getState().path).toBeNull();
  });
});
