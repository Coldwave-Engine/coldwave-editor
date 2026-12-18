import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM, VirtualConsole } from "jsdom";

const source = await readFile(new URL("./observer.js", import.meta.url), "utf8");
function fixture(body = '<button>Save</button><input type="password" value="not-observed">') {
  const dom = new JSDOM(`<!doctype html><html><head><title>Fixture</title></head><body>${body}</body></html>`, {
    url: "http://localhost:3000/",
    runScripts: "outside-only",
    virtualConsole: new VirtualConsole(),
  });
  dom.window.Element.prototype.getBoundingClientRect = () => ({
    x: 2,
    y: 4,
    width: 40,
    height: 20,
    bottom: 24,
    right: 42,
    top: 4,
    left: 2,
  });
  dom.window.eval(source);
  return { dom, page: dom.window, observer: dom.window.__coldwaveBrowserObserver };
}

test("observations bound nodes and console without input values", () => {
  const { dom, page, observer } = fixture(
    '<input type="password" value="not-observed">' + "<button>Save</button>".repeat(300),
  );
  for (let i = 0; i < 120; i++) page.console.log("x".repeat(4000));
  const snapshot = observer.inspect("snap-a");
  assert.equal(snapshot.inspection.nodes.length, 160);
  assert.equal(snapshot.inspection.console.length, 80);
  assert.ok(snapshot.inspection.console.every((entry) => entry.text.length <= 1024));
  assert.equal(JSON.stringify(snapshot).includes("not-observed"), false);
  assert.equal(snapshot.inspection.nodes[0].elementRef, "snap-a:0");
  dom.window.close();
});

test("pending DOM mutations reject old references before observer delivery", () => {
  const { dom, page, observer } = fixture();
  const ref = observer.inspect("snap-a").inspection.nodes[0].elementRef;
  page.document.querySelector("button").setAttribute("aria-label", "Changed");
  assert.equal(observer.annotate(ref), false);
  assert.ok(observer.state().revision > 0);
  dom.window.close();
});

test("detached nodes cannot be annotated", () => {
  const { dom, page, observer } = fixture();
  const ref = observer.inspect("snap-a").inspection.nodes[0].elementRef;
  page.document.querySelector("button").remove();
  assert.equal(observer.annotate(ref), false);
  dom.window.close();
});

test("annotations do not invalidate the snapshot and old snapshot refs are revoked", async () => {
  const { dom, observer } = fixture();
  const before = observer.inspect("snap-a");
  assert.equal(observer.annotate(before.inspection.nodes[0].elementRef), true);
  await Promise.resolve();
  assert.equal(observer.state().revision, before.revision);
  assert.equal(observer.annotate(before.inspection.nodes[0].elementRef), true);
  observer.inspect("snap-b");
  assert.equal(observer.annotate(before.inspection.nodes[0].elementRef), false);
  dom.window.close();
});

test("same-URL history transitions and viewport changes invalidate observations", () => {
  const { dom, page, observer } = fixture();
  const before = observer.inspect("snap-a");
  page.history.pushState({ step: 1 }, "", "/");
  const after = observer.state();
  assert.equal(after.navigation, 1);
  const nextDocument = observer.inspect("after-history");
  assert.equal(nextDocument.token, before.token);
  assert.equal(nextDocument.navigation, 1);
  assert.equal(before.navigation, 0);
  assert.ok(after.revision > before.revision);
  assert.equal(observer.annotate(before.inspection.nodes[0].elementRef), false);
  const next = observer.inspect("snap-b");
  page.dispatchEvent(new page.Event("scroll"));
  assert.equal(observer.annotate(next.inspection.nodes[0].elementRef), false);
  dom.window.close();
});
