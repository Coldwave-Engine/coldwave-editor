/**
 * The Profiler's model against the answers of engine r414, the pin when they were taken
 * (recorded on copies of the first-2d and lamp-3d games by scripts/record_profile_r401.py): r414 says whether the card's
 * passes overlapped and keeps 3,600 frames where the engines before kept 600.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import profiled from "../../../e2e/fixtures/studio/profile-r414.json";

const read = vi.fn<(method: string, params: string) => Promise<string>>();
vi.mock("@/platform/ipc", () => ({
  call: (p: Promise<string>) => p,
  commands: { engineRead: (method: string, params: string) => read(method, params) },
}));

import { addsUp, cardOf } from "./cardTime";
import { readFrameProfile, stretchSize, stretches, summaryOf, useFrameProfile } from "./frameProfile";
import { passesOf } from "./PassTable";

const r414 = profiled as unknown as Record<"flat" | "depth", Record<string, Record<string, unknown>>>;
const said = (v: unknown) => JSON.stringify(v);

afterEach(() => {
  read.mockReset();
  useFrameProfile.setState({ engine: "unknown", profile: null, problem: null, picked: null });
});

describe("the pinned engine's summary", () => {
  it("says whether the card's passes overlapped, and no window of a game played without one", () => {
    const flat = summaryOf(said(r414.flat["profile.summary"]))!;
    const depth = summaryOf(said(r414.depth["profile.summary"]))!;
    expect(flat.gpuOverlapped).toBe(false);
    expect(depth.gpuOverlapped).toBe(true);
    expect(flat.window).toBeNull();
    expect(depth.window).toBeNull();
  });

  it("is one whose passes add up: the step's picture on the card is drawn from it, its passes in order", () => {
    const summary = said(r414.depth["profile.summary"]);
    expect(addsUp(summary)).toBe(true);
    const passes = passesOf(said(r414.depth["render.passes"]))!;
    const card = cardOf(passes, addsUp(summary))!;
    expect(card.passes.map((p) => p.name)).toEqual(["meshes", "layers"]);
    expect(card.ms).toBeCloseTo(
      card.passes.reduce((t, p) => t + p.ms, 0),
      9,
    );
  });
});

describe("the strip of an engine that keeps 3,600 frames", () => {
  it("is said to keep them by the pinned engine", () => {
    expect(r414.flat["profile.frames"]!.kept).toBe(3600);
    expect(r414.flat["profile.summary"]!.kept).toBe(3600);
  });

  it("is cut in fifteens as before to 600 frames, then by whole fifteens more, never over forty stretches of whole ones", () => {
    expect(stretchSize(1)).toBe(15);
    expect(stretchSize(600)).toBe(15);
    expect(stretchSize(601)).toBe(30);
    expect(stretchSize(1200)).toBe(30);
    expect(stretchSize(1201)).toBe(45);
    expect(stretchSize(3600)).toBe(90);
    for (const kept of [600, 601, 1000, 1200, 1900, 3599, 3600, 7200])
      expect(Math.ceil(kept / stretchSize(kept))).toBeLessThanOrEqual(40);
    expect(stretches(0, 3599, stretchSize(3600))).toHaveLength(40);
  });

  it("asks only the stretches not read whole while the frames kept grow past 600, a read after a read", async () => {
    let last = 719;
    const frames = r414.flat["profile.frames"]!;
    read.mockImplementation((method, params) => {
      const asked = JSON.parse(params) as { from?: number; to?: number };
      if (method === "profile.frames" && asked.from !== undefined)
        return Promise.resolve(said({ ...frames, from: asked.from, to: asked.to }));
      if (method === "profile.frames") return Promise.resolve(said({ ...frames, from: 0, to: last }));
      return Promise.resolve(said(r414.flat[method]));
    });
    const asks = () =>
      read.mock.calls.filter(([m, p]) => m === "profile.frames" && p !== "{}").map(([, p]) => JSON.parse(p) as object);

    await readFrameProfile();
    expect(asks()).toHaveLength(24);
    expect(useFrameProfile.getState().profile!.stretches).toHaveLength(24);

    // Two seconds of play later, 120 frames more: the one that was not whole, and the four new ones.
    last = 839;
    read.mockClear();
    await readFrameProfile();
    expect(asks()).toEqual([
      { from: 690, to: 719 },
      { from: 720, to: 749 },
      { from: 750, to: 779 },
      { from: 780, to: 809 },
      { from: 810, to: 839 },
    ]);
    expect(useFrameProfile.getState().profile!.stretches).toHaveLength(28);
  });
});
