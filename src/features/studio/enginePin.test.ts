import { describe, expect, it } from "vitest";
import type { EngineChangeTested, EngineLanding } from "@/bindings";
import landing from "../../../e2e/fixtures/studio/landing-r251.json";
import paint from "../../../e2e/fixtures/studio/paint-r251.json";
import cooked from "../../../e2e/fixtures/studio/assets-cooked-r556.json";
import { meshCount, type Part, type Paint } from "./assetsCooked";
import type { ModelPart } from "./modelParts";
import { cellsOf, entryCells, stageName } from "./landing";

// Assignments hold the typed boundary to real answers from both engines.
const paints: Paint[] = [paint.plain, paint.textured];
const current: Part[] = cooked.car.cooked["box.glb"].parts;
// Explicit compatibility input, not an answer attributed to the pinned engine.
const older: Part[] = current.map(({ paint: _paint, ...part }) => part);
const newer: ModelPart = { ...older[0]!, paint: paints[1] };
const tested: EngineChangeTested = { stages: landing.stages };

describe("the r251 answers", () => {
  it("keeps the material's full look, including a texture, without requiring it from an older engine", () => {
    expect(current[0]!.paint).toEqual(paints[0]);
    expect(older[0]!.paint).toBeUndefined();
    expect(paints[0]!.base_color_texture).toBeNull();
    expect(newer.paint!.base_color_texture).toBe("#0");
    expect(newer.paint!.uv).toEqual({ offset: [0, 0], rotation: 0, scale: [1, 1] });
    expect(meshCount([{ ...older[0]!, paint: paints[0] }])).toBe(meshCount(older));
  });

  it("reads six stages in engine order, with saved tests after put back and budget still empty", () => {
    const cells = cellsOf(tested.stages);
    expect(cells.map((c) => c.name)).toEqual(["loads", "plays", "said", "pictures", "put_back", "tests", "budget"]);
    expect(cells.map((c) => c.state)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok", "none"]);
    expect(cells[5]!.line).toBe("no saved test of the game");
    expect(stageName("tests")).toBe("Saved tests");
    expect(entryCells({ verdict: "landed", stages: landing.stages } as EngineLanding, undefined)).toEqual(cells);
  });

  it("shows a failed saved test, and never infers its success from an older log", () => {
    const failed = landing.stages.map((s) =>
      s.name === "tests" ? { ...s, passes: false, line: "saved run differs" } : s,
    );
    expect(cellsOf(failed)[5]).toEqual({ name: "tests", state: "no", line: "saved run differs" });
    const oldLog = entryCells({ verdict: "landed" } as EngineLanding, undefined);
    expect(oldLog[4]!.state).toBe("ok");
    expect(oldLog[5]).toEqual({ name: "tests", state: "none", line: null });
  });
});
