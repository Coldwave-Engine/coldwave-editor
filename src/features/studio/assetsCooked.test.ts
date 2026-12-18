import { describe, expect, it } from "vitest";
import recorded from "../../../e2e/fixtures/studio/assets-cooked-r556.json";
import { assetKindOf, atlasSource, frameFiles, fromSources, meshCount, wideFrame, type Part } from "./assetsCooked";

describe("the assets the engine lists", () => {
  it("are the pictures, atlases, sounds, fonts and models a game loads, by folder then name", () => {
    // car-3d: its two models, as the real engine (r289) answered; its scene and script are no assets.
    expect(fromSources(recorded.car.sources)).toEqual([
      { path: "box.glb", name: "box.glb", kind: "model" },
      { path: "wheel.glb", name: "wheel.glb", kind: "model" },
    ]);
    const ballast = fromSources(recorded.ballast.sources)!;
    expect(ballast.find((a) => a.path === "art/hero.atlas.toml")?.kind).toBe("atlas");
    expect(ballast.filter((a) => a.kind === "sound").length).toBe(12);
    expect(ballast.some((a) => /\.(toml|luau)$/.test(a.path) && a.kind !== "atlas")).toBe(false);
    expect(ballast[0]!.path.startsWith("art/")).toBe(true);
  });

  it("are none when the engine does not answer a list", () => {
    expect(fromSources({})).toBeNull();
    expect(fromSources(null)).toBeNull();
    expect(fromSources({ files: [] })).toEqual([]);
  });

  it("are known by their ending", () => {
    expect(assetKindOf("art/hero.atlas.toml")).toBe("atlas");
    expect(assetKindOf("room1.toml")).toBeNull();
    expect(assetKindOf("crate.gltf")).toBe("model");
    expect(assetKindOf("pixel.ttf")).toBe("font");
    expect(assetKindOf("main.luau")).toBeNull();
  });
});

describe("what the cook makes", () => {
  it("of a model: its parts and how many meshes they are of", () => {
    const parts = recorded.car.cooked["box.glb"].parts as Part[];
    expect(meshCount(parts)).toBe(1);
    expect(meshCount([...parts, { ...parts[0]!, part: 1 }, { ...parts[0]!, mesh: "mesh 1" }])).toBe(2);
  });

  it("of an atlas: frames drawn from its sheet, or each from the file its pattern names", () => {
    expect(atlasSource('sheet = "hero.png"\ngrid = [16, 24]\n', "art")).toEqual({ sheet: "art/hero.png" });
    expect(atlasSource('pictures = ["coin/*.png", "./more/*.png"]\n', "art")).toEqual({
      patterns: ["art/coin/*.png", "art/more/*.png"],
    });
    expect(atlasSource('sheet = "coins.png"', "")).toEqual({ sheet: "coins.png" });
    expect(atlasSource("# nothing\n", "art")).toBeNull();
    expect(frameFiles(["art/coin/*.png"], "turn_1")).toEqual(["art/coin/turn_1.png"]);
    expect(wideFrame({ name: "bar", x: 0, y: 0, w: 40, h: 8 })).toBe(true);
    expect(wideFrame({ name: "idle", x: 0, y: 0, w: 16, h: 24 })).toBe(false);
  });
});
