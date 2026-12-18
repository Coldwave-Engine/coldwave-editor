import { expect, it } from "vitest";
import { pixelSurfaceWords } from "./pixelSurface";
import recorded from "../../../e2e/fixtures/studio/surface-r251.json";
import paint from "../../../e2e/fixtures/studio/paint-r251.json";
// The triangle is the engine's own number, so a person and an agent name the same one.
it("uses names and counts from the matching cooked part, and folds the triangle into Mesh", () => {
  const words = pixelSurfaceWords(
    { entity: "e1", part: 0, mesh: "boards", triangle: 5, material: "wood" },
    "models/crate.glb",
    [
      {
        part: 0,
        mesh: "boards",
        material: "wood",
        triangles: 12,
        vertices: 24,
        paint: { ...paint.plain, roughness: 0.72, base_color_texture: "art/wood.png" },
      },
    ],
  );
  expect(words.mesh).toBe("models/crate.glb · boards · triangle 5 of 12");
  expect(words.material).toBe("wood lit, rough 0.72, art/wood.png");
});
it("keeps indices only when no name is supplied and invents no triangle count", () => {
  expect(
    pixelSurfaceWords({ entity: "e1", mesh: "mesh 0", material: "material 0", primitive: 0, triangle: 10 }, null, null),
  ).toEqual({ mesh: "mesh 0 · primitive 0 · triangle 10", material: "material 0" });
});
it("says r251's own cooked box as the frame says a material: its name, lit, and a roughness a person can read", () => {
  const words = pixelSurfaceWords(recorded.at.drawn, "box.glb", recorded.cooked.parts);
  expect(words.mesh).toBe("box.glb · mesh 0 · triangle 10 of 12");
  // The file's 0.800000011920929 is 0.8, as the model's own material list says it.
  expect(words.material).toBe("material 0 lit, rough 0.8");
});
