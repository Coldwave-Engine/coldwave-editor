// Review the public API and scoped selectors together when upgrading the engine.
export const PINNED_ENGINE = Object.freeze({
  version: "0.18.0",
  sources: Object.freeze({
    "dist/prod/index.js": "6ed19fd70ef6ecbdafc47b66a405910c9a6e5982c72f2f4d3d94f37da8b6ad77",
    "dist/prod/index.css": "e72092760bae272ebe075bdadaff7f82909d318c5d819313185b19e99be31e49",
    "dist/types/excalidraw/types.d.ts": "61681bd17da86a0b811242e83cd8e1f6c7f168a14806c8ca587390e24815486a",
    "dist/types/excalidraw/components/App.d.ts": "46ce3725828e630e4ea29d86f8991503544b5fadb673755d29f4d3bbbc95959f",
    "dist/types/excalidraw/data/library.d.ts": "b8ec7c5251237d1c16cb0894ef5b3594cc0e5f66d558f474770a809446e9b11f",
  }),
});

export const ENGINE_CHROME_SELECTORS = Object.freeze([
  ".App-menu_top__left",
  ".shapes-section",
  ".sidebar-trigger__label-element",
  ".App-top-bar",
  ".App-bottom-bar",
  ".layer-ui__wrapper__footer",
  ".welcome-screen-center",
  ".welcome-screen-decor",
  ".library-menu-browse-button",
]);

// Published content keeps its heading and grid; only the empty upstream branch is hidden.
export const ENGINE_SIDEBAR_EMPTY_SELECTORS = Object.freeze([
  ".default-sidebar .library-menu-items-container__header--excal:not(:has(+ .library-menu-items-container__grid))",
  ".default-sidebar .library-menu-items-container__header--excal + div:not([class])",
  ".default-sidebar .library-menu-items-container__items:not(:has(> .library-menu-items-container__header--excal + .library-menu-items-container__grid)) .library-menu-items__no-items__hint",
]);

const toolTypes = new Set([
  "selection",
  "hand",
  "rectangle",
  "diamond",
  "ellipse",
  "arrow",
  "line",
  "freedraw",
  "text",
  "eraser",
  "image",
]);

export const ENGINE_UI_OPTIONS = Object.freeze({
  canvasActions: Object.freeze({
    loadScene: false,
    saveToActiveFile: false,
    export: false,
    saveAsImage: false,
    toggleTheme: false,
  }),
  tools: Object.freeze({ image: true }),
});

export function selectEngineTool(api, type) {
  if (!toolTypes.has(type)) throw new TypeError(`Unsupported Atelier tool: ${type}`);
  api.setActiveTool(type === "image" ? { type, insertOnCanvasDirectly: false } : { type });
}

export function openEngineLibrary(api) {
  return api.toggleSidebar({ name: "default", tab: "library", force: true });
}

const UI_KEYBOARD_TARGETS = [
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
  ...[
    "button",
    "tab",
    "menu",
    "menuitem",
    "menuitemradio",
    "menuitemcheckbox",
    "combobox",
    "listbox",
    "option",
    "slider",
    "spinbutton",
    "checkbox",
    "radio",
    "switch",
    "textbox",
  ].map((role) => `[role="${role}"]`),
].join(",");
const MODIFIER_KEYS = new Set(["Shift", "Alt", "Control", "Meta"]);

// With global engine keyboard handling, target controls run before this bubble boundary.
export function containUIKeyboardEvent(event) {
  if (event.key === "Escape" || (event.type === "keyup" && MODIFIER_KEYS.has(event.key))) return;
  const target = event.target;
  if (!target?.closest || target.closest('[data-type="wysiwyg"]')) return;
  if (target.closest(UI_KEYBOARD_TARGETS)) event.stopPropagation();
}

// The pinned engine has no public slot for individual built-in library actions.
// Keep its local Reset/Remove behavior, while all file operations use our host bridge.
export function localLibraryMenuSource(source) {
  const replacements = [
    [
      "Mt(Ce.Trigger,{onToggle:()=>m(!c),children:yf})",
      'Mt(Ce.Trigger,{onToggle:()=>m(!c),title:g("buttons.menu"),"aria-label":g("buttons.menu"),"aria-haspopup":"menu","aria-expanded":c,children:yf})',
    ],
    ['!h&&Mt(Ce.Item,{onSelect:_,icon:Qn,"data-testid":"lib-dropdown--load",children:g("buttons.load")})', "null"],
    [
      '!!f.length&&Mt(Ce.Item,{onSelect:k,icon:rn,"data-testid":"lib-dropdown--export",children:g("buttons.export")})',
      "null",
    ],
    [
      'h&&Mt(Ce.Item,{icon:Cb,onSelect:()=>T(!0),"data-testid":"lib-dropdown--remove",children:g("buttons.publishLibrary")})',
      "null",
    ],
    [
      'children:[R(),o.length>0&&Mt("div",{className:"library-actions-counter"',
      'children:[f.length>0&&R(),o.length>0&&Mt("div",{className:"library-actions-counter"',
    ],
  ];
  let next = source;
  for (const [before, after] of replacements) {
    if (next.split(before).length !== 2) throw new Error("Pinned library menu changed; review local library actions");
    next = next.replace(before, after);
  }
  return next;
}
