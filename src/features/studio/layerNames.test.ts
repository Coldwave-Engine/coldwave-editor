import { describe, expect, it } from "vitest";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import { layerChoices, layerName, layerNameOf, layerNames } from "./layerNames";

const LAYERS = [
  { name: "backdrop", number: -1 },
  { name: "tiles", number: 1 },
  { name: "actors", number: 3 },
];

/** A part with a `layer`, as an engine that says names lists it; `names` left out: as r414 does. */
const part = (name: string, names?: typeof LAYERS): EngineComponent =>
  ({
    name,
    declared: null,
    fields: [
      { name: "w", ty: "f32", default: { kind: "number", value: 0 }, role: null, range: null, names: names && [] },
      { name: "layer", ty: "i32", default: { kind: "int", value: 0 }, role: null, range: null, names },
    ],
  }) as unknown as EngineComponent;

const thing = (component: string, layer: number): EngineComponentValues[] => [
  { component: "Transform", fields: [{ name: "x", value: { kind: "number", value: 0 } }] },
  { component, fields: [{ name: "layer", value: { kind: "int", value: layer } }] },
];

describe("the names a game gives its layers", () => {
  it("are the ones the engine says on the part's layer, lowest first", () => {
    const parts = [part("Sprite", LAYERS), part("Rect", LAYERS)];
    expect(layerNames(parts, "Sprite")).toEqual(LAYERS);
    expect(layerName(LAYERS, 3)).toBe("actors");
    expect(layerName(LAYERS, -1)).toBe("backdrop");
    expect(layerName(LAYERS, 2)).toBeNull();
    expect(layerNames(parts, "Collider")).toEqual([]);
  });

  it("offer each named layer, and the thing's own when it has no name", () => {
    expect(layerChoices(LAYERS, 3)).toEqual([-1, 1, 3]);
    expect(layerChoices(LAYERS, 7)).toEqual([-1, 1, 3, 7]);
  });

  it("name the layer a thing is drawn on, for the Inspector's head", () => {
    const parts = [part("Sprite", LAYERS), part("Rect", LAYERS)];
    expect(layerNameOf(thing("Sprite", 3), parts)).toBe("actors");
    expect(layerNameOf(thing("Rect", 1), parts)).toBe("tiles");
    // A layer the game gives no name, and a thing that draws nothing: no name to say.
    expect(layerNameOf(thing("Rect", 2), parts)).toBeNull();
    expect(layerNameOf(thing("Collider", 3), parts)).toBeNull();
  });

  it("are none from a game that names none and from an engine that says none (r414 and before)", () => {
    for (const parts of [[part("Rect", [])], [part("Rect")]]) {
      expect(layerNames(parts, "Rect")).toEqual([]);
      expect(layerNameOf(thing("Rect", 3), parts)).toBeNull();
    }
  });
});
