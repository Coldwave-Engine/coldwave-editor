import test from "node:test";
import assert from "node:assert/strict";
import { createPluginClient, createRecovery } from "./plugin-client.mjs";
const settle = () => new Promise((resolve) => setImmediate(resolve));
const value = { documentId: "doc", draftText: "{}", generation: "g1", version: 1, frameId: "f1", pending: true };

test("plugin client transparently retries once across a plugin crash-restart backoff", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let listener;
  const sent = [];
  const bridge = {
    onMessage(fn) {
      listener = fn;
    },
    postMessage(raw) {
      const msg = JSON.parse(raw);
      sent.push(msg);
      if (sent.length === 1) {
        listener(
          JSON.stringify({
            id: msg.id,
            clientId: msg.clientId,
            error: {
              code: "unavailable",
              retryable: true,
              retryAfterMs: 1000,
              message: 'plugin "coldwave.atelier" crashed and restarts in 1.0s',
            },
          }),
        );
      } else {
        listener(JSON.stringify({ id: msg.id, clientId: msg.clientId, result: { deleted: true } }));
      }
    },
  };
  const client = createPluginClient(bridge, "client-1");
  const pending = client.call("recovery.delete", {});
  await settle();
  assert.equal(sent.length, 1);
  t.mock.timers.tick(1150);
  const result = await pending;
  assert.deepEqual(result, { deleted: true });
  assert.equal(sent.length, 2);
});

test("draft staged before initial recovery load is checkpointed after load completes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const calls = [];
  const plugin = {
    async call(method, params) {
      calls.push([method, params]);
      if (method === "recovery.get") {
        await gate;
        return { diskHash: "hash", checkpointRevision: 0, record: null };
      }
      return { revision: 1 };
    },
  };
  const recovery = createRecovery({ plugin, onError: assert.fail });
  const loading = recovery.load();
  recovery.checkpoint(value);
  t.mock.timers.tick(500);
  await settle();
  assert.equal(calls.length, 1);
  release();
  await loading;
  t.mock.timers.tick(251);
  await settle();
  assert.equal(calls[1][0], "recovery.checkpoint");
  assert.equal(calls[1][1].baseHash, "hash");
  recovery.dispose();
});

test("stale split recovery never overwrites another frame pending draft", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  let writes = 0;
  const errors = [];
  const plugin = {
    async call(method) {
      if (method === "recovery.get")
        return {
          diskHash: "hash",
          checkpointRevision: reads++,
          record: reads > 1 ? { ...value, frameId: "other", revision: 1 } : null,
        };
      writes++;
      const error = new Error("stale");
      error.code = "stale";
      throw error;
    },
  };
  const recovery = createRecovery({ plugin, onError: (error) => errors.push(error.code) });
  await recovery.load();
  recovery.checkpoint(value);
  t.mock.timers.tick(251);
  await settle();
  assert.equal(writes, 1);
  assert.deepEqual(errors, ["recovery-conflict"]);
  recovery.dispose();
});

test("save barrier cancels queued drafts and carries generation/version to durable delete", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const plugin = {
    async call(method, params) {
      calls.push([method, params]);
      return method === "recovery.get" ? { diskHash: "hash", checkpointRevision: 2, record: null } : { revision: 3 };
    },
  };
  const recovery = createRecovery({ plugin, onError: assert.fail });
  await recovery.load();
  recovery.checkpoint(value);
  await recovery.clear({ generation: "g1", version: 2 });
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(calls.filter(([method]) => method === "recovery.checkpoint").length, 0);
  assert.deepEqual(calls.find(([method]) => method === "recovery.delete")[1], {
    expectedRevision: 2,
    generation: "g1",
    version: 2,
    savedText: undefined,
    reviewed: false,
  });
  recovery.dispose();
});

test("reviewed reservation uses the exact displayed revision without refreshing unseen data", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const plugin = {
    async call(method, params) {
      calls.push([method, params]);
      return method === "recovery.get" ? { diskHash: "hash", checkpointRevision: 7, record: null } : { revision: 8 };
    },
  };
  const recovery = createRecovery({ plugin, onError: assert.fail });
  await recovery.load();
  await recovery.reserve(value, 6);
  assert.deepEqual(
    calls.map(([method]) => method),
    ["recovery.get", "recovery.reserve"],
  );
  assert.equal(calls[1][1].expectedRevision, 6);
  recovery.dispose();
});

test("cancelled lifecycle cleanup never deletes a newer same-version draft", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const controller = new AbortController();
  const plugin = {
    async call(method, params) {
      calls.push([method, params]);
      return { diskHash: "hash", checkpointRevision: 2, record: { ...value, revision: 2 } };
    },
  };
  const recovery = createRecovery({ plugin, onError: assert.fail });
  await recovery.load();
  controller.abort();
  await assert.rejects(recovery.clear({ generation: "g1", version: 1, text: "{}" }, controller.signal), {
    code: "cancelled",
  });
  assert.equal(calls.filter(([method]) => method === "recovery.delete").length, 0);
  recovery.dispose();
});

test("a queued old draft never borrows the new save barrier token on stale retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let gets = 0;
  const writes = [];
  const plugin = {
    async call(method, params) {
      if (method === "recovery.get")
        return {
          diskHash: gets++ ? "new-disk" : "old-disk",
          checkpointRevision: gets,
          barrierToken: gets,
          record: null,
        };
      writes.push(params);
      if (writes.length === 1) {
        const error = new Error("stale");
        error.code = "stale";
        throw error;
      }
      return { revision: 3 };
    },
  };
  const recovery = createRecovery({ plugin, onError: assert.fail });
  await recovery.load();
  recovery.checkpoint(value);
  t.mock.timers.tick(251);
  await settle();
  assert.equal(writes.length, 2);
  assert.equal(writes[0].barrierToken, 1);
  assert.equal(writes[1].barrierToken, 1);
  assert.equal(writes[1].baseHash, "old-disk");
  recovery.checkpoint({ ...value, draftText: "new" });
  t.mock.timers.tick(251);
  await settle();
  assert.equal(writes[2].barrierToken, 2);
  recovery.dispose();
});

test("reviewed conflict reload clears only this frame recovery and preserves sibling drafts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let record = { ...value, revision: 2 };
  const deleted = [];
  const plugin = {
    async call(method, params) {
      if (method === "recovery.get") return { diskHash: "hash", record, checkpointRevision: 2 };
      deleted.push(params);
      record = null;
      return { revision: 3 };
    },
  };
  const recovery = createRecovery({ plugin, onError: assert.fail });
  await recovery.load();
  assert.equal(await recovery.discardOwn({ generation: "g1", version: 2, frameId: "f1" }), null);
  assert.equal(deleted[0].reviewed, true);
  assert.equal(deleted[0].expectedRevision, 2);
  record = { ...value, frameId: "sibling", revision: 4 };
  assert.ok(await recovery.discardOwn({ generation: "g1", version: 2, frameId: "f1" }));
  assert.equal(deleted.length, 1);
  recovery.dispose();
});
