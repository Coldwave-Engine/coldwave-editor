import { afterEach, beforeEach, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({ back: vi.fn(), generation: 0, queue: Promise.resolve() }));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/ipc", () => ({
  commands: { engineComeBack: engine.back, engineProfile: () => Promise.resolve(null) },
  call: (answer: unknown) => answer,
  isTauri: () => false,
}));
vi.mock("./loop", () => ({ forgetKeysLine: vi.fn() }));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  const useStudio = create(() => ({
    phase: "ready",
    project: "/games/one/game.toml",
    step: 0,
    seeking: false,
    problem: null,
  }));
  return {
    useStudio,
    capture: vi.fn(),
    refreshGame: vi.fn(),
    refreshEntities: vi.fn(),
    refreshSelection: vi.fn(),
    pause: vi.fn(),
    game: {
      generation: () => engine.generation,
      set: useStudio.setState,
      fine: { problem: null },
      notPlaying: { playing: false },
      inOrder: (run: () => Promise<void>) => (engine.queue = engine.queue.then(run, run)),
      showFrame: vi.fn(),
      readPause: vi.fn(),
      fail: vi.fn(),
    },
  };
});
import { comeBack, useWinding, useWindingNote } from "./scrub";
import { capture, game, useStudio } from "./store";
import { act, cleanup, renderHook } from "@testing-library/react";

beforeEach(() => {
  vi.resetAllMocks();
  engine.queue = Promise.resolve();
  useStudio.setState({ phase: "ready", project: "/games/one/game.toml", step: 0, seeking: false, problem: null });
  useWinding.setState({ changed: false, slow: false });
});
afterEach(cleanup);

it("keeps a late return calm, then shows only the moment the engine answered", async () => {
  let answer!: (frame: unknown) => void;
  engine.back.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const note = renderHook(useWindingNote);
  let returning!: Promise<void>;
  await act(async () => {
    returning = comeBack();
  });
  expect(note.result.current?.words).toBe("Opening the saved moment…");
  expect(useStudio.getState()).toMatchObject({ phase: "ready", step: 0, seeking: true, problem: null });
  await act(async () => {
    answer({ step: 384 });
    await returning;
  });
  expect(useStudio.getState()).toMatchObject({ step: 384, seeking: false, problem: null });
  expect(note.result.current).toBeNull();
});

it("a refused return is not a stopped script and a second try can succeed", async () => {
  engine.back.mockRejectedValueOnce(new Error("engine_come_back is not stubbed"));
  const note = renderHook(useWindingNote);
  await act(async () => {
    await comeBack();
  });
  expect(game.fail).not.toHaveBeenCalled();
  expect(note.result.current?.words).toBe("The saved moment could not be opened. You can play from here.");
  engine.back.mockResolvedValueOnce({ step: 80 });
  await act(async () => {
    await comeBack();
  });
  expect(useStudio.getState()).toMatchObject({ step: 80, seeking: false });
  expect(note.result.current).toBeNull();
});

it("a changed game opens at the start", async () => {
  engine.back.mockResolvedValueOnce(null);
  await comeBack();
  expect(capture).toHaveBeenCalledOnce();
  expect(useWinding.getState().changed).toBe(true);
  expect(useStudio.getState().seeking).toBe(false);
});

it("leaving a game whose return never answers releases the old wait", async () => {
  let answer!: (frame: unknown) => void;
  engine.back.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const returning = comeBack();
  await Promise.resolve();
  engine.generation++;
  useStudio.setState({ project: null, phase: "none", seeking: false });
  await returning;
  useStudio.setState({ project: "/games/two/game.toml", phase: "ready", step: 0 });
  engine.back.mockResolvedValueOnce({ step: 20 });
  await comeBack();
  answer({ step: 999 });
  await Promise.resolve();
  expect(useStudio.getState().step).toBe(20);
});
