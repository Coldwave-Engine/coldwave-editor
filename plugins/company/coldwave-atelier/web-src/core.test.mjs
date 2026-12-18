import test from "node:test";
import assert from "node:assert/strict";
import { createDocument, parseDocument, serializeDocument, replaceScene, LIMITS } from "./core.mjs";

const scene = () => ({
  elements: [{ id: "shape-1", type: "rectangle", x: 10, y: 20, customData: { source: "fixture" } }],
  assets: [],
});

test("versioned scene serializes and reopens with stable identity and metadata", () => {
  const initial = createDocument("document-1");
  const edited = replaceScene(initial, 0, scene());
  const reopened = parseDocument(serializeDocument(edited));
  assert.deepEqual(reopened, edited);
  assert.equal(reopened.documentId, "document-1");
  assert.equal(reopened.revision, 1);
  assert.deepEqual(reopened.scene.elements[0].customData, { source: "fixture" });
  assert.equal(initial.revision, 0);
  assert.equal(initial.scene.elements.length, 0);
});

test("session fields never enter the file and property order does not create an edit", () => {
  const doc = replaceScene(createDocument("doc"), 0, scene());
  doc.viewport = { x: 20 };
  doc.selection = ["shape-1"];
  doc.scene.appState = { scrollX: 200, selectedElementIds: { "shape-1": true } };
  const text = serializeDocument(doc);
  assert.ok(!text.includes("viewport") && !text.includes("selection") && !text.includes("appState"));
  const reordered = {
    elements: [{ customData: { source: "fixture" }, y: 20, x: 10, type: "rectangle", id: "shape-1" }],
    assets: [],
  };
  assert.equal(replaceScene(doc, 1, reordered).revision, 1);
});

test("stale revisions, malformed files and unsupported schemas fail explicitly", () => {
  const doc = createDocument("doc");
  assert.throws(() => replaceScene(doc, 1, scene()), { code: "stale" });
  assert.throws(() => parseDocument("{oops"), { code: "malformed" });
  assert.throws(() => parseDocument(JSON.stringify({ ...doc, schemaVersion: 2 })), { code: "unsupported-schema" });
  assert.throws(() => parseDocument(JSON.stringify({ ...doc, revision: -1 })), { code: "invalid" });
});

test("duplicate element and asset IDs are rejected and scene data is isolated from callers", () => {
  const doc = createDocument("doc");
  assert.throws(() => replaceScene(doc, 0, { ...scene(), elements: [{ id: "a" }, { id: "a" }] }), {
    code: "duplicate-id",
  });
  assert.throws(() => replaceScene(doc, 0, { ...scene(), assets: [{ id: "a" }, { id: "a" }] }), {
    code: "duplicate-id",
  });
  const input = scene();
  const edited = replaceScene(doc, 0, input);
  input.elements[0].customData.source = "mutated";
  assert.equal(edited.scene.elements[0].customData.source, "fixture");
});

test("data is bounded and remains JSON without silently losing values", () => {
  const doc = createDocument("doc");
  assert.throws(() => parseDocument(" ".repeat(LIMITS.bytes + 1)), { code: "limit" });
  assert.throws(() => replaceScene(doc, 0, { elements: [{ id: "a", x: Infinity }], assets: [] }), { code: "invalid" });
  assert.throws(() => replaceScene(doc, 0, { elements: [{ id: "a", value: undefined }], assets: [] }), {
    code: "invalid",
  });
  const cycle = { id: "a" };
  cycle.self = cycle;
  assert.throws(() => replaceScene(doc, 0, { elements: [cycle], assets: [] }), { code: "invalid" });
  let deep = { id: "a" };
  for (let i = 0; i < LIMITS.depth; i++) deep = { id: "a", child: deep };
  assert.throws(() => replaceScene(doc, 0, { elements: [deep], assets: [] }), { code: "limit" });
});

test("default canvas settings normalize without phantom edits and invalid CSS colors fail", () => {
  const doc = createDocument("doc");
  assert.deepEqual(
    parseDocument(
      JSON.stringify({ ...doc, scene: { ...doc.scene, settings: { viewBackgroundColor: "#ffffff", gridSize: 20 } } }),
    ),
    doc,
  );
  assert.throws(
    () =>
      parseDocument(JSON.stringify({ ...doc, scene: { ...doc.scene, settings: { viewBackgroundColor: "#12345" } } })),
    { code: "invalid" },
  );
});
