import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const pointerSource = await readFile(new URL("./agent_pointer.js", import.meta.url), "utf8");
const observerSource = await readFile(new URL("./observer.js", import.meta.url), "utf8");
const interactionPath = new URL("./interaction.js", import.meta.url);
const interactionSource = existsSync(interactionPath) ? await readFile(interactionPath, "utf8") : "undefined";
function fixture(
  body = '<button id="run">Increment</button><input id="text" aria-label="Name"><input id="secret" type="password">',
  reduced = false,
) {
  const dom = new JSDOM("<!doctype html><html><body>" + body + "</body></html>", {
    url: "http://127.0.0.1:3000/",
    runScripts: "outside-only",
    virtualConsole: new VirtualConsole(),
  });
  const page = dom.window;
  let shifted = 0;
  page.Element.prototype.getBoundingClientRect = function () {
    const left = 40 + shifted,
      top = this.id === "text" ? 100 : this.id === "secret" ? 160 : 40;
    return { x: left, y: top, left, top, width: 120, height: 32, right: left + 120, bottom: top + 32 };
  };
  page.matchMedia = () => ({ matches: reduced });
  page.document.elementFromPoint = (_x, y) =>
    page.document.querySelector(y > 150 ? "#secret" : y > 90 ? "#text" : "#run") ||
    page.document.body.firstElementChild;
  page.eval(
    "(() => {const createAgentPointer = " +
      pointerSource +
      ";const createInteraction = " +
      interactionSource +
      ";" +
      observerSource +
      "})();",
  );
  const observer = page.__coldwaveBrowserObserver;
  const actions = observer.interaction;
  const ref = (id) =>
    observer
      .inspect("snapshot-" + id)
      .inspection.nodes.find((n) => n.name === id || n.name === { run: "Increment", text: "Name", secret: "" }[id])
      ?.elementRef;
  const prepare = (id, kind = "click") => {
    const snapshot = observer.inspect("snapshot");
    const el = page.document.getElementById(id);
    const nodes = [...page.document.querySelectorAll("button,input,textarea,select,h1")];
    return actions.prepare(snapshot.inspection.nodes[nodes.indexOf(el)].elementRef, kind);
  };
  return {
    dom,
    page,
    observer,
    actions,
    prepare,
    ref,
    shift: (value) => {
      shifted = value;
    },
  };
}
function okay(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}
test("inspection remains bounded and does not expose password values", () => {
  const f = fixture();
  f.page.document.querySelector("#secret").value = "TOP-SECRET";
  assert.equal(JSON.stringify(f.observer.inspect("control")).includes("TOP-SECRET"), false);
  f.dom.window.close();
});
test("click dispatches the actual element handler once and consumes the reference", () => {
  const f = fixture();
  let clicks = 0;
  f.page.document.querySelector("#run").addEventListener("click", () => clicks++);
  const prepared = okay(f.prepare("run"));
  okay(f.actions.move(prepared.id, 1));
  okay(f.actions.commit(prepared.id));
  assert.equal(clicks, 1);
  assert.equal(f.actions.commit(prepared.id).ok, false);
  assert.equal(clicks, 1);
  f.dom.window.close();
});
test("type replaces text through the native setter and real input/change events without echoing it", () => {
  const f = fixture();
  const input = f.page.document.querySelector("#text");
  input.value = "old";
  const seen = [];
  for (const name of ["beforeinput", "input", "change"])
    input.addEventListener(name, () => seen.push([name, input.value]));
  const prepared = okay(f.prepare("text", "type"));
  const reply = okay(f.actions.commit(prepared.id, "synthetic replacement"));
  assert.equal(input.value, "synthetic replacement");
  assert.deepEqual(
    seen.map((e) => e[0]),
    ["beforeinput", "input", "change"],
  );
  assert.equal(JSON.stringify(reply).includes("synthetic replacement"), false);
  f.dom.window.close();
});
test("password text never appears in receipts, cursor labels or the next snapshot", () => {
  const f = fixture();
  const prepared = okay(f.prepare("secret", "type"));
  const reply = okay(f.actions.commit(prepared.id, "PRIVATE-TEXT"));
  assert.equal(f.page.document.querySelector("#secret").value, "PRIVATE-TEXT");
  assert.equal(JSON.stringify(reply).includes("PRIVATE-TEXT"), false);
  assert.equal(f.page.document.body.textContent.includes("PRIVATE-TEXT"), false);
  assert.equal(JSON.stringify(f.observer.inspect("after")).includes("PRIVATE-TEXT"), false);
  f.dom.window.close();
});
test("the visible cursor follows bounded actual action positions and ignores reduced motion travel", () => {
  for (const reduced of [false, true]) {
    const f = fixture(undefined, reduced);
    const before = f.observer.inspect("before").revision;
    const p = okay(f.prepare("run"));
    assert.equal(p.reducedMotion, reduced);
    okay(f.actions.move(p.id, 0.5));
    const marker = f.page.document.querySelector("[data-coldwave-agent-pointer]");
    assert.ok(marker);
    assert.equal(marker.getAttribute("aria-hidden"), "true");
    assert.equal(marker.style.pointerEvents, "none");
    assert.equal(f.observer.state().revision, before);
    f.actions.clear(p.id);
    assert.equal(f.page.document.querySelector("[data-coldwave-agent-pointer]"), null);
    f.dom.window.close();
  }
});
test("a mutation before dispatch refuses the old target and clears the visible cursor", () => {
  const f = fixture();
  let clicks = 0;
  f.page.document.querySelector("#run").onclick = () => clicks++;
  const p = okay(f.prepare("run"));
  f.page.document.querySelector("#run").setAttribute("aria-label", "Changed");
  assert.equal(f.actions.commit(p.id).ok, false);
  assert.equal(clicks, 0);
  assert.equal(f.page.document.querySelector("[data-coldwave-agent-pointer]"), null);
  f.dom.window.close();
});
test("replacement and layout-only movement cannot redirect a prepared click", () => {
  for (const mode of ["replace", "move"]) {
    const f = fixture();
    let clicks = 0;
    const p = okay(f.prepare("run"));
    if (mode === "replace") {
      const next = f.page.document.querySelector("#run").cloneNode(true);
      next.onclick = () => clicks++;
      f.page.document.querySelector("#run").replaceWith(next);
    } else {
      f.page.document.querySelector("#run").onclick = () => clicks++;
      f.shift(25);
    }
    assert.equal(f.actions.commit(p.id).ok, false);
    assert.equal(clicks, 0);
    f.dom.window.close();
  }
});
test("an occluding overlay prevents both pointer movement and dispatch", () => {
  const f = fixture();
  const p = okay(f.prepare("run"));
  f.page.document.elementFromPoint = () => f.page.document.body;
  assert.equal(f.actions.move(p.id, 1).ok, false);
  assert.equal(f.actions.commit(p.id).ok, false);
  f.dom.window.close();
});
test("disabled, readonly, hidden, inert and unsupported controls fail actionably", () => {
  for (const attrs of ["disabled", "readonly", 'style="display:none"', "inert"]) {
    const f = fixture('<input id="text" aria-label="Name" ' + attrs + ">");
    const p = f.prepare("text", "type");
    assert.equal(p.ok, false);
    assert.ok(p.error.length > 10);
    f.dom.window.close();
  }
  for (const attrs of ['type="file"', 'type="color"', 'type="date"', 'type="number"']) {
    const f = fixture('<input id="text" aria-label="Name" ' + attrs + ">");
    const p = f.prepare("text", "type");
    assert.equal(p.ok, false);
    assert.match(p.error, /manual|supported/i);
    f.dom.window.close();
  }
});
test("prevented beforeinput does not alter text or claim success", () => {
  const f = fixture();
  const input = f.page.document.querySelector("#text");
  input.value = "keep";
  input.addEventListener("beforeinput", (e) => e.preventDefault());
  const p = okay(f.prepare("text", "type"));
  const result = f.actions.commit(p.id, "replace");
  assert.equal(result.ok, false);
  assert.equal(input.value, "keep");
  f.dom.window.close();
});
test("cancelled tickets cannot dispatch and stale cleanup cannot erase a newer action", () => {
  const f = fixture();
  let clicks = 0;
  f.page.document.querySelector("#run").onclick = () => clicks++;
  const first = okay(f.prepare("run"));
  f.actions.clear(first.id);
  assert.equal(f.actions.commit(first.id).ok, false);
  const second = okay(f.prepare("run"));
  f.actions.clear(first.id);
  okay(f.actions.commit(second.id));
  assert.equal(clicks, 1);
  f.dom.window.close();
});
test("long text and unsupported actions are rejected without reflecting their arguments", () => {
  const f = fixture();
  assert.equal(f.prepare("run", "evaluate").ok, false);
  const p = okay(f.prepare("text", "type"));
  const value = "x".repeat(16385);
  const result = f.actions.commit(p.id, value);
  assert.equal(result.ok, false);
  assert.ok(JSON.stringify(result).length < 300);
  assert.equal(f.page.document.querySelector("#text").value, "");
  f.dom.window.close();
});

test("untrusted thrown messages never leak input text through the result", () => {
  const f = fixture();
  f.page.document.querySelector("#run").click = () => {
    throw Error("Browser PRIVATE-CREDENTIAL");
  };
  const p = okay(f.prepare("run"));
  const result = f.actions.commit(p.id);
  assert.equal(result.ok, false);
  assert.equal(JSON.stringify(result).includes("PRIVATE-CREDENTIAL"), false);
  f.dom.window.close();
});
test("focus and beforeinput replacement cannot edit a different element", () => {
  for (const event of ["focus", "beforeinput"]) {
    const f = fixture();
    const old = f.page.document.querySelector("#text");
    old.addEventListener(event, () => old.replaceWith(old.cloneNode(true)), { once: true });
    const p = okay(f.prepare("text", "type"));
    const result = f.actions.commit(p.id, "must-not-land");
    assert.equal(result.ok, false);
    assert.equal(f.page.document.querySelector("#text").value, "");
    f.dom.window.close();
  }
});
test("caller-known cancellation ticket cleans up even if prepare acknowledgement is lost", () => {
  const f = fixture();
  okay(f.actions.prepare(f.ref("run"), "click", 823));
  f.actions.clear(823);
  assert.equal(f.page.document.querySelector("[data-coldwave-agent-pointer]"), null);
  assert.equal(f.actions.commit(823).ok, false);
  f.dom.window.close();
});

test("a page-hidden or removed action cursor prevents unobserved dispatch", () => {
  for (const change of ["remove", "hide"]) {
    const f = fixture();
    let clicks = 0;
    f.page.document.querySelector("#run").onclick = () => clicks++;
    const p = okay(f.prepare("run"));
    const cursor = f.page.document.querySelector("[data-coldwave-agent-pointer]");
    if (change === "remove") cursor.remove();
    else cursor.style.opacity = "0";
    assert.equal(f.actions.commit(p.id).ok, false);
    assert.equal(clicks, 0);
    f.dom.window.close();
  }
});
test("transparent controls and containers are not treated as visible actions", () => {
  for (const body of [
    '<button id="run" style="opacity:0">Increment</button>',
    '<div style="opacity:0"><button id="run">Increment</button></div>',
  ]) {
    const f = fixture(body);
    assert.equal(f.prepare("run").ok, false);
    f.dom.window.close();
  }
});

test("text entry respects control length limits and does not silently sanitize the requested value", () => {
  for (const [attrs, value] of [
    ['maxlength="3"', "longer"],
    ['type="text"', "two\nlines"],
    ['type="email"', "  person@example.test  "],
  ]) {
    const f = fixture('<input id="text" aria-label="Name" ' + attrs + ">");
    const input = f.page.document.querySelector("#text");
    input.value = "old";
    const p = okay(f.prepare("text", "type"));
    const result = f.actions.commit(p.id, value);
    assert.equal(result.ok, false);
    assert.equal(input.value, "old");
    f.dom.window.close();
  }
});

test("the first action appears at its exact target; only real prior actions define travel", () => {
  const f = fixture();
  const first = okay(f.prepare("run"));
  let pointer = f.page.document.querySelector("[data-coldwave-agent-pointer]");
  assert.equal(Number.parseFloat(pointer.style.left) + 1, 100);
  assert.equal(Number.parseFloat(pointer.style.top) + 1, 56);
  okay(f.actions.commit(first.id));
  const next = okay(f.prepare("text", "type"));
  pointer = f.page.document.querySelector("[data-coldwave-agent-pointer]");
  assert.equal(Number.parseFloat(pointer.style.top) + 1, 56);
  okay(f.actions.move(next.id, 0.5));
  assert.equal(Number.parseFloat(pointer.style.top) + 1, 86);
  okay(f.actions.move(next.id, 1));
  assert.equal(Number.parseFloat(pointer.style.top) + 1, 116);
  assert.equal(pointer.dataset.action, "type");
  assert.equal(pointer.textContent, "");
  f.actions.clear(next.id);
  f.dom.window.close();
});

test("reduced motion goes straight to the current target and cancellation removes its indicator", () => {
  const f = fixture(undefined, true);
  const first = okay(f.prepare("run"));
  okay(f.actions.commit(first.id));
  const next = okay(f.prepare("text", "type"));
  const pointer = f.page.document.querySelector("[data-coldwave-agent-pointer]");
  assert.equal(Number.parseFloat(pointer.style.top) + 1, 116);
  okay(f.actions.move(next.id, 0.1));
  assert.equal(Number.parseFloat(pointer.style.top) + 1, 116);
  f.actions.clear(next.id);
  assert.equal(pointer.isConnected, false);
  assert.equal(f.actions.commit(next.id, "must not land").ok, false);
  assert.equal(f.page.document.querySelector("#text").value, "");
  f.dom.window.close();
});

test("a rejected edit cannot manufacture a new previous action position", () => {
  const f = fixture();
  const first = okay(f.prepare("run"));
  okay(f.actions.commit(first.id));
  f.page.document.querySelector("#text").maxLength = 2;
  const rejected = okay(f.prepare("text", "type"));
  assert.equal(f.actions.commit(rejected.id, "too long").ok, false);
  const next = okay(f.prepare("secret", "type"));
  const pointer = f.page.document.querySelector("[data-coldwave-agent-pointer]");
  assert.equal(Number.parseFloat(pointer.style.top) + 1, 56);
  f.actions.clear(next.id);
  f.dom.window.close();
});

for (const reduced of [false, true]) {
  test(`pointer halo respects reduced motion=${reduced} and disappears on invalidation`, () => {
    const f = fixture(undefined, reduced);
    const animations = [];
    f.page.Element.prototype.animate = function (frames, options) {
      animations.push({ frames, options });
      return { cancel() {} };
    };
    const p = okay(f.prepare("run"));
    const marker = f.page.document.querySelector("[data-coldwave-agent-pointer]");
    assert.equal(marker.querySelector("svg").getAttribute("viewBox"), "0 0 26 33");
    assert.equal(marker.querySelector("svg").getAttribute("width"), "26");
    assert.equal(marker.querySelector("svg").getAttribute("height"), "33");
    assert.ok(marker.querySelector("path").getAttribute("d").startsWith("M1 1"));
    assert.equal(animations.length, reduced ? 0 : 1);
    if (!reduced) assert.equal(animations[0].options.duration, 180);
    f.actions.clear(p.id);
    assert.equal(f.page.document.querySelector("[data-coldwave-agent-pointer]"), null);
    assert.equal(f.actions.commit(p.id).ok, false);
    f.dom.window.close();
  });
}
