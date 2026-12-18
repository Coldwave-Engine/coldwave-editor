import test from "node:test";
import assert from "node:assert/strict";
import { createDocument, parseDocument, serializeDocument } from "./core.mjs";
import { openDocumentAdapter } from "./ide-adapter.mjs";
import { createToolAdapter } from "./tools.mjs";

const shape = (id, x = 0) => ({ id, type: "rectangle", x, y: 0, width: 100, height: 60 });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

async function fixture(t) {
  const initial = createDocument("admission-document");
  initial.scene.elements = [shape("a"), shape("b", 150)];
  let state = {
    target: "admission-target",
    frameId: "admission-frame",
    generation: "admission-generation",
    version: 0,
    text: serializeDocument(initial),
    name: "admission.atelier.json",
    readOnly: false,
    dirty: false,
  };
  const hooks = {};
  const attempts = [];
  const schedule = { afterFlush: null, enterCommit: null, afterReplace: null };
  let selected = ["a"];
  const bridge = {
    get: async () => structuredClone(state),
    onChange: (fn) => {
      hooks.change = fn;
      return () => {};
    },
    onFlush: (fn) => {
      hooks.flush = fn;
      return () => {};
    },
    onResume: (fn) => {
      hooks.resume = fn;
      return () => {};
    },
    onCheckpoint: (fn) => {
      hooks.checkpoint = fn;
      return () => {};
    },
    setPending: async () => {},
    async replace(version, text, options) {
      attempts.push({ text, ...options });
      assert.equal(state.readOnly, false, "Host rejects read-only replacement");
      assert.equal(options.generation, state.generation);
      assert.equal(version, state.version);
      state = { ...state, text, version: version + 1, dirty: true };
      hooks.change(structuredClone(state));
      await schedule.afterReplace?.();
      return { generation: state.generation, version: state.version };
    },
  };
  const adapter = await openDocumentAdapter(bridge);
  t.after(() => adapter.dispose());
  // Only scheduling boundaries are controlled; all document admission and writes use the real adapter.
  const tools = createToolAdapter({
    document: {
      ...adapter,
      async flush() {
        const value = await adapter.flush();
        await schedule.afterFlush?.();
        return value;
      },
      commit(...args) {
        schedule.enterCommit?.();
        return adapter.commit(...args);
      },
    },
    selection: () => [...selected],
    createElement: (element) => ({ ...shape(element.id), ...element }),
    makeId: () => "admission-proposal",
  });
  return {
    adapter,
    tools,
    schedule,
    hooks,
    attempts,
    get state() {
      return structuredClone(state);
    },
    select(ids) {
      selected = [...ids];
    },
    publish(patch) {
      state = { ...state, ...patch };
      hooks.change(structuredClone(state));
    },
    async approved(scope = { kind: "document" }) {
      const proposal = await tools.request({
        method: "scene_propose",
        documentId: state.target,
        base: { generation: state.generation, version: state.version },
        scope,
        operations:
          scope.kind === "selection"
            ? [{ op: "update", id: "a", changes: { x: 20 } }]
            : [{ op: "create", element: shape("proposal-shape", 300) }],
      });
      tools.approve(proposal.proposalId);
      return {
        method: "scene_apply",
        documentId: proposal.documentId,
        proposalId: proposal.proposalId,
        base: proposal.base,
        idempotencyKey: "admission-apply",
      };
    },
  };
}

function assertUnchanged(f, before) {
  assert.deepEqual(f.state, before, "Refused proposal must not change host content, version or metadata");
  assert.equal(f.attempts.length, 0, "Refused proposal must never reach host replace");
}

const cases = [
  ["read-only", "read-only", async (f) => f.publish({ readOnly: true })],
  ["frozen", "busy", async (f) => f.hooks.flush({ requestId: "save-1", reason: "save" })],
  ["blocked by recovery", "busy", async (f) => f.adapter.setBlocked(true)],
  [
    "conflicting draft",
    "conflict",
    async (f) => {
      const draft = f.adapter.snapshot().document.scene;
      f.adapter.stageScene({ ...draft, elements: [...draft.elements, shape("manual-draft")] });
      const external = parseDocument(f.state.text);
      external.scene.elements.push(shape("sibling-shape"));
      external.revision++;
      f.publish({ text: serializeDocument(external), version: f.state.version + 1 });
    },
  ],
];
for (const [name, code, change] of cases) {
  test(`approved apply is refused when the real document adapter is ${name}`, async (t) => {
    const f = await fixture(t);
    const request = await f.approved();
    await change(f);
    const before = f.state;
    const recoveryBefore = f.adapter.recoveryText();
    await assert.rejects(f.tools.request(request), { code });
    assertUnchanged(f, before);
    assert.equal(f.adapter.recoveryText(), recoveryBefore, "Refusal preserves any pending manual recovery draft");
  });
}

test("approved apply rejects an obsolete generation even at the same host version", async (t) => {
  const f = await fixture(t);
  const request = await f.approved();
  const before = f.state;
  await assert.rejects(f.tools.request({ ...request, base: { ...request.base, generation: "retired-generation" } }), {
    code: "stale",
  });
  assertUnchanged(f, before);
});

test("approved selection proposal is refused after the user changes selection", async (t) => {
  const f = await fixture(t);
  const request = await f.approved({ kind: "selection", ids: ["a"] });
  f.select(["b"]);
  const before = f.state;
  await assert.rejects(f.tools.request(request), { code: "invalid-scope" });
  assertUnchanged(f, before);
});

test(
  "cancellation while apply waits for its first document flush prevents a proposal write",
  { timeout: 1000 },
  async (t) => {
    const f = await fixture(t);
    const request = await f.approved();
    const entered = deferred();
    const release = deferred();
    f.schedule.afterFlush = () => {
      entered.resolve();
      return release.promise;
    };
    const controller = new AbortController();
    const before = f.state;
    const pending = f.tools.request(request, { signal: controller.signal });
    const rejected = assert.rejects(pending, { code: "cancelled" });
    await entered.promise;
    controller.abort();
    release.resolve();
    await rejected;
    assertUnchanged(f, before);
  },
);

test(
  "cancellation after commit admission but before its awaited drain prevents a proposal write",
  { timeout: 1000 },
  async (t) => {
    const f = await fixture(t);
    const request = await f.approved();
    const entered = deferred();
    f.schedule.enterCommit = entered.resolve;
    const controller = new AbortController();
    const before = f.state;
    const pending = f.tools.request(request, { signal: controller.signal });
    const outcome = pending.then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    await entered.promise;
    assert.equal(f.attempts.length, 0, "Cancellation occurs before the host mutation begins");
    controller.abort();
    const result = await outcome;
    assertUnchanged(f, before);
    assert.equal(result.error?.code, "cancelled");
  },
);

test("the same composition commits an admitted proposal once and replays its receipt", async (t) => {
  const f = await fixture(t);
  const request = await f.approved();
  const result = await f.tools.request(request);
  assert.equal(result.applied, true);
  assert.equal(f.attempts.length, 1);
  assert.equal(f.attempts[0].transactionId, `proposal:${request.proposalId}`);
  assert.equal(
    parseDocument(f.state.text).scene.elements.filter((element) => element.id === "proposal-shape").length,
    1,
  );
  assert.deepEqual(await f.tools.request(request), result);
  assert.equal(f.attempts.length, 1);
});

test("cancellation after the host write begins preserves the successful receipt", { timeout: 1000 }, async (t) => {
  const f = await fixture(t);
  const request = await f.approved();
  const entered = deferred();
  const release = deferred();
  f.schedule.afterReplace = () => {
    entered.resolve();
    return release.promise;
  };
  const controller = new AbortController();
  const pending = f.tools.request(request, { signal: controller.signal });
  await entered.promise;
  assert.equal(f.attempts.length, 1);
  assert.equal(f.state.version, 1);
  controller.abort();
  release.resolve();
  const receipt = await pending;
  assert.equal(receipt.applied, true);
  assert.equal(f.adapter.snapshot().conflict, null);
  assert.deepEqual(await f.tools.request(request), receipt);
  assert.equal(f.attempts.length, 1, "Receipt retry never submits a second write");
});
