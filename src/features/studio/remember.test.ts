import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kept = vi.hoisted(() => [] as string[]);
vi.mock("@/platform/gamePictures", () => ({ keepGamePicture: (root: string) => kept.push(root) }));
vi.mock("./frames", () => ({ shownCanvas: () => document.createElement("canvas") }));

import { gameFolder, installPictureKeeping, KEEP_EVERY_MS, notes } from "./remember";
import { useGameTest } from "./gameTest";
import type { EngineTest } from "@/bindings";
import { useStudio } from "./store";

let off: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  kept.length = 0;
  useStudio.setState({ project: "/games/cinder/game.toml", phase: "ready", playing: false, step: 0 });
  off = installPictureKeeping();
});
afterEach(() => {
  off();
  vi.useRealTimers();
});

describe("the picture a game is remembered by", () => {
  it("names a game by its folder", () => {
    expect(gameFolder("/games/cinder/game.toml")).toBe("/games/cinder");
    expect(gameFolder("C:\\games\\cinder\\game.toml")).toBe("C:\\games\\cinder");
  });

  it("is kept when a playing game pauses and when a paused one moves, once things settle", () => {
    useStudio.setState({ playing: true });
    vi.advanceTimersByTime(1000);
    expect(kept).toEqual([]);
    useStudio.setState({ playing: false, step: 120 });
    useStudio.setState({ step: 121 });
    vi.advanceTimersByTime(1000);
    expect(kept).toEqual(["/games/cinder"]);
  });

  it("is kept now and then while the game plays, and not for a game that is not running", () => {
    useStudio.setState({ playing: true });
    vi.advanceTimersByTime(KEEP_EVERY_MS * 2 + 10);
    expect(kept).toHaveLength(2);
    useStudio.setState({ playing: false, phase: "stopped" });
    vi.advanceTimersByTime(KEEP_EVERY_MS);
    expect(kept).toHaveLength(2);
  });

  it("keeps a game with no recorded run as one whose test played nothing, not as one that passes", () => {
    const none = { run: "game.toml", passed: true, line: "", noReplay: true };
    const result = { passed: true, runs: 1, failed: 0, noReplay: 1, run: "game.toml", own: true, line: "", said: "" };
    useGameTest.setState({ result: { ...result, step: null, problem: null, each: [none] } as EngineTest });
    expect(notes().test).toMatchObject({ runs: 1, failed: 0, noReplay: 1, own: false });
    // A recorded run is the test, as before.
    const played = { run: "game.toml", passed: true, line: "600 steps", noReplay: false };
    useGameTest.setState({
      result: { ...result, noReplay: 0, line: "600 steps", step: null, problem: null, each: [played] } as EngineTest,
    });
    expect(notes().test).toMatchObject({ runs: 1, noReplay: 0, own: true });
    useGameTest.setState({ result: null });
  });
});
