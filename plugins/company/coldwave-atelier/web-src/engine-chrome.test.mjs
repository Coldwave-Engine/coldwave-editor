import test from "node:test";
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  PINNED_ENGINE,
  ENGINE_CHROME_SELECTORS,
  ENGINE_SIDEBAR_EMPTY_SELECTORS,
  ENGINE_UI_OPTIONS,
  selectEngineTool,
  openEngineLibrary,
  containUIKeyboardEvent,
  localLibraryMenuSource,
} from "./engine-chrome.mjs";

const upstream = process.env.ATELIER_ENGINE_PACKAGE
  ? pathToFileURL(`${process.env.ATELIER_ENGINE_PACKAGE}/`)
  : new URL("./node_modules/@excalidraw/excalidraw/", import.meta.url);
const readUpstream = (file) => readFile(new URL(file, upstream), "utf8");

test("stock chrome overrides require the reviewed engine markup and public API", async () => {
  const metadata = JSON.parse(await readUpstream("package.json"));
  assert.equal(metadata.version, PINNED_ENGINE.version, "Review chrome selectors and APIs before upgrading Excalidraw");
  for (const [file, expected] of Object.entries(PINNED_ENGINE.sources)) {
    const actual = createHash("sha256")
      .update(await readUpstream(file))
      .digest("hex");
    assert.equal(actual, expected, `Review engine chrome compatibility after changing ${file}`);
  }
  const source = await readUpstream("dist/prod/index.js");
  const trigger = source.slice(source.indexOf('className:"sidebar-trigger__label-element"'));
  const browse = source.slice(
    source.indexOf('className:"library-menu-browse-button"'),
    source.indexOf('className:"library-menu-browse-button"') + 450,
  );
  assert.match(browse, /href:/);
  assert.match(browse, /target:"_excalidraw_libraries"/);
  assert.ok(ENGINE_CHROME_SELECTORS.includes(".library-menu-browse-button"));
  assert.match(trigger.slice(0, 180), /children:\[\w+\("input",\{className:"ToolIcon_type_checkbox"/);
  assert.ok(
    ENGINE_CHROME_SELECTORS.includes(".sidebar-trigger__label-element"),
    "Hide the stock checkbox parent, not only its visual sibling",
  );
  for (const selector of ENGINE_CHROME_SELECTORS)
    assert.ok(source.includes(selector.slice(1)), `${selector} no longer exists`);
});

test("visibility overrides stay scoped and preserve populated library content and controls", async () => {
  const css = await readFile(new URL("./EngineChrome.module.css", import.meta.url), "utf8");
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  assert.equal(rules.length, 26, "Review new rules for accidental engine-wide suppression");
  const hiddenSelectors = [];
  for (const [, selectorList, declarations] of rules) {
    const selectors = selectorList
      .trim()
      .split(/,\s*/)
      .map((selector) => selector.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")"));
    for (const selector of selectors) assert.ok(selector.startsWith(".engine :global(.excalidraw"), selector);
    if (!selectorList.includes(".default-sidebar") && !/display\s*:/.test(declarations)) {
      for (const declaration of declarations
        .split(";")
        .map((value) => value.trim())
        .filter(Boolean)) {
        assert.match(declaration, /^[\w-]+: var\(--openidea-[\w-]+\)$/, "Engine colors and fonts must use host tokens");
      }
    }
    if (/display\s*:/.test(declarations)) {
      assert.match(declarations.trim(), /^display: none !important;$/);
      for (const selector of selectors) hiddenSelectors.push(selector.slice(".engine :global(.excalidraw ".length, -1));
    }
  }
  assert.deepEqual(hiddenSelectors, [...ENGINE_CHROME_SELECTORS, ...ENGINE_SIDEBAR_EMPTY_SELECTORS]);
  for (const preserved of [
    ".excalidraw",
    ".layer-ui__wrapper",
    ".sidebar",
    ".default-sidebar",
    ".Modal",
    ".context-menu",
    ".excalidraw-textEditorContainer",
    ".interactive-canvas",
    ".sidebar__dock",
    ".sidebar__close",
    ".library-menu-items-container__grid",
  ]) {
    assert.ok(!hiddenSelectors.includes(preserved), `${preserved} must remain available`);
  }
  assert.ok(ENGINE_SIDEBAR_EMPTY_SELECTORS[0].includes(":not(:has(+ .library-menu-items-container__grid))"));
  assert.ok(ENGINE_SIDEBAR_EMPTY_SELECTORS[1].endsWith("+ div:not([class])"));
  assert.ok(
    ENGINE_SIDEBAR_EMPTY_SELECTORS[2].includes(
      ":not(:has(> .library-menu-items-container__header--excal + .library-menu-items-container__grid))",
    ),
  );
});

test("pinned sidebar structure keeps published grids and reserves the absent Search dock button", async () => {
  const source = await readUpstream("dist/prod/index.js");
  assert.ok(source.includes("docked:s||(r??i.defaultSidebarDockedPreference),onDock:s||t===!1"));
  const publishedStart = source.indexOf(
    'className:"library-menu-items-container__header library-menu-items-container__header--excal"',
  );
  const published = source.slice(publishedStart, publishedStart + 850);
  assert.match(published, /h\.length>0\?\w+\(\w+,\{children:\w+\(\w+,\{itemsRenderedPerBatch:\w+,items:h,/);
  assert.match(published, /:u\.length>0\?\w+\("div",\{style:/);
  assert.match(
    source,
    /className:"library-menu-items__no-items__hint",children:h\.length>0\?\w+\("library\.hint_emptyPrivateLibrary"\):\w+\("library\.hint_emptyLibrary"\)/,
  );
  const css = await readFile(new URL("./EngineChrome.module.css", import.meta.url), "utf8");
  assert.match(css, /height: calc\(var\(--openidea-button-height, 28px\) \+ var\(--openidea-space-2, 8px\)\)/);
  assert.match(css, /flex: 0 0 calc\(2 \* var\(--openidea-button-height, 28px\)\)/);
  assert.match(css, /justify-content: flex-end/);
  const upstreamCss = await readUpstream("dist/prod/index.css");
  assert.match(upstreamCss, /\.excalidraw \.library-unit\{[^}]*width:55px;height:55px/);
  assert.match(css, /grid-template-columns: repeat\(auto-fill, minmax\(55px, 1fr\)\)/);
  assert.match(
    upstreamCss,
    /\.excalidraw \.default-sidebar \.sidebar-triggers\{[^}]*background:var\(--default-bg-color\);border-radius:/,
    "Review the upstream tab capsule before changing its scoped reset",
  );
  const triggerList = css.match(
    /\.engine :global\(\.excalidraw \.default-sidebar \.sidebar-triggers\)\s*\{([^}]+)\}/,
  )?.[1];
  assert.ok(triggerList, "The tab capsule override must stay inside the default sidebar");
  for (const reset of ["margin: 0;", "padding: 0;", "border: 0;", "border-radius: 0;", "background: none;"])
    assert.ok(triggerList.includes(reset), "The compact tab strip must reset " + reset);
  const tab = css.match(
    /\.engine :global\(\.excalidraw \.default-sidebar \.sidebar-triggers \.sidebar-tab-trigger\)\s*\{([^}]+)\}/,
  )?.[1];
  assert.ok(tab, "Tab sizing must outrank the pinned nested engine selector");
  for (const dimension of ["width", "height"])
    assert.ok(
      tab.includes(dimension + ": calc(var(--openidea-button-height, 28px) - var(--openidea-space-1, 4px));"),
      "Compact tabs must track the host button and spacing metrics",
    );
  assert.match(tab, /border-radius: var\(--openidea-radius-control, 4px\)/);
  assert.ok(!css.includes(".sidebar__dock)"), "Do not hide or override the functional Library pin");
});

test("Atelier controls use public tool and library entry points", () => {
  const calls = [];
  const api = new Proxy(
    {},
    {
      get(_target, method) {
        assert.ok(["setActiveTool", "toggleSidebar"].includes(method), `Private engine API accessed: ${method}`);
        return (args) => {
          calls.push([method, args]);
          return true;
        };
      },
    },
  );
  selectEngineTool(api, "image");
  assert.deepEqual(calls.pop(), ["setActiveTool", { type: "image", insertOnCanvasDirectly: false }]);
  assert.equal(ENGINE_UI_OPTIONS.tools.image, true);
  assert.equal(openEngineLibrary(api), true);
  assert.deepEqual(calls.pop(), ["toggleSidebar", { name: "default", tab: "library", force: true }]);
  assert.throws(() => selectEngineTool(api, "magicframe"), TypeError);
  assert.equal(calls.length, 0, "Unsupported tools must not reach the engine");
});

function keyboardFixture(t) {
  const dom = new JSDOM(`<main id="editor">
    <header>
      <button id="header-save">Save</button>
      <input id="property" type="number">
      <div id="menu" role="menu" tabindex="0"><button id="menu-item" role="menuitem">Export</button></div>
    </header>
    <div id="canvas-root" tabindex="0">
      <canvas id="canvas" tabindex="0"></canvas>
      <aside>
        <button id="tab" role="tab">Library</button>
        <button id="close">Close</button>
        <input id="search" type="search">
        <textarea id="ordinary-textarea"></textarea>
        <select id="select"><option>One</option></select>
        <a id="link" href="#local">Local</a>
        <div id="slider" role="slider" tabindex="0"></div>
        <div id="editable" contenteditable="true"></div>
      </aside>
      <textarea id="canvas-text" data-type="wysiwyg"></textarea>
    </div>
  </main>`);
  t.after(() => dom.window.close());
  const { document } = dom.window;
  const delivered = [];
  const editor = document.getElementById("editor");
  for (const type of ["keydown", "keyup"]) {
    editor.addEventListener(type, containUIKeyboardEvent);
    document.addEventListener(type, (event) => delivered.push({ type, key: event.key, target: event.target.id }));
  }
  return {
    document,
    delivered,
    press(id, key, type = "keydown") {
      const target = document.getElementById(id);
      target.focus();
      const event = new dom.window.KeyboardEvent(type, { key, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    },
  };
}

test("keyboard boundary preserves target tab and button handlers without cancelling native defaults", (t) => {
  const fixture = keyboardFixture(t);
  const handled = [];
  fixture.document.getElementById("tab").addEventListener("keydown", (event) => {
    handled.push(event.key);
    if (event.key === "ArrowLeft") event.preventDefault();
  });
  fixture.document.getElementById("close").addEventListener("keydown", (event) => handled.push(event.key));
  assert.equal(fixture.press("tab", "ArrowLeft").defaultPrevented, true, "Radix-style target handling still runs");
  assert.equal(fixture.press("close", "Enter").defaultPrevented, false, "Native button activation remains available");
  assert.equal(fixture.press("close", " ").defaultPrevented, false);
  assert.deepEqual(handled, ["ArrowLeft", "Enter", " "]);
  assert.deepEqual(fixture.delivered, [], "The canvas document listener must not receive control keys");
});

test("keyboard boundary shields header, menus and form controls from global canvas keydown and keyup", (t) => {
  const fixture = keyboardFixture(t);
  for (const id of [
    "header-save",
    "property",
    "menu",
    "menu-item",
    "search",
    "ordinary-textarea",
    "select",
    "link",
    "slider",
    "editable",
  ]) {
    for (const type of ["keydown", "keyup"]) {
      for (const key of ["ArrowLeft", "Enter", " ", "Delete", "v"]) {
        assert.equal(fixture.press(id, key, type).defaultPrevented, false);
      }
    }
  }
  assert.deepEqual(fixture.delivered, []);
});

test("keyboard boundary leaves canvas and Excalidraw text editing events untouched", (t) => {
  const fixture = keyboardFixture(t);
  for (const id of ["canvas-root", "canvas", "canvas-text"]) {
    for (const type of ["keydown", "keyup"]) {
      for (const key of ["ArrowLeft", "Enter", " ", "Backspace"]) {
        const previous = fixture.delivered.length;
        assert.equal(fixture.press(id, key, type).defaultPrevented, false);
        assert.deepEqual(fixture.delivered[previous], { type, key, target: id });
      }
    }
  }
});

test("keyboard boundary preserves Escape dismissal and modifier releases after control focus changes", (t) => {
  const fixture = keyboardFixture(t);
  for (const type of ["keydown", "keyup"]) {
    const previous = fixture.delivered.length;
    assert.equal(fixture.press("close", "Escape", type).defaultPrevented, false);
    assert.deepEqual(fixture.delivered[previous], { type, key: "Escape", target: "close" });
  }
  for (const key of ["Shift", "Alt", "Control", "Meta"]) {
    const previous = fixture.delivered.length;
    assert.equal(fixture.press("header-save", key, "keyup").defaultPrevented, false);
    assert.deepEqual(fixture.delivered[previous], { type: "keyup", key, target: "header-save" });
  }
});

test("local library build removes unavailable file/network actions and retains reset/remove", async () => {
  const source = await readUpstream("dist/prod/index.js");
  const result = localLibraryMenuSource(source);
  for (const id of ["lib-dropdown--load", "lib-dropdown--export", "lib-dropdown--remove"])
    assert.ok(!result.includes(id), id);
  assert.ok(result.includes("onSelect:()=>u(!0),icon:Ot,children:b"), "Retain the engine reset/remove confirmation");
  assert.ok(
    result.includes('children:[f.length>0&&R(),o.length>0&&Mt("div",{className:"library-actions-counter"'),
    "An empty library has no empty menu trigger",
  );
  assert.throws(
    () => localLibraryMenuSource(source.replace("lib-dropdown--load", "changed-load")),
    /Pinned library menu changed/,
  );
  assert.throws(() => localLibraryMenuSource(source + source), /Pinned library menu changed/);
});
