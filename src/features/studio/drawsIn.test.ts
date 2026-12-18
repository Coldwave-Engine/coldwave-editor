import { describe, expect, it } from "vitest";
import type { EngineComponentValues } from "@/platform/ipc";
import { drawsIn, type Pass } from "./drawsIn";

const part = (component: string, fields: Record<string, number> = {}): EngineComponentValues => ({
  component,
  fields: Object.entries(fields).map(([name, value]) => ({ name, value: { kind: "int", value } })),
});

/** What r191 answers of a 3D game with no [render] of its own. */
const IMPLICIT: Pass[] = [
  { name: "meshes", draws: "meshes" },
  { name: "layers", draws: "layers", from: null, to: null },
];

/** The reference's declared graph: the world's layers into a target, effects, then the interface. */
const DECLARED: Pass[] = [
  { name: "world", draws: "layers", from: null, to: 99 },
  { name: "bright" },
  { name: "soften" },
  { name: "bloom" },
  { name: "ui", draws: "layers", from: 100, to: null },
];

describe("the passes a thing is drawn in", () => {
  it("are the meshes' passes for a model", () => {
    expect(drawsIn([part("Transform"), part("Mesh")], IMPLICIT)).toEqual(["meshes"]);
  });

  it("are the layers' passes its layer is between for a 2D part, and never an effect", () => {
    expect(drawsIn([part("Rect", { layer: 2 })], IMPLICIT)).toEqual(["layers"]);
    expect(drawsIn([part("Sprite", { layer: 3 })], DECLARED)).toEqual(["world"]);
    expect(drawsIn([part("Text", { layer: 100 })], DECLARED)).toEqual(["ui"]);
    expect(drawsIn([part("Rect", { layer: 2 }), part("Text", { layer: 120 })], DECLARED)).toEqual(["world", "ui"]);
  });

  it("are none for a thing that draws nothing: a light, a camera, a body", () => {
    expect(drawsIn([part("Transform"), part("Light")], IMPLICIT)).toEqual([]);
    expect(drawsIn([part("Transform"), part("Body")], IMPLICIT)).toEqual([]);
    expect(drawsIn([part("Mesh")], [])).toEqual([]);
  });
});
