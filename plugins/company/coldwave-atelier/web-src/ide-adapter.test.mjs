import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createDocument, serializeDocument, parseDocument, LIMITS } from "./core.mjs";
import { diffScenes, reduceTransaction } from "./transactions.mjs";
import { openDocumentAdapter } from "./ide-adapter.mjs";

function fixture() {
  let state = {
    target: "t1",
    frameId: "f1",
    generation: "g1",
    version: 0,
    text: serializeDocument(createDocument("d1")),
    readOnly: false,
    name: "a.atelier.json",
    dirty: false,
  };
  const hooks = {};
  const edits = [];
  return {
    edits,
    hooks,
    get state() {
      return state;
    },
    async get() {
      return { ...state };
    },
    onChange(fn) {
      hooks.change = fn;
      return () => {};
    },
    onFlush(fn) {
      hooks.flush = fn;
      return () => {};
    },
    onResume(fn) {
      hooks.resume = fn;
      return () => {};
    },
    onCheckpoint(fn) {
      hooks.checkpoint = fn;
      return () => {};
    },
    async setPending(value) {
      hooks.pending = value;
    },
    async replace(version, text, options) {
      assert.equal(version, state.version);
      assert.equal(options.generation, state.generation);
      edits.push({ text, options });
      state = { ...state, text, version: version + 1, dirty: true };
      hooks.change(state);
      return { generation: state.generation, version: state.version };
    },
    external(text) {
      state = { ...state, text, version: state.version + 1 };
      hooks.change(state);
    },
    async save() {},
    async undo() {},
    async redo() {},
  };
}
const scene = (id) => ({ elements: [{ id, x: 1 }], assets: [] });

test("Save immediately after Redo waits for history and saves the restored scene", async () => {
  const host = fixture(),
    calls = [];
  let release,
    busy = false,
    saved;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  host.redo = async () => {
    busy = true;
    calls.push("redo:start");
    await gate;
    const restored = createDocument("d1");
    restored.scene = scene("restored");
    host.external(serializeDocument(restored));
    busy = false;
    calls.push("redo:done");
  };
  host.save = async () => {
    if (busy) throw Object.assign(new Error("Wait for the document"), { code: "busy" });
    calls.push("save");
    saved = parseDocument(host.state.text);
  };
  const adapter = await openDocumentAdapter(host);
  const done = Promise.allSettled([adapter.history("redo"), adapter.save()]);
  await Promise.resolve();
  release();
  assert.deepEqual(
    (await done).map((result) => result.status),
    ["fulfilled", "fulfilled"],
  );
  assert.deepEqual(calls, ["redo:start", "redo:done", "save"]);
  assert.equal(saved.scene.elements[0].id, "restored");
  adapter.dispose();
});

test("a failed history request does not poison a later Save and disposed queued requests never reach the host", async () => {
  const host = fixture();
  let saves = 0,
    release;
  host.undo = async () => {
    throw Object.assign(new Error("History failed"), { code: "io" });
  };
  host.save = async () => {
    saves++;
  };
  const adapter = await openDocumentAdapter(host);
  const results = await Promise.allSettled([adapter.history("undo"), adapter.save()]);
  assert.equal(results[0].reason.code, "io");
  assert.equal(results[1].status, "fulfilled");
  assert.equal(saves, 1);
  host.redo = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const history = adapter.history("redo");
  await Promise.resolve();
  const saved = adapter.save();
  const stopped = assert.rejects(saved, { code: "disposed" });
  adapter.dispose();
  release();
  await history;
  await stopped;
  assert.equal(saves, 1);
});

test("many staged pointer states flush once and carry transaction boundary identity", async () => {
  const host = fixture();
  const adapter = await openDocumentAdapter(host);
  for (let x = 0; x < 50; x++) adapter.stageScene({ elements: [{ id: "a", x }], assets: [] });
  assert.equal(host.edits.length, 0);
  assert.equal(host.hooks.pending, true);
  await adapter.flush();
  assert.equal(host.edits.length, 1);
  assert.equal(host.hooks.pending, false);
  assert.equal(parseDocument(host.edits[0].text).scene.elements[0].x, 49);
  assert.ok(host.edits[0].options.transactionId);
});

test("flush freezes admission, drains the text gesture, and resume reenables edits", async () => {
  const host = fixture();
  let adapter;
  adapter = await openDocumentAdapter(host, { beforeFlush: async () => adapter.stageScene(scene("text")) });
  await host.hooks.flush({ reason: "close", requestId: "1" });
  assert.equal(adapter.snapshot().frozen, true);
  assert.equal(host.edits.length, 1);
  assert.throws(() => adapter.stageScene(scene("late")), { code: "read-only" });
  host.hooks.resume();
  adapter.stageScene(scene("next"));
  assert.equal(adapter.snapshot().pending, true);
});

test("external change retains recovery and oversized draft preserves previous staged scene", async () => {
  const host = fixture();
  const adapter = await openDocumentAdapter(host);
  adapter.stageScene(scene("recover"));
  assert.throws(() => adapter.stageScene({ elements: [{ id: "large", text: "x".repeat(LIMITS.bytes) }], assets: [] }), {
    code: "limit",
  });
  assert.equal(parseDocument(adapter.recoveryText()).scene.elements[0].id, "recover");
  host.external(serializeDocument(createDocument("d1")));
  await assert.rejects(adapter.flush(), { code: "conflict" });
  assert.equal(parseDocument(adapter.recoveryText()).scene.elements[0].id, "recover");
  assert.equal(host.edits.length, 0);
});

test("save metadata at the same version clears dirty without editing scene", async () => {
  const host = fixture();
  const adapter = await openDocumentAdapter(host);
  adapter.stageScene(scene("a"));
  await adapter.flush();
  await host.hooks.checkpoint({ kind: "saved", state: { ...host.state, dirty: false } });
  assert.equal(adapter.snapshot().dirty, false);
  assert.equal(host.edits.length, 1);
});

test("the first document handshake completes before lifecycle registration", async () => {
  const host = fixture();
  let connected = false;
  const get = host.get.bind(host),
    register = host.onFlush.bind(host);
  host.get = async () => {
    await Promise.resolve();
    connected = true;
    return get();
  };
  host.onFlush = (handler) => {
    assert.equal(connected, true);
    return register(handler);
  };
  const adapter = await openDocumentAdapter(host);
  adapter.dispose();
});

test("staged recovery matches normalized scene transactions and retains external-conflict recovery", async () => {
  const host = fixture();
  const recovery = [];
  const adapter = await openDocumentAdapter(host, { onDraft: (text) => recovery.push(text) });
  const base = parseDocument(host.state.text);
  const scenes = [
    {
      elements: [
        { id: "a", x: 1 },
        { id: "b", y: 2 },
      ],
      assets: [],
    },
    {
      elements: [
        { id: "b", y: 4 },
        { id: "a", x: 3 },
      ],
      assets: [],
      settings: { gridSize: 30 },
    },
    { elements: [{ id: "a", x: 4 }], assets: [], settings: {} },
    { elements: [], assets: [] },
  ];
  for (const scene of scenes) {
    adapter.stageScene(scene);
    const expected = reduceTransaction(base, diffScenes(base.scene, scene));
    const text = adapter.recoveryText();
    assert.equal(text, recovery.at(-1));
    assert.deepEqual(text === null ? base : parseDocument(text), expected);
  }
  adapter.stageScene(scenes[1]);
  const before = adapter.recoveryText();
  const callerCopy = adapter.snapshot();
  callerCopy.document.scene.elements.push({ id: "external", x: 1 });
  assert.equal(adapter.recoveryText(), before);
  assert.throws(() => adapter.stageScene({ elements: [{ id: "a", text: "x".repeat(LIMITS.bytes) }], assets: [] }), {
    code: "limit",
  });
  assert.equal(adapter.recoveryText(), before);
  host.external(serializeDocument(createDocument("other")));
  assert.equal(adapter.recoveryText(), before);
  await assert.rejects(adapter.flush(), { code: "conflict" });
  await adapter.discardDraft();
  assert.equal(adapter.recoveryText(), null);
  adapter.dispose();
});

test("a staged recovery rebases after an in-flight acknowledgement without leaking stale cache", async () => {
  const host = fixture(),
    releases = [];
  const replace = host.replace.bind(host);
  host.replace = async (...args) => {
    await new Promise((resolve) => releases.push(resolve));
    return replace(...args);
  };
  const adapter = await openDocumentAdapter(host);
  adapter.stageScene({ elements: [{ id: "a", x: 1 }], assets: [] });
  const work = adapter.flush();
  await Promise.resolve();
  adapter.stageScene({ elements: [{ id: "a", x: 2 }], assets: [] });
  releases[0]();
  while (releases.length < 2) await new Promise((resolve) => setImmediate(resolve));
  const recovery = parseDocument(adapter.recoveryText());
  assert.equal(recovery.revision, 2);
  assert.equal(recovery.scene.elements[0].x, 2);
  releases[1]();
  await work;
  assert.equal(adapter.recoveryText(), null);
  assert.equal(parseDocument(host.state.text).scene.elements[0].x, 2);
  assert.equal(parseDocument(host.state.text).revision, 2);
  adapter.dispose();
});

test("prepared renderer and tool changes retain the final byte cap when revision grows", async () => {
  const host = fixture(),
    base = createDocument("limit");
  base.revision = 9;
  base.scene.elements = [{ id: "a", x: 1, padding: "" }];
  base.scene.elements[0].padding = "x".repeat(LIMITS.bytes - new TextEncoder().encode(JSON.stringify(base)).length);
  const text = serializeDocument(base);
  assert.equal(new TextEncoder().encode(text).length, LIMITS.bytes);
  const adapter = await openDocumentAdapter(host);
  host.external(text);
  const changed = { ...base.scene.elements[0], x: 2 };
  await assert.rejects(
    adapter.commit([{ op: "put", element: changed }], {
      base: { generation: host.state.generation, version: host.state.version },
      transactionId: "size-guard",
    }),
    { code: "limit" },
  );
  assert.equal(host.edits.length, 0);
  assert.throws(() => adapter.stageScene({ elements: [changed], assets: [] }), { code: "limit" });
  assert.equal(adapter.snapshot().pending, false);
  assert.equal(adapter.recoveryText(), null);
  assert.equal(host.state.text, text);
  adapter.dispose();
});

test("renderer object-key ordering alone remains a clean no-op", async () => {
  const host = fixture(),
    base = createDocument("key-order");
  base.scene.elements = [{ id: "a", nested: { x: 1, y: 2 } }];
  const adapter = await openDocumentAdapter(host);
  host.external(serializeDocument(base));
  adapter.stageScene({ assets: [], elements: [{ nested: { y: 2, x: 1 }, id: "a" }] });
  await adapter.flush();
  assert.equal(adapter.snapshot().pending, false);
  assert.equal(adapter.recoveryText(), null);
  assert.equal(host.edits.length, 0);
  adapter.dispose();
});

test("prepared renderer changes preserve revision overflow and maximum-revision no-ops", async () => {
  const host = fixture(),
    base = createDocument("revision");
  base.revision = Number.MAX_SAFE_INTEGER;
  base.scene.elements = [{ id: "a", x: 1 }];
  const adapter = await openDocumentAdapter(host);
  host.external(serializeDocument(base));
  adapter.stageScene({ elements: [{ x: 1, id: "a" }], assets: [] });
  assert.equal(adapter.snapshot().pending, false);
  assert.throws(() => adapter.stageScene({ elements: [{ id: "a", x: 2 }], assets: [] }), { code: "limit" });
  assert.equal(adapter.recoveryText(), null);
  assert.equal(host.edits.length, 0);
  adapter.dispose();
});

test("metadata-only drains and draft notices avoid exposing document objects while default snapshots stay independent", async () => {
  const host = fixture(),
    notices = [];
  const adapter = await openDocumentAdapter(host, { onDraft: (text, metadata) => notices.push({ text, metadata }) });
  adapter.stageScene({ elements: [{ id: "a", x: 1 }], assets: [] });
  assert.deepEqual(notices.at(-1).metadata, { documentId: "d1", generation: "g1", version: 0, frameId: "f1" });
  notices.at(-1).metadata.version = 999;
  assert.equal(adapter.snapshot().version, 0);
  const lightweight = await adapter.flush({ snapshot: false });
  assert.equal(lightweight.document, undefined);
  assert.equal(lightweight.version, 1);
  const full = await adapter.flush();
  full.document.scene.elements[0].x = 99;
  assert.equal(adapter.snapshot().document.scene.elements[0].x, 1);
  adapter.dispose();
});

test("opt-in metadata notifications preserve full isolated scene notifications and legacy observers", async () => {
  const host = fixture();
  const metadata = [],
    scenes = [];
  const adapter = await openDocumentAdapter(host, {
    onMetadata(value, source) {
      metadata.push([source, value]);
      value.version = -1;
    },
    onState(value, source) {
      scenes.push(source);
      value.document.scene.elements.length = 0;
    },
  });
  adapter.stageScene(scene("a"));
  const result = await adapter.flush({ snapshot: false });
  assert.equal(result.revision, 1);
  assert.equal(result.documentId, "d1");
  assert.equal("document" in result, false);
  assert.equal(adapter.snapshot().document.scene.elements.length, 1);
  assert.equal(adapter.metadata().version, 1);
  assert.ok(metadata.some(([source]) => source === "pending"));
  assert.ok(metadata.some(([source]) => source === "acknowledged"));
  assert.ok(metadata.every(([, value]) => !("document" in value)));
  assert.deepEqual(scenes, ["commit"]);
  adapter.dispose();
  assert.throws(() => adapter.metadata(), { code: "disposed" });
});

test("actual renderer drain skips identical scenes and still captures unsettled changes before Save", async () => {
  const source = readFileSync(new URL("./renderer.jsx", import.meta.url), "utf8");
  const begin = source.indexOf("const finishGesture = async (request = {}) => {");
  const end = source.indexOf("\n  useEffect(", begin);
  assert.ok(begin > 0 && end > begin);
  const expression = source
    .slice(begin + "const finishGesture = ".length, end)
    .trim()
    .replace(/;$/, "");
  const host = fixture();
  const adapter = await openDocumentAdapter(host);
  const current = scene("a");
  adapter.stageScene(current);
  let staged = 0;
  const lastScene = { current };
  let observed = current;
  const realStage = adapter.stageScene;
  adapter.stageScene = (value) => {
    staged++;
    realStage(value);
  };
  const bindings = {
    scheduled: { current: null },
    fontReady: { current: true },
    pointer: { current: false },
    typing: { current: false },
    document: { activeElement: null },
    HTMLElement: class {},
    window: { dispatchEvent() {} },
    PointerEvent: class {},
    settleGesture: async () => {},
    api: { current: {} },
    adapter: { current: adapter },
    lastScene,
    images: { current: { finish: async () => ({ elements: observed.elements, appState: {}, files: {} }) } },
    sceneFromRenderer: (elements) => ({ elements, assets: [] }),
    sameJson: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  };
  const drain = new Function(...Object.keys(bindings), "return " + expression)(...Object.values(bindings));
  await drain();
  assert.equal(staged, 0, "a settled unchanged scene must not repeat full validation");
  await adapter.flush();
  assert.equal(host.edits.length, 1, "the existing pending draft still commits once");
  observed = scene("new-text");
  await drain();
  assert.equal(staged, 1, "a not-yet-staged renderer edit must be captured");
  await adapter.flush();
  assert.equal(parseDocument(host.state.text).scene.elements[0].id, "new-text");
  assert.equal(host.edits.length, 2);
  observed = scene("cancelled");
  await drain({ signal: AbortSignal.abort() });
  assert.equal(staged, 1);
});
