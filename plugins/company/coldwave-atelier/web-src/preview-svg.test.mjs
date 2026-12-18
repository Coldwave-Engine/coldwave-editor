import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { compactPreviewSvg } from "./preview-svg.mjs";
const parse = (content) =>
  new JSDOM('<svg xmlns="http://www.w3.org/2000/svg">' + content + "</svg>", { contentType: "image/svg+xml" }).window
    .document.documentElement;
test("review compaction preserves full path geometry, inheritance, transforms and order", async () => {
  const svg = parse(
    '<rect width="9"/><g stroke-linecap="round" transform="translate(3 7) rotate(20)"><path d="M0 0L9 9" fill="none" stroke="black"/></g><g stroke-linecap="round"><path d="M4 0L1 8" stroke-linecap="square"/></g>',
  );
  const paths = [...svg.querySelectorAll("path")];
  const data = paths.map((p) => p.getAttribute("d"));
  await compactPreviewSvg(svg);
  assert.deepEqual(
    [...svg.children].map((x) => x.localName),
    ["rect", "path", "path"],
  );
  assert.deepEqual([...svg.querySelectorAll("path")], paths);
  assert.deepEqual(
    paths.map((p) => p.getAttribute("d")),
    data,
  );
  assert.equal(paths[0].getAttribute("transform"), "translate(3 7) rotate(20)");
  assert.equal(paths[0].getAttribute("stroke-linecap"), "round");
  assert.equal(paths[1].getAttribute("stroke-linecap"), "square");
});
test("styles, references, compositing, nested groups and non-path content retain exact SVG", async () => {
  for (const content of [
    '<style>g > path {stroke:red}</style><g><path d="M1 1"/></g>',
    ...["id", "class", "style", "filter", "clip-path", "mask", "opacity", "vector-effect"].map(
      (attr) => "<g " + attr + '="x"><path d="M1 1"/></g>',
    ),
    ...["id", "class", "style", "transform", "filter", "clip-path", "mask", "opacity", "vector-effect"].map(
      (attr) => '<g transform="translate(2)"><path ' + attr + '="x"/></g>',
    ),
    "<g><path/><path/></g>",
    "<g><text>Label</text></g>",
    '<g><image href="data:x"/></g>',
    "<g><!-- meaningful --><path/></g>",
    "<g>text<path/></g>",
    "<g><path><animate/></path></g>",
    "<defs><g><path/></g></defs>",
    '<g clip-path="url(#frame)"><g><path/></g></g>',
  ]) {
    const svg = parse(content),
      before = svg.outerHTML;
    await compactPreviewSvg(svg);
    assert.equal(svg.outerHTML, before, content);
  }
});
test("large detached scenes yield and reject cancellation or changed ownership before publication", async () => {
  for (const kind of ["cancel", "stale"]) {
    const controller = new AbortController();
    const svg = parse(
      Array.from({ length: 30 }, (_, i) => '<g transform="translate(' + i + ')"><path d="M1 1"/></g>').join(""),
    );
    let clock = 0,
      yields = 0,
      stale = false;
    await assert.rejects(
      compactPreviewSvg(svg, {
        signal: controller.signal,
        now: () => clock++,
        check: () => {
          if (stale) throw Error("stale target");
        },
        yieldWork: async () => {
          yields++;
          if (kind === "cancel") controller.abort();
          else stale = true;
        },
      }),
      kind === "cancel" ? { code: "cancelled" } : /stale target/,
    );
    assert.equal(yields, 1);
    assert.ok(svg.querySelectorAll("g").length > 0);
  }
});

test("font definitions remain exact while geometry compacts; other CSS stays verbatim", async () => {
  const css = "@font-face { font-family: demo; src: url(data:font/woff2;base64,AA); }";
  const svg = parse("<style>" + css + "</style><g><path d='M1 1'/></g><g><text font-family='demo'>Label</text></g>");
  const text = svg.querySelector("text").outerHTML;
  await compactPreviewSvg(svg);
  assert.equal(svg.querySelector("style").textContent, css);
  assert.equal(svg.querySelectorAll("g").length, 1);
  assert.equal(svg.querySelector("text").outerHTML, text);
  for (const value of [
    "g {fill:red}" + css,
    css + "g {fill:red}",
    css + "path {stroke:red}" + css,
    "@import url(data:text/css,g%7Bfill:red%7D);" + css,
    "@supports (display:grid) {g {fill:red}}" + css,
    "/* comment */" + css,
    "@font-face { src: url('a{b}'); }",
    "@font-face { src: url(x);",
    "@font-face font-family:x;}",
    "@font-face { x: {y} }",
  ]) {
    const doc = parse("<style>" + value + "</style><g><path/></g>"),
      before = doc.outerHTML;
    await compactPreviewSvg(doc);
    assert.equal(doc.outerHTML, before, value);
  }
});
