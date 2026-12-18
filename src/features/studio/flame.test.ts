/**
 * The flame graph and the profiler's second slice, against answers recorded from the engine
 * (r342, branch profiler) on Embers: the work and time trees laid out as an icicle, a comparison
 * with the steps before, a spike's longest spans, the busy machine's sentence, and why a frame
 * says nothing.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import recorded from "../../../e2e/fixtures/studio/profile-embers-r342.json";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: vi.fn() }));
const read = vi.fn<(method: string, params: string) => Promise<string>>();
vi.mock("@/platform/ipc", () => ({
  call: (p: Promise<string>) => p,
  commands: { engineRead: (method: string, params: string) => read(method, params) },
}));

import { changeOf, flameOf, icicle, readFlame, stretchesFor, useFlame } from "./flame";
import { busyOf, readFrameProfile, spikesOf, summaryOf, useFrameProfile } from "./frameProfile";

const said = (answer: unknown) => JSON.stringify(answer);

afterEach(() => {
  read.mockReset();
  useFlame.setState({ engine: "unknown", flame: null, problem: null, comparing: false, picked: null });
});

describe("the flame graph", () => {
  it("reads both trees, a work node by the line its function begins on, a time node by where it was", () => {
    const flame = flameOf(said(recorded["profile.flame"]))!;
    expect(flame).toMatchObject({ from: 600, to: 900, steps: 301, against: null });
    expect(flame.work[0]).toMatchObject({ name: "main.luau:216", place: "main.luau:216", parent: null, was: null });
    expect(flame.work[0]!.lines[0]).toEqual({ at: "main.luau:228", own: 27 });
    const step = flame.time.find((n) => n.name === "step()")!;
    expect(step.place).toBe("main.luau:216");
    // A part of the engine has no line to open.
    expect(flame.time.find((n) => n.name === "sky.slice")!.place).toBeNull();
    expect(flame.text).toMatch(/^301 steps\. Most script work a step/);
  });

  it("lays the time tree out from its roots, each as wide as its share, children under their parent", () => {
    const flame = flameOf(said(recorded["profile.flame"]))!;
    const placed = icicle(flame.time);
    const roots = placed.filter((p) => p.depth === 0);
    // The engine's roots: the step, building the frame, the sky, the submit; the widest first.
    expect(roots[0]!.node.name).toBe("sky.slice");
    expect(roots.reduce((sum, p) => sum + p.width, 0)).toBeCloseTo(1, 6);
    const physics = placed.find((p) => p.node.name === "physics")!;
    const inside = placed.filter((p) => p.node.parent === physics.index);
    expect(inside.every((p) => p.depth === physics.depth + 1 && p.x >= physics.x - 1e-9)).toBe(true);
    expect(inside.reduce((sum, p) => sum + p.width, 0)).toBeLessThanOrEqual(physics.width + 1e-9);
    // Deeper than asked is left out.
    expect(icicle(flame.time, 1).every((p) => p.depth === 0)).toBe(true);
  });

  it("says what each node did against the steps before: more, less, the same, or new", () => {
    const flame = flameOf(said(recorded["profile.flame against"]))!;
    expect(flame.against).toEqual({ from: 600, to: 749, steps: 150 });
    const byName = (name: string) => flame.work.find((n) => n.name === name)!;
    expect(changeOf(byName("main.luau:43"))).toBe("more");
    expect(changeOf(byName("main.luau:84"))).toBe("new");
    expect(changeOf(byName("main.luau:74"))).toBe("same");
    expect(changeOf(flameOf(said(recorded["profile.flame"]))!.work[0]!)).toBeNull();
  });

  it("asks for the last 300 steps up to the one on the rail, against as many before them", async () => {
    expect(stretchesFor(900)).toEqual({ from: 601, to: 900, before: { from: 301, to: 600 } });
    expect(stretchesFor(120)).toEqual({ from: 1, to: 120, before: null });
    read.mockResolvedValue(said(recorded["profile.flame against"]));
    useFlame.setState({ comparing: true });
    await readFlame(900);
    expect(JSON.parse(read.mock.calls[0]![1])).toEqual({ from: 601, to: 900, against: { from: 301, to: 600 } });
    expect(useFlame.getState().engine).toBe("answers");
  });

  it("says an engine with no flame graph is older", async () => {
    read.mockRejectedValue(new Error("E0412: unknown method profile.flame"));
    await readFlame(900);
    expect(useFlame.getState()).toMatchObject({ engine: "older", flame: null });
  });
});

describe("the profiler's second slice", () => {
  it("takes the busy machine's sentence out of the summary and keeps the load it was measured under", () => {
    const summary = summaryOf(said(recorded["profile.summary"]))!;
    expect(summary.load).toEqual({ average: 24.27, cores: 14 });
    expect(summary.busy).toBe(
      "The machine is busy (load 24.3 on 14 processors): a slow step may be the machine's, not the game's.",
    );
    expect(summary.text).not.toContain("The machine is busy");
    expect(summary.text).toMatch(/^Frames 602–1201 \(600\): median 1\.33 ms/);
    expect(busyOf("Frames 1–2. All quiet.")).toEqual({ busy: null, rest: "Frames 1–2. All quiet." });
  });

  it("gives each spike its longest spans and passes with their medians", () => {
    const [worst] = spikesOf(said(recorded["profile.spikes"]));
    expect(worst).toMatchObject({ frame: 1019, step: 763, cause: "game_work" });
    expect(worst!.spans[0]).toEqual({ name: "sky.slice", ms: 439.183, medianMs: 150.449, at: null });
    expect(worst!.passes.map((p) => p.name)).toEqual(["shadow.spot", "sky", "ao_seen"]);
  });

  it("keeps why a frame says nothing, in the engine's words", async () => {
    const empty = { from: 0, to: 0, frames: 0, text: "No frame has ended yet: there is nothing to sum up.", top: [] };
    read.mockImplementation((method) =>
      method === "profile.summary"
        ? Promise.resolve(said(empty))
        : method === "profile.frame"
          ? Promise.resolve(said(recorded["profile.frame (none yet)"]))
          : Promise.resolve(said({})),
    );
    await readFrameProfile();
    expect(useFrameProfile.getState().profile!.why).toBe("no frame has ended yet: nothing has been asked or played");
  });
});
