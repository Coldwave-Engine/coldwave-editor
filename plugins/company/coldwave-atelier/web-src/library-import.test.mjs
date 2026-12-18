import test from "node:test";
import assert from "node:assert/strict";
import { parseLibrary } from "./library-import.mjs";
import { LIMITS } from "./core.mjs";

const shape = (id = "shape") => ({
  id,
  type: "rectangle",
  x: 1,
  y: 2,
  width: 80,
  height: 40,
  roughness: 2,
  strokeColor: "#abc",
});
const item = (id = "item", elements = [shape()]) => ({
  id,
  status: "unpublished",
  created: 123,
  name: "Local shapes",
  elements,
});
const library = (items = [item()]) => ({ type: "excalidrawlib", version: 2, libraryItems: items });
const parse = (value) => parseLibrary(JSON.stringify(value));

test("local v2 import preserves shape ids, bindings and explicit styles without modifying input", () => {
  const box = { ...shape("box"), boundElements: [{ id: "label", type: "text" }] };
  const text = { ...shape("label"), type: "text", text: "Original", fontFamily: 5, fontSize: 18, containerId: "box" };
  const arrow = {
    ...shape("arrow"),
    type: "arrow",
    points: [
      [0, 0],
      [30, 5],
    ],
    startBinding: { elementId: "box", focus: 0.2, gap: 1 },
  };
  const source = library([item("bound", [box, text, arrow])]);
  const result = parse(source);
  assert.deepEqual(result, source.libraryItems);
  result[0].elements[0].x = 200;
  assert.equal(box.x, 1);
  const legacyFont = library([
    item("legacy-font", [{ ...shape("text"), type: "text", text: "Helvetica", fontFamily: 2 }]),
  ]);
  assert.equal(
    parse(legacyFont)[0].elements[0].fontFamily,
    2,
    "The renderer normalizer owns the approved font fallback",
  );
});

test("same element ids can exist in separate library items while item ids must be unique", () => {
  assert.equal(parse(library([item("one"), item("two")])).length, 2);
  assert.throws(() => parse(library([item(), item()])), { code: "invalid-library" });
  assert.throws(() => parse(library([item("one", [shape(), shape()])])), { code: "duplicate-id" });
});

test("malformed, unsupported, legacy and empty library formats are explicit errors", () => {
  assert.throws(() => parseLibrary("{oops"), { code: "malformed" });
  for (const value of [null, [], { ...library(), type: "excalidraw" }, { ...library(), version: 1 }]) {
    assert.throws(() => parse(value), { code: "unsupported-schema" });
  }
  assert.throws(() => parse(library([])), { code: "limit" });
});

test("the UTF-8 limit applies before parsing and handles multibyte input", () => {
  assert.throws(() => parseLibrary(" ".repeat(LIMITS.bytes + 1)), { code: "limit" });
  assert.throws(() => parseLibrary("é".repeat(LIMITS.bytes / 2 + 1)), { code: "limit" });
});

test("item and total element limits cover the whole import", () => {
  assert.throws(() => parse(library(Array.from({ length: 1001 }, (_, i) => item(String(i))))), { code: "limit" });
  const many = (prefix, count) => Array.from({ length: count }, (_, i) => shape(`${prefix}${i}`));
  assert.throws(() => parse(library([item("a", many("a", 5001)), item("b", many("b", 5000))])), { code: "limit" });
});

test("library import accepts vectors only and refuses external executable content", () => {
  for (const type of ["image", "iframe", "embeddable", "magicframe", "selection", "unknown"]) {
    assert.throws(() => parse(library([item("one", [{ ...shape(), type }])])), { code: "unsupported-element" });
  }
  for (const extra of [{ link: "javascript:alert(1)" }, { srcdoc: "<script>bad</script>" }, { fileId: "external" }]) {
    assert.throws(() => parse(library([item("one", [{ ...shape(), ...extra }])])), { code: "invalid-library" });
  }
  assert.throws(() => parse({ ...library(), files: { image: { dataURL: "https://example.test" } } }), {
    code: "unsupported-element",
  });
});

test("invalid geometry, styles and text are rejected before engine import", () => {
  for (const patch of [
    { x: 1_000_001 },
    { width: -1 },
    { y: null },
    { opacity: 101 },
    { roughness: -1 },
    { strokeWidth: -2 },
    { strokeColor: "url(https://example.test)" },
    { fontFamily: 999 },
    { type: "text", text: 4 },
    { type: "text", text: "x", fontSize: 0 },
  ]) {
    assert.throws(() => parse(library([item("one", [{ ...shape(), ...patch }])])), { code: "invalid-library" });
  }
  assert.throws(() => parseLibrary(JSON.stringify(library()).replace('"x":1', '"x":1e309')), { code: "invalid" });
});

test("invalid line points, pressure and elbow geometry cannot reach the engine", () => {
  for (const patch of [
    { points: [[0]] },
    {
      points: [
        [0, 0],
        [1e7, 1],
      ],
    },
    { points: [[0, 0]], pressures: [2] },
    { points: [[0, 0]], fixedSegments: [{ start: [0, 0], end: [1, 1], index: 5 }] },
  ]) {
    assert.throws(() => parse(library([item("one", [{ ...shape(), type: "arrow", ...patch }])])), {
      code: "invalid-library",
    });
  }
});

test("bindings cannot reach another library item, the live document or themselves", () => {
  for (const patch of [
    { containerId: "outside" },
    { frameId: "shape" },
    { boundElements: [{ id: "outside", type: "text" }] },
    { startBinding: { elementId: "outside", focus: 0, gap: 0 } },
  ]) {
    assert.throws(() => parse(library([item("one", [{ ...shape(), ...patch }])])), { code: "invalid-library" });
  }
});

test("cyclic containment and incorrectly typed binding targets are rejected", () => {
  const a = { ...shape("a"), type: "frame", frameId: "b" };
  const b = { ...shape("b"), type: "frame", frameId: "a" };
  assert.throws(() => parse(library([item("one", [a, b])])), { code: "invalid-library" });
  const box = { ...shape("box"), boundElements: [{ id: "other", type: "text" }] };
  assert.throws(() => parse(library([item("one", [box, shape("other")])])), { code: "invalid-library" });
});

test("metadata is typed and unrelated top-level fields are not forwarded", () => {
  for (const patch of [{ created: -1 }, { status: "broken" }, { id: "" }, { name: 3 }, { elements: [] }]) {
    assert.throws(() => parse(library([{ ...item(), ...patch }])), { code: "invalid-library" });
  }
  assert.deepEqual(parse({ ...library(), source: "https://example.test", script: "ignored" }), [item()]);
});

test("nested custom metadata stays bounded by the document validator", () => {
  let nested = {};
  for (let i = 0; i < LIMITS.depth + 1; i++) nested = { child: nested };
  assert.throws(() => parse(library([item("one", [{ ...shape(), customData: nested }])])), { code: "limit" });
});
