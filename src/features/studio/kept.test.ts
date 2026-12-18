import { afterEach, describe, expect, it } from "vitest";
import { forgetNewRun, newRunSaid, noteKept, reached, savedAt, tested, useKept, useNewRun } from "./kept";

afterEach(() => {
  forgetNewRun();
  useKept.setState({ step: null, to: null, keyframes: null });
});

describe("the run kept past the moment on screen", () => {
  it("is as far as the last picture said, or nothing", () => {
    noteKept({ step: 600, keptTo: 2000, keyframes: [600, 1200] });
    expect(useKept.getState()).toEqual({ step: 600, to: 2000, keyframes: [600, 1200] });
    // A plain picture says nothing of the kept run.
    noteKept({ step: 600, keptTo: null });
    expect(useKept.getState().to).toBe(2000);
    noteKept({ step: 601, keptTo: null, keyframes: [600] });
    expect(useKept.getState().to).toBeNull();
  });

  it("keeps the list of kept moments a playing game's every picture says again, and changes nothing for a picture with no run kept past it", () => {
    noteKept({ step: 1, keptTo: null, keyframes: [600, 1200] });
    const list = useKept.getState().keyframes;
    let changes = 0;
    const off = useKept.subscribe(() => changes++);
    noteKept({ step: 1, keptTo: null, keyframes: [600, 1200] });
    expect(changes).toBe(0);
    // A playing game's next pictures, with no run kept past them: nothing here changes.
    for (let step = 2; step < 32; step++) noteKept({ step, keptTo: null, keyframes: [600, 1200] });
    expect(changes).toBe(0);
    expect(useKept.getState().keyframes).toBe(list);
    // Played along a kept run, each picture's step is said beside the run's end.
    noteKept({ step: 40, keptTo: 3000, keyframes: [600, 1200] });
    noteKept({ step: 41, keptTo: 3000, keyframes: [600, 1200] });
    expect(changes).toBe(2);
    noteKept({ step: 3, keptTo: null, keyframes: [600, 1200, 1800] });
    expect(useKept.getState().keyframes).toEqual([600, 1200, 1800]);
    off();
  });
});

describe("a script saved while back in a kept run", () => {
  it("makes the run a new one from that step, which grows as it is played", () => {
    savedAt(1800, "hero.luau", 3600, true);
    expect(useNewRun.getState().run).toEqual({
      from: 1800,
      script: "hero.luau",
      furthest: 1800,
      tested: false,
      passedBefore: true,
    });
    reached(2160);
    reached(2000);
    expect(useNewRun.getState().run?.furthest).toBe(2160);
    tested();
    expect(useNewRun.getState().run?.tested).toBe(true);
  });

  it("is nothing new when saved at the end of what was played", () => {
    savedAt(1800, "hero.luau", 1800);
    savedAt(1800, "hero.luau", null);
    expect(useNewRun.getState().run).toBeNull();
  });

  it("says, of the moment on screen, that the run is new from the save, or before it as recorded", () => {
    const run = { from: 1800, script: "hero.luau", furthest: 2160, tested: false, passedBefore: true };
    expect(newRunSaid(run, 2160)).toEqual({ kind: "new", from: 1800 });
    expect(newRunSaid(run, 1800)).toEqual({ kind: "new", from: 1800 });
    expect(newRunSaid(run, 900)).toEqual({ kind: "before", at: 900 });
  });
});
