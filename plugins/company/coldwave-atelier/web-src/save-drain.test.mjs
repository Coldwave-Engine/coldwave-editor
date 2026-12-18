import assert from "node:assert/strict";
import test from "node:test";
import { createDocument, parseDocument, serializeDocument } from "./core.mjs";
import { openDocumentAdapter } from "./ide-adapter.mjs";
import { createPluginClient, createRecovery } from "./plugin-client.mjs";
import { settleGesture } from "./settle-gesture.mjs";

const turn = () => new Promise((resolve) => setImmediate(resolve));
const scene = (id) => ({ elements: [{ id, x: 1 }], assets: [] });
function track(promise) {
  let outcome;
  const done = promise.then(
    () => {
      outcome = { status: "fulfilled" };
    },
    (error) => {
      outcome = { status: "rejected", code: error.code };
    },
  );
  return {
    done,
    get outcome() {
      return outcome;
    },
  };
}

async function fixture(t, beforeFlush) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const hooks = {};
  const edits = [];
  const requests = [];
  const holds = [];
  const held = [];
  const errors = [];
  const history = [];
  const redo = [];
  let listener;
  let storage = { diskHash: "disk:0", checkpointRevision: 0, barrierToken: null, record: null };
  let state = {
    target: "g1:f1",
    frameId: "f1",
    generation: "g1",
    version: 0,
    text: serializeDocument(createDocument("drawing")),
    name: "drawing.atelier.json",
    readOnly: false,
    dirty: false,
  };
  function respond(request, reply) {
    listener(JSON.stringify({ id: request.id, clientId: request.clientId, ...reply }));
  }
  function process(request) {
    const { method, params } = request;
    if (method === "recovery.get") return { result: structuredClone(storage) };
    if (params.expectedRevision !== storage.checkpointRevision)
      return { error: { code: "stale", message: "The recovery revision changed" } };
    if (method === "recovery.delete") {
      if (storage.record && storage.record.draftText !== params.savedText)
        return { error: { code: "stale", message: "The recovery draft changed" } };
      storage = {
        ...storage,
        record: null,
        diskHash: "disk:" + state.version,
        checkpointRevision: storage.checkpointRevision + 1,
        barrierToken: storage.barrierToken ?? 1,
      };
      return { result: { revision: storage.checkpointRevision, barrierToken: storage.barrierToken } };
    }
    assert.equal(method, "recovery.checkpoint");
    storage = {
      ...storage,
      checkpointRevision: storage.checkpointRevision + 1,
      record: { ...params, revision: storage.checkpointRevision + 1 },
    };
    return { result: { revision: storage.checkpointRevision } };
  }
  const plugin = createPluginClient(
    {
      onMessage(fn) {
        listener = fn;
        return () => {};
      },
      postMessage(raw) {
        const request = JSON.parse(raw);
        requests.push(request);
        const reply = process(request);
        const index = holds.indexOf(request.method);
        if (index >= 0) {
          holds.splice(index, 1);
          held.push({ request, reply });
        } else respond(request, reply);
      },
    },
    "save-test",
  );
  const durable = createRecovery({ plugin, onError: (error) => errors.push(error) });
  await durable.load();
  let adapter;
  const host = {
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
      edits.push(text);
      history.push(state.text);
      redo.length = 0;
      state = { ...state, version: version + 1, text, dirty: true };
      hooks.change(state);
      return { generation: state.generation, version: state.version };
    },
    async save() {
      await hooks.flush({ reason: "save" });
      state = { ...state, dirty: false };
      await hooks.checkpoint({ kind: "saved", state: { ...state } });
      hooks.resume();
    },
    async undo() {
      await changeHistory(history, redo);
    },
    async redo() {
      await changeHistory(redo, history);
    },
  };
  async function changeHistory(from, to) {
    await hooks.flush({ reason: "history" });
    if (from.length) {
      to.push(state.text);
      state = { ...state, text: from.pop(), version: state.version + 1, dirty: true };
      hooks.change(state);
    }
    hooks.resume();
  }
  const checkpoint = (draftText, pending) => {
    const current = adapter.snapshot();
    durable.checkpoint({
      documentId: current.document.documentId,
      draftText,
      pending,
      generation: current.generation,
      version: current.version,
      frameId: current.frameId,
    });
  };
  adapter = await openDocumentAdapter(host, {
    beforeFlush,
    onDraft(text) {
      checkpoint(text ?? adapter.snapshot().text, text !== null);
    },
    onState(current, source) {
      if (source === "host" || (source === "commit" && current.dirty)) checkpoint(current.text, false);
    },
    onCheckpoint(event) {
      return durable.clear(event.state, event.signal);
    },
  });
  t.after(() => {
    durable.dispose();
    adapter.dispose();
  });
  return {
    adapter,
    edits,
    hooks,
    requests,
    errors,
    durable,
    get storage() {
      return storage;
    },
    get state() {
      return state;
    },
    hold(method) {
      holds.push(method);
    },
    release(method) {
      const index = held.findIndex((item) => item.request.method === method);
      assert.notEqual(index, -1, "the requested reply is held");
      const [item] = held.splice(index, 1);
      respond(item.request, item.reply);
    },
    externalRecovery(record) {
      storage = { ...storage, checkpointRevision: storage.checkpointRevision + 1, record };
    },
    async flush(signal) {
      await hooks.flush({ reason: "save", requestId: "drain", signal });
    },
    saved(signal) {
      state = { ...state, dirty: false };
      return hooks.checkpoint({ kind: "saved", state: { ...state }, signal });
    },
  };
}

for (const history of [false, true])
  test(`a cancelled zero-size gesture cannot leave stale recovery blocking ${history ? "Undo then immediate Redo and Save" : "Save"}`, async (t) => {
    const subject = await fixture(t);
    subject.adapter.stageScene(scene("text"));
    await subject.adapter.save();
    const saved = subject.state.text;
    subject.adapter.stageScene({
      elements: [...scene("text").elements, { id: "cancelled", type: "rectangle", width: 0, height: 0 }],
      assets: [],
    });
    t.mock.timers.tick(251);
    await turn();
    assert.equal(subject.storage.record.pending, true);
    assert.equal(JSON.parse(subject.storage.record.draftText).scene.elements.length, 2);
    subject.adapter.stageScene(scene("text"));
    assert.equal(subject.adapter.metadata().pending, false);
    if (history) await subject.adapter.history("undo");
    const outcome = await Promise.allSettled([
      ...(history ? [subject.adapter.history("redo")] : []),
      subject.adapter.save(),
    ]);
    assert.ok(
      outcome.every((result) => result.status === "fulfilled"),
      JSON.stringify(outcome),
    );
    assert.equal(subject.state.text, saved);
    assert.equal(subject.storage.record, null);
    assert.equal(subject.edits.length, 1, "history and Save do not create another document replacement");
    assert.equal(subject.adapter.metadata().frozen, false);
    assert.equal(subject.adapter.metadata().pending, false);
    assert.deepEqual(subject.errors, []);
  });

for (const other of [{ frameId: "another-frame" }, { generation: "another-generation" }, { version: 10 }])
  test(`acknowledged no-op cleanup preserves unseen recovery ${JSON.stringify(other)}`, async (t) => {
    const subject = await fixture(t);
    subject.adapter.stageScene(scene("text"));
    await subject.adapter.save();
    const current = subject.adapter.metadata();
    subject.adapter.stageScene(scene("text"));
    const record = {
      documentId: current.documentId,
      draftText: "unseen pending work",
      generation: current.generation,
      version: current.version,
      frameId: current.frameId,
      pending: true,
      ...other,
    };
    subject.externalRecovery(record);
    const writes = subject.requests.filter((request) => request.method === "recovery.checkpoint").length;
    await assert.rejects(subject.adapter.save(), { code: "stale" });
    assert.deepEqual(subject.storage.record, record);
    assert.equal(subject.requests.filter((request) => request.method === "recovery.checkpoint").length, writes);
  });

test("cancelled Save settling keeps the unsaved scene and releases drain admission on host resume", async (t) => {
  const frames = new Map();
  let serial = 0;
  const subject = await fixture(t, ({ signal }) =>
    settleGesture({
      signal,
      requestFrame: (callback) => {
        frames.set(++serial, callback);
        return serial;
      },
      cancelFrame: (handle) => frames.delete(handle),
    }),
  );
  subject.adapter.stageScene(scene("pending"));
  const controller = new AbortController();
  const drain = track(subject.flush(controller.signal));
  assert.equal(subject.adapter.snapshot().frozen, true);
  controller.abort();
  await drain.done;
  assert.deepEqual(drain.outcome, { status: "rejected", code: "cancelled" });
  assert.equal(frames.size, 0);
  assert.equal(subject.edits.length, 0);
  assert.equal(parseDocument(subject.adapter.recoveryText()).scene.elements[0].id, "pending");
  subject.hooks.resume();
  subject.adapter.stageScene(scene("after-resume"));
  t.mock.timers.tick(251);
  await turn();
  assert.equal(subject.adapter.snapshot().frozen, false);
  assert.equal(parseDocument(subject.storage.record.draftText).scene.elements[0].id, "after-resume");
  assert.deepEqual(subject.errors, []);
});

test("Save cancellation releases a stalled delete reply, then a checkpoint retry permits editing", async (t) => {
  const subject = await fixture(t);
  subject.adapter.stageScene(scene("saved"));
  await subject.flush();
  subject.hold("recovery.delete");
  const controller = new AbortController();
  const checkpoint = track(subject.saved(controller.signal));
  await turn();
  controller.abort();
  await turn();
  const whenAborted = checkpoint.outcome;
  assert.equal(subject.edits.length, 1);
  assert.equal(subject.adapter.snapshot().frozen, true);
  subject.release("recovery.delete");
  await checkpoint.done;
  await subject.saved();
  subject.hooks.resume();
  subject.adapter.stageScene(scene("new-draft"));
  t.mock.timers.tick(251);
  await turn();
  assert.equal(subject.adapter.snapshot().frozen, false);
  assert.equal(parseDocument(subject.storage.record.draftText).scene.elements[0].id, "new-draft");
  assert.deepEqual(whenAborted, { status: "rejected", code: "cancelled" });
  assert.deepEqual(subject.errors, []);
});

test("Save cancellation during a stale-revision read cannot retry deletion", async (t) => {
  const subject = await fixture(t);
  subject.adapter.stageScene(scene("saved"));
  await subject.flush();
  subject.externalRecovery({
    generation: "g1",
    version: subject.state.version,
    frameId: "f1",
    draftText: subject.state.text,
    pending: false,
  });
  subject.hold("recovery.get");
  const controller = new AbortController();
  const checkpoint = track(subject.saved(controller.signal));
  await turn();
  controller.abort();
  await turn();
  const whenAborted = checkpoint.outcome;
  subject.release("recovery.get");
  await checkpoint.done;
  assert.equal(subject.requests.filter((request) => request.method === "recovery.delete").length, 1);
  assert.ok(subject.storage.record);
  assert.deepEqual(whenAborted, { status: "rejected", code: "cancelled" });
});

test("a cancelled final recovery read cannot replace the cache after a successful Save retry", async (t) => {
  const subject = await fixture(t);
  subject.adapter.stageScene(scene("saved"));
  await subject.flush();
  subject.hold("recovery.get");
  const controller = new AbortController();
  const oldCheckpoint = track(subject.saved(controller.signal));
  await turn();
  controller.abort();
  await turn();
  const whenAborted = oldCheckpoint.outcome;
  await subject.saved();
  const currentRevision = subject.storage.checkpointRevision;
  subject.hooks.resume();
  subject.release("recovery.get");
  await oldCheckpoint.done;
  subject.adapter.stageScene(scene("after-successful-save"));
  t.mock.timers.tick(251);
  await turn();
  const writes = subject.requests.filter((request) => request.method === "recovery.checkpoint");
  assert.deepEqual(whenAborted, { status: "rejected", code: "cancelled" });
  assert.equal(writes.length, 1, "the abandoned reply must not cause a stale checkpoint retry");
  assert.equal(writes[0].params.expectedRevision, currentRevision);
  assert.equal(parseDocument(subject.storage.record.draftText).scene.elements[0].id, "after-successful-save");
  assert.deepEqual(subject.errors, []);
});

test("cancelled Save does not wait for an in-flight recovery draft or send cleanup afterward", async (t) => {
  const subject = await fixture(t);
  subject.hold("recovery.checkpoint");
  subject.adapter.stageScene(scene("saved"));
  t.mock.timers.tick(251);
  await turn();
  await subject.flush();
  const controller = new AbortController();
  const checkpoint = track(subject.saved(controller.signal));
  await turn();
  controller.abort();
  await turn();
  const whenAborted = checkpoint.outcome;
  assert.equal(subject.requests.filter((request) => request.method === "recovery.delete").length, 0);
  subject.release("recovery.checkpoint");
  await checkpoint.done;
  await turn();
  assert.equal(subject.requests.filter((request) => request.method === "recovery.delete").length, 0);
  await subject.saved();
  subject.hooks.resume();
  subject.adapter.stageScene(scene("after-retry"));
  t.mock.timers.tick(251);
  await turn();
  assert.deepEqual(whenAborted, { status: "rejected", code: "cancelled" });
  assert.equal(parseDocument(subject.storage.record.draftText).scene.elements[0].id, "after-retry");
  assert.deepEqual(subject.errors, []);
});

test("an already cancelled recovery cleanup preserves its queued unsaved draft", async (t) => {
  const subject = await fixture(t);
  subject.adapter.stageScene(scene("keep-queued"));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(subject.durable.clear(subject.state, controller.signal), { code: "cancelled" });
  t.mock.timers.tick(251);
  await turn();
  assert.equal(subject.requests.filter((request) => request.method === "recovery.delete").length, 0);
  assert.equal(parseDocument(subject.storage.record.draftText).scene.elements[0].id, "keep-queued");
  assert.deepEqual(subject.errors, []);
});
