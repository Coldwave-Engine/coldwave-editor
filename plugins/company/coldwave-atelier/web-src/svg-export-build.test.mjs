import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { cooperativeSvgSource } from "./svg-export-build.mjs";

const source = readFileSync(
  new URL("./node_modules/@excalidraw/excalidraw/dist/prod/chunk-FX7ZIABN.js", import.meta.url),
  "utf8",
);
const loop = (text) => text.slice(text.indexOf("q2="), text.indexOf(";import{fileOpen", text.indexOf("q2=")));
const evaluate = (text, draw, errors, clock = () => 0) =>
  new Function("gt", "k", "wi", "oe", "console", "MessageChannel", "performance", "let " + loop(text) + ";return q2;")(
    (e) => e.type === "embed",
    (e) => e.type === "text",
    draw,
    (e) => e.boundText ?? null,
    { error: (e) => errors.push(e.message) },
    MessageChannel,
    { now: clock },
  );
test("the adapter pins one complete SVG loop and its sole awaited call", () => {
  const patched = cooperativeSvgSource(source);
  assert.equal((patched.match(/await q2\(/g) ?? []).length, 1);
  assert.ok(patched.includes("atelierExport:r?.atelierExport"));
  assert.throws(() => cooperativeSvgSource(patched), /Pinned SVG/);
  assert.throws(() => cooperativeSvgSource(source.replace("return q2(U,", "return other(U,")), /Pinned SVG/);
});
test("cooperative export preserves complete paint order binding maps bound text embeds and errors", async () => {
  const elements = Array.from({ length: 80 }, (_, i) => ({
    id: "a" + i,
    type: i % 7 === 0 ? "embed" : "rectangle",
    x: i,
    y: -i,
    isDeleted: i % 17 === 0,
  }));
  elements.push({ id: "label", type: "text", containerId: "a1", x: 1, y: 2 });
  elements[1].boundText = elements.at(-1);
  const map = new Map(elements.map((e) => [e.id, e])),
    rough = {},
    svg = {},
    files = {},
    config = { offsetX: 3, offsetY: 4 };
  const traces = [],
    errors = [];
  for (const text of [source, cooperativeSvgSource(source)]) {
    const calls = [],
      failures = [];
    await evaluate(
      text,
      (element, m, n, r, o, x, y, i) => {
        assert.equal(m, map);
        assert.equal(n, rough);
        assert.equal(r, svg);
        assert.equal(o, files);
        assert.equal(i, config);
        if (element.bad) throw Error("expected-shape-error");
        calls.push([element.id, x, y]);
      },
      failures,
    )(elements, map, rough, svg, files, config);
    traces.push(calls);
    errors.push(failures);
  }
  assert.deepEqual(traces[1], traces[0]);
  assert.deepEqual(errors[1], errors[0]);
  assert.equal(traces[1].filter((x) => x[0] === "label").length, 1);
});
test("large SVG work yields and cancellation rejects before completing rather than returning a partial export", async () => {
  const controller = new AbortController();
  let drawn = 0,
    clock = 0;
  const elements = Array.from({ length: 100 }, (_, i) => ({ id: "a" + i, type: "rectangle", x: i, y: 0 }));
  const draw = () => {
    drawn++;
    if (drawn === 1) queueMicrotask(() => controller.abort());
  };
  const run = evaluate(cooperativeSvgSource(source), draw, [], () => (clock += 2));
  await assert.rejects(
    run(elements, new Map(), {}, {}, {}, { offsetX: 0, offsetY: 0, atelierExport: { signal: controller.signal } }),
    { code: "cancelled" },
  );
  assert.ok(drawn > 0 && drawn < 100);
});
test("stale export controls are checked between complete chunks and not swallowed as shape errors", async () => {
  let count = 0,
    clock = 0,
    checks = 0;
  const run = evaluate(
    cooperativeSvgSource(source),
    () => count++,
    [],
    () => (clock += 2),
  );
  const elements = Array.from({ length: 100 }, (_, i) => ({ id: "a" + i, type: "rectangle", x: i, y: 0 }));
  await assert.rejects(
    run(
      elements,
      new Map(),
      {},
      {},
      {},
      {
        offsetX: 0,
        offsetY: 0,
        atelierExport: {
          check() {
            checks++;
            if (count > 0) throw Object.assign(Error("changed"), { code: "stale" });
          },
        },
      },
    ),
    { code: "stale" },
  );
  assert.ok(count > 0 && count < 100);
  assert.ok(checks >= 3);
});

test("a failed shape rejects the entire export rather than returning a partial SVG", async () => {
  const error = new Error("shape render failed"),
    errors = [];
  const run = evaluate(
    cooperativeSvgSource(source),
    () => {
      throw error;
    },
    errors,
  );
  await assert.rejects(
    run([{ id: "broken", type: "rectangle", x: 0, y: 0 }], new Map(), {}, {}, {}, { offsetX: 0, offsetY: 0 }),
    error,
  );
  assert.deepEqual(errors, [error.message]);
});
