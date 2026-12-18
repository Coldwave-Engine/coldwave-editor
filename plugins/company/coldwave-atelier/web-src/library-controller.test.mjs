import test from "node:test";
import assert from "node:assert/strict";
import { createLibraryController } from "./library-controller.mjs";
import { parseLibrary, validateStoredLibraryItems } from "./library-import.mjs";
import { createDocument, serializeDocument } from "./core.mjs";
import { openDocumentAdapter } from "./ide-adapter.mjs";

const item = (id) => ({
  id,
  status: "unpublished",
  created: 1,
  elements: [{ id: id + "-shape", type: "rectangle", x: 0, y: 0, width: 40, height: 20 }],
});
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
function fixture(initial = [], options = {}) {
  let data = { schemaVersion: 1, revision: 0, libraryItems: initial };
  const calls = [],
    applied = [],
    states = [];
  let getGate = null,
    putGate = null,
    failPut = null,
    failGet = null,
    beforeReply = null;
  const controller = createLibraryController({
    ...options,
    plugin: {
      async call(method, params) {
        calls.push({ method, params: structuredClone(params) });
        if (method === "library.get") {
          if (failGet) throw failGet;
          if (getGate) {
            const gate = getGate;
            getGate = null;
            return gate.promise;
          }
          return structuredClone(data);
        }
        assert.equal(method, "library.put");
        if (params.expectedRevision !== data.revision) throw Object.assign(new Error("stale"), { code: "stale" });
        if (failPut) throw failPut;
        data = { schemaVersion: 1, revision: data.revision + 1, libraryItems: structuredClone(params.libraryItems) };
        beforeReply?.(data.revision);
        if (putGate) {
          const gate = putGate;
          putGate = null;
          await gate.promise;
        }
        return structuredClone(data);
      },
    },
    onState: (state) => states.push(state),
    apply: async (items) => {
      applied.push(items);
      controller.observe(items);
    },
  });
  return {
    controller,
    calls,
    applied,
    states,
    get data() {
      return structuredClone(data);
    },
    set data(value) {
      data = value;
    },
    holdGet() {
      getGate = deferred();
      return getGate;
    },
    holdPut() {
      putGate = deferred();
      return putGate;
    },
    set failPut(value) {
      failPut = value;
    },
    set failGet(value) {
      failGet = value;
    },
    set beforeReply(value) {
      beforeReply = value;
    },
    puts: () => calls.filter((call) => call.method === "library.put"),
  };
}

test("stored empty libraries are valid while empty imported files still fail", () => {
  assert.deepEqual(validateStoredLibraryItems([]), []);
  assert.throws(() => parseLibrary(JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [] })), {
    code: "limit",
  });
});

test("initial hydration and engine echoes never overwrite the stored library", async () => {
  const { controller, puts } = fixture([item("stored")]);
  controller.observe([]);
  const items = await controller.initialize();
  controller.observe(structuredClone(items));
  await controller.flush();
  assert.equal(puts().length, 0);
  assert.equal(controller.snapshot().pending, false);
});

test("immediate serialized writes retain the latest queued library on dispose", async () => {
  const f = fixture();
  await f.controller.initialize();
  const first = f.holdPut();
  f.controller.observe([item("first")]);
  f.controller.observe([item("middle")]);
  f.controller.observe([item("latest")]);
  assert.equal(f.puts().length, 1);
  const disposal = f.controller.dispose();
  first.resolve();
  await disposal;
  assert.deepEqual(
    f.data.libraryItems.map((entry) => entry.id),
    ["latest"],
  );
  assert.equal(f.puts().length, 2);
  assert.deepEqual(
    f.puts().map((call) => call.params.expectedRevision),
    [0, 1],
  );
});

test("clearing every item persists an empty library and stays empty on reopen", async () => {
  const f = fixture([item("old")]);
  await f.controller.initialize();
  f.controller.observe([]);
  await f.controller.flush();
  assert.deepEqual(f.data.libraryItems, []);
  const reopened = fixture(f.data.libraryItems);
  const items = await reopened.controller.initialize();
  reopened.controller.observe(items);
  await reopened.controller.flush();
  assert.deepEqual(items, []);
  assert.equal(reopened.puts().length, 0);
});

test("own broadcast before its put reply cannot trigger a false conflict or hydration write", async () => {
  const f = fixture();
  await f.controller.initialize();
  const gate = f.holdPut();
  f.beforeReply = (revision) => f.controller.changed(revision);
  f.controller.observe([item("own")]);
  assert.equal(f.controller.snapshot().conflict, false);
  assert.equal(f.calls.filter((call) => call.method === "library.get").length, 1);
  gate.resolve();
  await f.controller.flush();
  f.controller.changed(1);
  f.controller.changed(0);
  assert.equal(f.puts().length, 1);
  assert.equal(f.controller.snapshot().revision, 1);
  assert.equal(f.controller.snapshot().pending, false);
});

test("external changes refresh idle frames monotonically without writing or merging", async () => {
  const f = fixture([item("old")]);
  await f.controller.initialize();
  const oldReply = f.holdGet();
  f.data = { schemaVersion: 1, revision: 2, libraryItems: [item("new")] };
  f.controller.changed(2);
  oldReply.resolve({ schemaVersion: 1, revision: 1, libraryItems: [item("intermediate")] });
  await f.controller.flush();
  assert.deepEqual(
    f.applied.map((items) => items[0].id),
    ["new"],
  );
  assert.equal(f.controller.snapshot().revision, 2);
  assert.equal(f.puts().length, 0);
});

test("edits during asynchronous hydration are retained and require explicit reload", async () => {
  const f = fixture();
  const gate = f.holdGet();
  const loading = f.controller.initialize();
  f.controller.observe([item("local")]);
  gate.resolve({ schemaVersion: 1, revision: 1, libraryItems: [item("remote")] });
  await assert.rejects(loading, { code: "library-conflict" });
  assert.equal(f.puts().length, 0);
  assert.equal(f.controller.snapshot().pending, true);
  f.data = { schemaVersion: 1, revision: 1, libraryItems: [item("remote")] };
  await f.controller.reloadSaved();
  assert.deepEqual(
    f.applied[0].map((entry) => entry.id),
    ["remote"],
  );
  assert.equal(f.controller.snapshot().pending, false);
});

test("a newer event with queued local changes never silently merges or overwrites", async () => {
  const f = fixture();
  await f.controller.initialize();
  f.failPut = Object.assign(new Error("denied"), { code: "denied" });
  f.controller.observe([item("local")]);
  await assert.rejects(f.controller.flush(), { code: "library-save" });
  f.data = { schemaVersion: 1, revision: 1, libraryItems: [item("remote")] };
  f.controller.changed(1);
  assert.equal(f.controller.snapshot().conflict, true);
  assert.equal(f.controller.snapshot().pending, true);
  await assert.rejects(f.controller.retry(), { code: "library-conflict" });
  assert.equal(f.puts().length, 1);
  f.failPut = null;
  await f.controller.reloadSaved();
  assert.deepEqual(
    f.data.libraryItems.map((entry) => entry.id),
    ["remote"],
  );
  assert.deepEqual(
    f.applied.at(-1).map((entry) => entry.id),
    ["remote"],
  );
});

test("storage failures preserve the prior store and local pending changes for explicit retry", async () => {
  const f = fixture([item("stored")]);
  await f.controller.initialize();
  f.failPut = Object.assign(new Error("denied"), { code: "denied" });
  f.controller.observe([item("local")]);
  await assert.rejects(f.controller.flush(), { code: "library-save" });
  assert.deepEqual(
    f.data.libraryItems.map((entry) => entry.id),
    ["stored"],
  );
  assert.equal(f.controller.snapshot().pending, true);
  f.failPut = null;
  await f.controller.retry();
  assert.deepEqual(
    f.data.libraryItems.map((entry) => entry.id),
    ["local"],
  );
  assert.equal(f.controller.snapshot().pending, false);
});

test("retry reconciles a lost acknowledgement before saving a newer queued snapshot", async () => {
  const f = fixture();
  await f.controller.initialize();
  const gate = f.holdPut();
  f.controller.observe([item("first")]);
  f.controller.observe([item("latest")]);
  gate.reject(Object.assign(new Error("reply lost"), { code: "timeout" }));
  await assert.rejects(f.controller.flush(), { code: "library-save" });
  assert.equal(f.data.revision, 1);
  await f.controller.retry();
  assert.equal(f.data.revision, 2);
  assert.deepEqual(
    f.data.libraryItems.map((entry) => entry.id),
    ["latest"],
  );
  assert.equal(f.puts().at(-1).params.expectedRevision, 1);
});

test("corrupt stored data and invalid local items never replace valid durable items", async () => {
  const f = fixture([item("stored")]);
  await f.controller.initialize();
  f.controller.observe([
    { ...item("image"), elements: [{ ...item("image").elements[0], type: "image", fileId: "x" }] },
  ]);
  await assert.rejects(f.controller.flush(), { code: "library-invalid" });
  assert.equal(f.puts().length, 0);
  assert.equal(f.controller.snapshot().pending, true);
  await f.controller.reloadSaved();
  assert.equal(f.controller.snapshot().pending, false);
  const corrupt = fixture();
  corrupt.data = { schemaVersion: 9, revision: 1, libraryItems: [item("stored")] };
  await assert.rejects(corrupt.controller.initialize(), { code: "library-load" });
  await corrupt.controller.flushForDocument({ reason: "close" });
  assert.equal(corrupt.puts().length, 0);
});

test("Save/history can continue while persistence stalls, but Close retains unsaved library work", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture();
  await f.controller.initialize();
  const gate = f.holdPut();
  f.controller.observe([item("local")]);
  const saving = f.controller.flushForDocument({ reason: "save" });
  t.mock.timers.tick(1001);
  await saving;
  assert.equal(f.controller.snapshot().pending, true);
  const controller = new AbortController();
  const closing = f.controller.flushForDocument({ reason: "close", signal: controller.signal });
  const rejected = assert.rejects(closing, { code: "library-unsaved" });
  controller.abort();
  await rejected;
  gate.resolve();
  await f.controller.flush();
  await f.controller.flushForDocument({ reason: "close" });
  assert.equal(f.controller.snapshot().pending, false);
});

test("library storage failure does not fail a drawing Save or add a document transaction", async () => {
  const f = fixture();
  await f.controller.initialize();
  f.failPut = Object.assign(new Error("storage unavailable"), { code: "denied" });
  f.controller.observe([item("local")]);
  const hooks = {},
    writes = [];
  let state = {
    generation: "g",
    version: 0,
    frameId: "f",
    text: serializeDocument(createDocument("doc")),
    readOnly: false,
    dirty: false,
  };
  const adapter = await openDocumentAdapter(
    {
      async get() {
        return state;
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
      onCheckpoint() {
        return () => {};
      },
      async setPending() {},
      async replace(version, text) {
        writes.push(text);
        state = { ...state, text, version: version + 1, dirty: true };
        hooks.change(state);
        return { generation: state.generation, version: state.version };
      },
    },
    { beforeFlush: (request) => f.controller.flushForDocument(request) },
  );
  adapter.stageScene({ elements: [{ id: "drawing-shape" }], assets: [] });
  await hooks.flush({ reason: "save" });
  assert.equal(writes.length, 1);
  assert.equal(adapter.snapshot().pending, false);
  assert.equal(f.controller.snapshot().error, "library-save");
  hooks.resume();
  await assert.rejects(hooks.flush({ reason: "close" }), { code: "library-unsaved" });
  assert.equal(writes.length, 1);
  adapter.dispose();
});

test("an event between saved-data load and canvas hydration cannot resurrect the initial snapshot", async () => {
  const f = fixture([item("initial")], { waitForHydration: true });
  const initial = await f.controller.initialize();
  f.data = { schemaVersion: 1, revision: 1, libraryItems: [item("remote")] };
  f.controller.changed(1);
  assert.equal(f.applied.length, 0, "The engine has not mounted yet");
  f.controller.observe(initial);
  await f.controller.flush();
  assert.deepEqual(
    f.applied.at(-1).map((entry) => entry.id),
    ["remote"],
  );
  assert.equal(f.puts().length, 0);
  assert.equal(f.controller.snapshot().revision, 1);
});

test("an invalid edit made during a valid write remains unsaved after its acknowledgement", async () => {
  const f = fixture();
  await f.controller.initialize();
  const gate = f.holdPut();
  f.controller.observe([item("valid")]);
  f.controller.observe([{ ...item("invalid"), elements: [{ ...item("invalid").elements[0], type: "image" }] }]);
  gate.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(f.controller.flush(), { code: "library-invalid" });
  assert.equal(f.controller.snapshot().pending, true);
  assert.equal(f.puts().length, 1);
  assert.deepEqual(
    f.data.libraryItems.map((entry) => entry.id),
    ["valid"],
  );
  await f.controller.reloadSaved();
  assert.equal(f.controller.snapshot().pending, false);
});

test("Reload saved does not discard edits made after the reload decision while a write settles", async () => {
  const f = fixture();
  await f.controller.initialize();
  const gate = f.holdPut();
  f.controller.observe([item("first")]);
  const reload = f.controller.reloadSaved();
  const rejected = assert.rejects(reload, { code: "library-conflict" });
  f.controller.observe([item("newer-local")]);
  gate.resolve();
  await rejected;
  assert.equal(f.applied.length, 0);
  assert.deepEqual(
    f.data.libraryItems.map((entry) => entry.id),
    ["newer-local"],
  );
});

test("late engine callbacks and notifications after disposal cannot clear the saved library", async () => {
  const f = fixture();
  await f.controller.initialize();
  const gate = f.holdPut();
  f.controller.observe([item("accepted-before-close")]);
  const closing = f.controller.dispose();
  f.controller.observe([]);
  f.controller.changed(100);
  gate.resolve();
  await closing;
  f.controller.observe([]);
  f.controller.changed(101);
  await f.controller.flush();
  assert.deepEqual(
    f.data.libraryItems.map((entry) => entry.id),
    ["accepted-before-close"],
  );
  assert.equal(f.puts().length, 1);
  assert.equal(f.calls.filter((call) => call.method === "library.get").length, 1);
});
