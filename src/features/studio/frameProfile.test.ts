/**
 * The Frames view's model against the engine's own answers: the profiler's (r341, recorded on a
 * copy of Embers) and the pinned r336's, which has no profiler.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import recorded from "../../../e2e/fixtures/studio/profile-embers-r341.json";
import profiled from "../../../e2e/fixtures/studio/profile-r401.json";

const read = vi.fn<(method: string, params: string) => Promise<string>>();
vi.mock("@/platform/ipc", () => ({
  call: (p: Promise<string>) => p,
  commands: { engineRead: (method: string, params: string) => read(method, params) },
}));

import {
  countersOf,
  passTimesOf,
  readFrameProfile,
  spikesOf,
  stretchSize,
  stretches,
  stretchOf,
  summaryOf,
  useFrameProfile,
} from "./frameProfile";

const r341 = recorded.r341;
const said = (v: unknown) => JSON.stringify(v);

afterEach(() => {
  read.mockReset();
  useFrameProfile.setState({ engine: "unknown", profile: null, problem: null, picked: null });
});

describe("the profiler's answers, as the Frames view reads them", () => {
  it("reads the summary: its sentences, what bounds the frame, and the processor's and the card's parts", () => {
    const summary = summaryOf(said(r341["profile.summary"]))!;
    expect(summary.text).toMatch(/^Frames 5–604 \(600\): median 11\.5 ms/);
    expect(summary).toMatchObject({ from: 5, to: 604, frames: 600, bound: "cpu", spikes: 3, gpuUnavailable: null });
    expect(summary.cpuMs).toBeCloseTo(11.5, 0);
    expect(summary.gpuMs).toBeGreaterThan(0);
    expect(summary.presentMs).toBeNull();
    expect(summary.periodMs).toBeCloseTo(16.67, 1);
  });

  it("says nothing of frames before one has ended, and is no summary for an engine's error", () => {
    expect(summaryOf(said(r341.empty["profile.summary"]))).toMatchObject({ frames: 0, bound: null, medianMs: null });
    expect(summaryOf("{}")).toBeNull();
    expect(summaryOf("not json")).toBeNull();
  });

  it("gives each spike the step its frame drew, else the last step it ran", () => {
    const spikes = spikesOf(said(r341["profile.spikes"]));
    expect(spikes.map((s) => [s.frame, s.step, s.cause])).toEqual([
      [76, 636, "game_work"],
      [603, 900, "game_work"],
      [278, 737, "game_work"],
    ]);
    expect(spikes[0]!.why).toMatch(/The game did more/);
    expect(spikesOf(said(r341.empty["profile.spikes"]))).toEqual([]);
  });

  it("reads a stretch of frames with the card's median, and none from an engine that does not time the card", () => {
    const stretch = stretchOf(said(r341.buckets[0]))!;
    expect(stretch).toMatchObject({ from: 10, to: 21, missed: 0 });
    expect(stretch.maxMs).toBeGreaterThanOrEqual(stretch.medianMs);
    expect(stretch.gpuMs).toBeGreaterThan(0);
    expect(stretchOf(said(recorded.r336["profile.frames"]))!.gpuMs).toBeNull();
  });

  it("times each pass on the card in the order the passes run, and leaves the time out where none is given", () => {
    const passes = passTimesOf(said(r341["render.passes"]), said(r341["profile.frames"]));
    expect(passes.map((p) => p.name)).toEqual(r341["render.passes"].passes.map((p) => p.name));
    expect(passes.every((p) => p.gpuMs !== null && p.draws !== null)).toBe(true);
    expect(passes.find((p) => p.name === "ao_seen")!.draws).toBe(24);
    const older = passTimesOf(said(recorded.r336["render.passes"]), said(recorded.r336["profile.frames"]));
    expect(older.length).toBeGreaterThan(0);
    expect(older.every((p) => p.gpuMs === null)).toBe(true);
  });

  it("counts the last picture's work, the card's bytes together, and no light left out that the engine did not count", () => {
    expect(countersOf(said(r341["profile.frame"]))).toEqual({
      draws: 81,
      triangles: 23676,
      lightsUsed: 18,
      lightsLeftOut: null,
      gpuBytes: 2554804 + 239824 + 18985088,
    });
    expect(countersOf(said(recorded.r336["profile.frame"]))).toMatchObject({
      draws: 81,
      triangles: null,
      gpuBytes: null,
    });
  });

  it("cuts the frames kept at whole multiples of the stretch, covering them once", () => {
    expect(stretchSize(600)).toBe(15);
    expect(stretchSize(120)).toBe(15);
    const cut = stretches(7, 606, 15);
    expect(cut).toHaveLength(41);
    expect(cut.slice(0, 2)).toEqual([
      [7, 14],
      [15, 29],
    ]);
    expect(cut.at(-1)).toEqual([600, 606]);
    for (let i = 1; i < cut.length; i++) expect(cut[i]![0]).toBe(cut[i - 1]![1] + 1);
    expect(stretches(5, 4, 15)).toEqual([]);
  });
});

describe("reading the frames from the engine", () => {
  it("says an engine with no profiler is older, as the pinned engine answers", async () => {
    read.mockImplementation((method) =>
      method === "profile.summary"
        ? Promise.reject(new Error(recorded.r336["profile.summary"]))
        : Promise.resolve("{}"),
    );
    await readFrameProfile();
    expect(useFrameProfile.getState()).toMatchObject({ engine: "older", profile: null });
  });

  it("reads the summary, the spikes, the passes, the counts and a strip of stretches", async () => {
    read.mockImplementation((method, params) => {
      const asked = JSON.parse(params) as { from?: number };
      if (method === "profile.frames" && asked.from !== undefined) {
        const near = r341.buckets.reduce((a, b) =>
          Math.abs(b.from - asked.from!) < Math.abs(a.from - asked.from!) ? b : a,
        );
        return Promise.resolve(said(near));
      }
      if (method === "profile.flame") return Promise.reject(new Error("E0412: there is no command"));
      const answer = (r341 as Record<string, unknown>)[method];
      return Promise.resolve(said(answer));
    });
    await readFrameProfile();
    const { engine, profile } = useFrameProfile.getState();
    expect(engine).toBe("answers");
    expect(profile!.stretches).toHaveLength(41);
    expect(profile!.spikes).toHaveLength(3);
    expect(profile!.passes).toHaveLength(9);
    expect(profile!.counters.draws).toBe(81);
    expect(profile!.why).toBeNull();
    const asked = read.mock.calls.filter(([m]) => m === "profile.frames").map(([, p]) => JSON.parse(p) as object);
    expect(asked[0]).toEqual({});
    expect(asked[1]).toEqual({ from: 7, to: 14 });

    // Two seconds later the window has moved 30 frames on: only the stretches not read whole are asked.
    const later = { ...(r341["profile.frames"] as object), from: 37, to: 636 };
    const plain = read.getMockImplementation()!;
    read.mockClear();
    read.mockImplementation((method, params) =>
      method === "profile.frames" && params === "{}" ? Promise.resolve(said(later)) : plain(method, params),
    );
    await readFrameProfile();
    const again = read.mock.calls
      .filter(([m, p]) => m === "profile.frames" && p !== "{}")
      .map(([, p]) => JSON.parse(p));
    expect(again).toEqual([
      { from: 37, to: 44 },
      { from: 600, to: 614 },
      { from: 615, to: 629 },
      { from: 630, to: 636 },
    ]);
    expect(useFrameProfile.getState().profile!.stretches).toHaveLength(41);
  });
});

describe("the summary of the profiler's first pass", () => {
  const r401 = profiled as unknown as Record<"flat" | "depth", Record<string, Record<string, unknown>>>;

  it("says no window and nothing of overlapping passes from r401, which says neither", () => {
    const summary = summaryOf(JSON.stringify(r401.flat["profile.summary"]))!;
    expect(summary.window).toBeNull();
    expect(summary.gpuOverlapped).toBeNull();
  });

  it("reads the window, overlapping passes and a frame held by the display, as the profiler's first pass says them", () => {
    const summary = summaryOf(
      JSON.stringify({
        ...r401.flat["profile.summary"],
        bound: "vsync",
        gpu_overlapped: true,
        window: { pixels: [1920, 1080], points: [960, 540], scale: 2, vsync: true },
      }),
    )!;
    expect(summary.bound).toBe("present");
    expect(summary.gpuOverlapped).toBe(true);
    expect(summary.window).toEqual({ pixels: [1920, 1080], points: [960, 540], scale: 2, vsync: true });
  });

  it("leaves out a window it is not told whole", () => {
    const summary = summaryOf(JSON.stringify({ ...r401.flat["profile.summary"], window: { pixels: [1920, 1080] } }))!;
    expect(summary.window).toBeNull();
  });
});
