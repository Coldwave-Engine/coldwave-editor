import { afterEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  calls: [] as string[],
  steps: 540,
  refuse: null as string | null,
  saved: null as { name: string; shots: number[] } | null,
  state: { phase: "ready", step: 0 },
}));

vi.mock("@/platform/ipc", () => ({
  commands: {
    engineKeepRun: () => {
      engine.calls.push("keep");
      return engine.refuse ? Promise.reject(new Error(engine.refuse)) : Promise.resolve(engine.steps);
    },
    engineSaveTest: (name: string, shots: number[]) => {
      engine.calls.push("save");
      engine.saved = { name, shots };
      return engine.refuse
        ? Promise.reject(new Error(engine.refuse))
        : Promise.resolve({ passed: true, runs: 4, failed: 0, run: "game.toml", own: true, line: "", said: "" });
    },
    engineDropRun: () => {
      engine.calls.push("drop");
      return Promise.resolve(null);
    },
  },
  call: <T>(result: Promise<T>) => result,
}));
vi.mock("./frames", () => ({ shownCanvas: () => null }));
vi.mock("./gameTest", () => ({ testedNow: () => engine.calls.push("tested") }));
vi.mock("./store", () => ({
  useStudio: { getState: () => engine.state },
  resetGame: async () => {
    engine.calls.push("reset");
    engine.state.step = 0;
  },
  play: async () => void engine.calls.push("play"),
  pause: async () => void engine.calls.push("pause"),
  setKeyboard: (on: boolean) => void engine.calls.push(on ? "keys" : "no keys"),
}));
vi.mock("./model", () => ({ errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }));

import {
  addShot,
  dropRun,
  freshName,
  nameTest,
  resetRecord,
  saveTest,
  shotSteps,
  testName,
  toggleRecording,
  useRecord,
} from "./record";

afterEach(() => {
  resetRecord();
  engine.calls = [];
  engine.refuse = null;
  engine.saved = null;
  engine.state = { phase: "ready", step: 0 };
});

describe("a test's name and shots", () => {
  it("writes a name as a file can have it", () => {
    expect(testName(" Bridge Coins! ")).toBe("bridge_coins");
    expect(testName("jump-2")).toBe("jump-2");
    expect(testName("   ")).toBe("");
  });

  it("offers the first free name", () => {
    expect(freshName([])).toBe("run_1");
    expect(freshName(["run_1", "run_2"])).toBe("run_3");
  });

  it("keeps each moment once, inside the run, in order; the end is the test's anyway", () => {
    const shots = [330, 222, 222, 0, 540, 600].map((step) => ({ step, png: null }));
    expect(shotSteps(shots, 540)).toEqual([222, 330]);
  });
});

describe("recording a run and naming it as a test", () => {
  it("starts the game again from step 0 with the keys the person's, and stops into a name", async () => {
    await toggleRecording();
    expect(useRecord.getState().phase).toBe("recording");
    expect(engine.calls).toEqual(["reset", "keys", "play"]);
    await toggleRecording();
    expect(engine.calls.slice(3)).toEqual(["pause", "keep"]);
    expect(useRecord.getState()).toMatchObject({ phase: "naming", steps: 540, name: "run_1" });
  });

  it("keeps a picture of the moment on the rail, inside the run only", async () => {
    await toggleRecording();
    await toggleRecording();
    engine.state.step = 222;
    addShot();
    addShot();
    engine.state.step = 540;
    addShot();
    expect(useRecord.getState().shots.map((s) => s.step)).toEqual([222]);
  });

  it("saves under the name as written, with the shots picked, and says what was done", async () => {
    await toggleRecording();
    await toggleRecording();
    engine.state.step = 330;
    addShot();
    nameTest("Bridge coins");
    await saveTest();
    expect(engine.saved).toEqual({ name: "bridge_coins", shots: [330] });
    expect(engine.calls.at(-1)).toBe("tested");
    expect(useRecord.getState()).toMatchObject({
      phase: "idle",
      done: { saved: "bridge_coins", steps: 540, shots: 2, passed: true },
    });
  });

  it("stays open with the door's words when it cannot save", async () => {
    await toggleRecording();
    await toggleRecording();
    engine.refuse = "There is a test named run_1 already.";
    await saveTest();
    expect(useRecord.getState()).toMatchObject({ phase: "naming", failure: "There is a test named run_1 already." });
    nameTest("   ");
    await saveTest();
    expect(useRecord.getState().failure).toBe("A test needs a name.");
  });

  it("says why a run cannot be kept, and keeps nothing", async () => {
    await toggleRecording();
    engine.refuse = "This run has a change made by hand at step 12.";
    await toggleRecording();
    expect(useRecord.getState()).toMatchObject({
      phase: "idle",
      failure: "This run has a change made by hand at step 12.",
    });
  });

  it("throws a run away", async () => {
    await toggleRecording();
    await toggleRecording();
    await dropRun();
    expect(engine.calls.at(-1)).toBe("drop");
    expect(useRecord.getState()).toMatchObject({ phase: "idle", done: { saved: null } });
  });
});
