import { describe, expect, it } from "vitest";
import { hitOf, passWords } from "./pixelAsk";

/** As r198's frame.at answers in 3D: a mesh met by its triangles, then a body by its collider. */
const veil = {
  entity: "e2.0",
  name: "veil",
  kind: "Mesh",
  layer: 0,
  alpha: 255,
  material: null,
  pass: "meshes",
  part: { distance: 3.95, index: 0, material: "material 0", mesh: "mesh 0", primitive: 0 },
};
const wall = {
  entity: "e3.0",
  name: "wall",
  kind: "Collider",
  layer: 0,
  alpha: 255,
  material: null,
  pass: "meshes",
  part: null,
};

describe("the card at a pixel", () => {
  it("reads a hit as the engine gives it: the part of the model the ray met, or none", () => {
    expect(hitOf(veil)).toEqual({
      entity: "e2.0",
      name: "veil",
      kind: "Mesh",
      layer: 0,
      alpha: 255,
      pass: "meshes",
      material: null,
      part: { mesh: "mesh 0", material: "material 0", primitive: 0 },
    });
    expect(hitOf(wall).part).toBeNull();
  });

  it("says the pass that drew a hit with the ones it ran after, or before", () => {
    const passes = [
      { name: "meshes", into: "frame" },
      { name: "layers", into: "frame" },
    ];
    expect(passWords(hitOf(wall), passes)).toEqual({ into: "frame", after: [], before: ["layers"] });
    expect(passWords({ ...hitOf(wall), pass: "layers" }, passes)).toEqual({
      into: "frame",
      after: ["meshes"],
      before: [],
    });
    // A pass the frame does not list is said of nothing.
    expect(passWords({ ...hitOf(wall), pass: "glow" }, passes)).toEqual({ into: null, after: [], before: [] });
  });
});
