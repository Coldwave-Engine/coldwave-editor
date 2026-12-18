import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { reachOf } from "./scrub";

const kept = (step: number | null, to: number | null) => ({ step, to });

describe("how far the rail reaches", () => {
  it("is where the game stands while nothing was gone back to", () => {
    expect(reachOf(2000, false, kept(null, null))).toBe(2000);
  });

  it("is the end of the run kept after the moment gone back to", () => {
    expect(reachOf(600, false, kept(600, 2000))).toBe(2000);
  });

  it("is where the game stands once it moved on from that moment", () => {
    expect(reachOf(601, false, kept(600, 2000))).toBe(601);
  });

  it("is the end of the run kept while the game plays along it, and where it stands once none is", () => {
    expect(reachOf(900, true, kept(900, 2000))).toBe(2000);
    // The store's step lags the picture while playing: the run kept still reaches its end.
    expect(reachOf(600, true, kept(900, 2000))).toBe(2000);
    expect(reachOf(900, true, kept(900, null))).toBe(900);
  });
});
