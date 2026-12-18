import assert from "node:assert/strict";
import test from "node:test";
import { normalizeScene, sceneFromRenderer } from "./scene-normalization.mjs";

const image = { id: "image", type: "image", fileId: "asset", points: [[0, 1]], boundElements: [], fontFamily: 2 };
const asset = { id: "asset", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA", created: 1 };
test("fresh renderer JSON matches public normalization including undefined fields and settings", () => {
  const elements = [
    { ...image, unused: undefined },
    { id: "deleted", type: "rectangle", isDeleted: true },
  ];
  const state = { viewBackgroundColor: "#123456", gridSize: 32 };
  const files = { asset };
  const input = JSON.stringify({ elements, assets: Object.values(files), settings: state });
  const expected = normalizeScene(JSON.parse(input));
  const actual = sceneFromRenderer(elements, state, files);
  assert.deepEqual(actual, expected);
  assert.equal(actual.elements[0].fontFamily, 6);
  assert.equal(actual.elements[0].boundElements, null);
  assert.equal(actual.elements.length, 1);
  assert.equal(Object.hasOwn(actual.elements[0], "unused"), false);
  assert.equal(elements[0].fontFamily, 2);
  assert.deepEqual(elements[0].boundElements, []);
});
test("renderer results own every nested object and do not alias source or earlier results", () => {
  const elements = [structuredClone(image)],
    files = { asset: structuredClone(asset) };
  const first = sceneFromRenderer(elements, { viewBackgroundColor: "#ffffff", gridSize: 20 }, files);
  const second = sceneFromRenderer(elements, { viewBackgroundColor: "#ffffff", gridSize: 20 }, files);
  first.elements[0].points[0][0] = 99;
  first.assets[0].created = 99;
  assert.equal(elements[0].points[0][0], 0);
  assert.equal(files.asset.created, 1);
  assert.equal(second.elements[0].points[0][0], 0);
  assert.equal(second.assets[0].created, 1);
  elements[0].points[0][1] = 99;
  assert.equal(second.elements[0].points[0][1], 1);
});
test("public normalization still clones all retained elements assets and settings", () => {
  const input = { elements: [structuredClone(image)], assets: [structuredClone(asset)], settings: { gridSize: 40 } };
  const result = normalizeScene(input);
  result.elements[0].points[0][0] = 123;
  result.assets[0].created = 2;
  result.settings.gridSize = 99;
  assert.equal(input.elements[0].points[0][0], 0);
  assert.equal(input.assets[0].created, 1);
  assert.equal(input.settings.gridSize, 40);
});
test("fresh JSON path preserves every type link and image rejection", () => {
  const cases = [
    [{ id: "a", type: "iframe" }, "unsupported-element"],
    [{ id: "a", type: "rectangle", link: "javascript:alert(1)" }, "invalid-link"],
    [{ id: "a", type: "image", fileId: "absent" }, "missing-asset"],
  ];
  for (const [element, code] of cases)
    assert.throws(() => sceneFromRenderer([element], { viewBackgroundColor: "#ffffff", gridSize: 20 }, {}), { code });
  assert.throws(
    () =>
      sceneFromRenderer(
        [image],
        { viewBackgroundColor: "#ffffff", gridSize: 20 },
        { asset: { ...asset, dataURL: "https://external.invalid/image" } },
      ),
    { code: "invalid-asset" },
  );
});
test("large renderer conversion performs no second structured clone of its fresh JSON", () => {
  const original = globalThis.structuredClone;
  let calls = 0;
  try {
    globalThis.structuredClone = (...args) => {
      calls++;
      return original(...args);
    };
    const result = sceneFromRenderer(
      Array.from({ length: 1000 }, (_, i) => ({ id: "a" + i, type: "rectangle", points: [[i, 1]] })),
      { viewBackgroundColor: "#ffffff", gridSize: 20 },
      {},
    );
    assert.equal(result.elements.length, 1000);
    assert.equal(calls, 0);
    normalizeScene(result);
    assert.equal(calls, 1000, "public inputs retain independent ownership");
  } finally {
    globalThis.structuredClone = original;
  }
});
