import { describe, expect, it } from "vitest";
import { addsUp, cardOf } from "./cardTime";
import { passesOf } from "./PassTable";
import profiled from "../../../e2e/fixtures/studio/profile-r401.json";

/** What r401 answered on copies of the first-2d and lamp-3d games (scripts/record_profile_r401.py). */
const r401 = profiled as unknown as Record<"flat" | "depth", Record<string, unknown>>;
const said = (value: unknown) => JSON.stringify(value);

describe("the step's picture on the graphics card", () => {
  it("is not drawn from r401, whose passes' times may hold the passes before them", () => {
    const summary = said(r401.depth["profile.summary"]);
    expect(addsUp(summary)).toBe(false);
    expect(cardOf(passesOf(said(r401.depth["render.passes"])), addsUp(summary))).toBeNull();
  });

  it("is drawn from an engine that says whether the passes overlapped: the passes in order, adding up", () => {
    const summary = said({ ...(r401.depth["profile.summary"] as object), gpu_overlapped: true });
    expect(addsUp(summary)).toBe(true);
    const passes = passesOf(said(r401.depth["render.passes"]))!;
    const card = cardOf(passes, true)!;
    expect(card.passes.map((p) => p.name)).toEqual(passes.passes.filter((p) => p.gpuMs !== null).map((p) => p.name));
    expect(card.ms).toBeCloseTo(
      card.passes.reduce((t, p) => t + p.ms, 0),
      9,
    );
  });

  it("is not drawn when no pass was timed, nor from an answer that is not one", () => {
    expect(cardOf({ passes: [{ name: "layers", draws: 1, gpuMs: null }], culled: 0 }, true)).toBeNull();
    expect(addsUp("not json")).toBe(false);
    expect(addsUp("null")).toBe(false);
  });
});
