import { describe, expect, it } from "vitest";
import { useKept, useNewRun } from "./kept";
import { installRunReset } from "./runReset";
import { useSpan } from "./span";
import { useStudio } from "./store";

describe("a game's run is its own", () => {
  it("forgets the last game's run when another game opens", () => {
    const off = installRunReset();
    useStudio.setState({ project: "/games/first/game.toml" });
    // The first game was gone back in: 12,326 steps kept past its start, and a stretch shown.
    useKept.setState({ step: 0, to: 12_326, keyframes: [0, 600] });
    useNewRun.setState({ run: { from: 10, script: "a.luau", furthest: 20, tested: false, passedBefore: true } });
    useSpan.setState({ kept: { from: 0, to: 12_326 } });
    useStudio.setState({ project: "/games/second/game.toml" });
    expect(useKept.getState()).toEqual({ step: null, to: null, keyframes: null });
    expect(useNewRun.getState().run).toBeNull();
    expect(useSpan.getState().kept).toBeNull();
    off();
  });

  it("keeps the run while the same game goes on", () => {
    const off = installRunReset();
    useStudio.setState({ project: "/games/first/game.toml" });
    useKept.setState({ step: 0, to: 600, keyframes: [0] });
    useStudio.setState({ step: 40 });
    expect(useKept.getState().to).toBe(600);
    off();
  });
});
