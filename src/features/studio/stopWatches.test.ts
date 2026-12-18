import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  asked: [] as { text: string; frame: number }[],
  /** What each text gives; a string starting with E is a refusal. */
  gives: {} as Record<string, string>,
}));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/ipc", () => ({
  commands: {
    engineDebugEvaluate: (text: string, frame: number) => {
      engine.asked.push({ text, frame });
      const gives = engine.gives[text] ?? "nil";
      if (gives.startsWith("E")) return Promise.reject(new Error(gives));
      return Promise.resolve({
        value: { name: text, kind: "number", value: gives, reference: null },
        thing: null,
        note: null,
      });
    },
  },
  isTauri: () => true,
  call: <T>(result: Promise<T>) => result,
}));

import { usePause, type Pause } from "./pause";
import { resetStudio, useStudio } from "./store";
import { addWatch, installPauseWatches, removeWatch, usePauseWatches } from "./stopWatches";

const stop = (line: number, frame = 0): Pause => ({
  reason: "breakpoint",
  error: null,
  code: null,
  frames: [{ name: "walk", file: "/g/demo.luau", script: "demo.luau", line }],
  frame,
  values: [],
  waiting: [],
  step: 80,
  entity: null,
});
let off: () => void;

beforeEach(() => {
  resetStudio();
  useStudio.setState({ phase: "ready", project: "/g/game.toml" });
  usePauseWatches.setState({ texts: [], answers: {}, note: null });
  Object.assign(engine, { asked: [], gives: { "x + 1": "3", y: "E0444: unknown global y" } });
  off = installPauseWatches();
  usePause.setState({ pause: stop(2) });
});

afterEach(() => off());

describe("watches at a stop", () => {
  it("asks a new watch where the script stands, and says the engine's words when it fails", async () => {
    await addWatch("x + 1");
    await addWatch("y");
    await addWatch("x + 1");
    expect(usePauseWatches.getState().texts).toEqual(["x + 1", "y"]);
    expect(usePauseWatches.getState().answers).toMatchObject({
      "x + 1": { value: "3", error: null },
      y: { error: "E0444: unknown global y" },
    });
  });

  it("asks every watch again at the next stop and in the function shown, and lets one go", async () => {
    await addWatch("x + 1");
    engine.asked = [];
    engine.gives["x + 1"] = "4";
    usePause.setState({ pause: stop(3) });
    await vi.waitFor(() => expect(usePauseWatches.getState().answers["x + 1"]?.value).toBe("4"));
    usePause.setState({ pause: { ...usePause.getState().pause!, frame: 1 } });
    await vi.waitFor(() => expect(engine.asked.at(-1)).toEqual({ text: "x + 1", frame: 1 }));
    removeWatch("x + 1");
    expect(usePauseWatches.getState()).toMatchObject({ texts: [], answers: {} });
  });

  it("keeps the watches when the script goes on, and lets them go with another game", async () => {
    await addWatch("x + 1");
    usePause.setState({ pause: null });
    expect(usePauseWatches.getState()).toMatchObject({ texts: ["x + 1"], answers: {} });
    useStudio.setState({ project: "/other/game.toml" });
    expect(usePauseWatches.getState().texts).toEqual([]);
  });
});
