import { sameJson } from "./json-equal.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createDocument } from "./core.mjs";
import { diffScenes, reduceTransaction, scopeElements } from "./transactions.mjs";

test("manual diff and tool operations use the same atomic reducer", () => {
  const initial = createDocument("doc");
  const scene = {
    elements: [
      { id: "a", x: 1 },
      { id: "b", x: 2 },
    ],
    assets: [],
  };
  const manual = reduceTransaction(initial, diffScenes(initial.scene, scene));
  const tool = reduceTransaction(initial, [
    { op: "put", element: scene.elements[0] },
    { op: "put", element: scene.elements[1] },
  ]);
  assert.deepEqual(manual, tool);
  assert.equal(tool.revision, 1);
  assert.equal(initial.scene.elements.length, 0);
});

test("failed operations never partially mutate the input and no-op transactions preserve revision", () => {
  const initial = createDocument("doc");
  assert.throws(
    () =>
      reduceTransaction(initial, [
        { op: "put", element: { id: "a" } },
        { op: "remove", id: "missing" },
      ]),
    { code: "missing-element" },
  );
  assert.deepEqual(initial, createDocument("doc"));
  assert.equal(reduceTransaction(initial, []).revision, 0);
});

test("selection scopes reject missing, unselected and duplicate IDs", () => {
  const doc = reduceTransaction(createDocument("doc"), [{ op: "put", element: { id: "a" } }]);
  assert.equal(scopeElements(doc, { kind: "selection", ids: ["a"] }, ["a"]).length, 1);
  for (const ids of [["missing"], ["a", "a"]])
    assert.throws(() => scopeElements(doc, { kind: "selection", ids }, ["a"]));
  assert.throws(() => scopeElements(doc, { kind: "selection", ids: ["a"] }, []));
});

test("normalized JSON equality ignores object key order but preserves all values and array order", () => {
  for (let n = 0; n < 100; n++) {
    const a = {
      id: "r" + n,
      nested: { x: n, flag: n % 2 === 0, zero: 0, nullable: null },
      list: [n, { label: "value" + n }],
    };
    const b = {
      list: [n, { label: "value" + n }],
      nested: { nullable: null, zero: 0, flag: n % 2 === 0, x: n },
      id: "r" + n,
    };
    assert.equal(sameJson(a, b), true);
    b.nested.x++;
    assert.equal(sameJson(a, b), false);
  }
  assert.equal(sameJson([1, 2], [2, 1]), false);
  assert.equal(sameJson([], {}), false);
  assert.equal(sameJson({ a: null }, {}), false);
  assert.equal(sameJson("9007199254740993", "9007199254740992"), false);
  assert.equal(sameJson(null, { a: null }), false);
});
