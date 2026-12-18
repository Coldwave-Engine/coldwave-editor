import test from "node:test";
import assert from "node:assert/strict";
import { createDocument } from "./core.mjs";
import { reduceTransaction } from "./transactions.mjs";
import { createToolAdapter, compileOperations } from "./tools.mjs";

const createElement = (shape) => ({ x: 0, y: 0, width: 100, height: 60, ...shape });
function fixture() {
  let state = {
    target: "target-frame-a",
    generation: "session-1",
    version: 1,
    document: createDocument("file-1"),
    pending: false,
    conflict: null,
    frozen: false,
  };
  let selection = [];
  let writes = 0;
  const document = {
    snapshot: () => structuredClone(state),
    flush: async () => state,
    commit: async (ops, { base }) => {
      assert.equal(base.version, state.version);
      writes++;
      state = { ...state, version: state.version + 1, document: reduceTransaction(state.document, ops) };
      return state;
    },
  };
  const tool = createToolAdapter({
    document,
    selection: () => selection,
    createElement,
    exportScene: async () => ({ data: "svg", mimeType: "image/svg+xml" }),
    makeId: () => "proposal-1",
  });
  return {
    tool,
    document,
    get state() {
      return state;
    },
    get writes() {
      return writes;
    },
    select: (ids) => {
      selection = ids;
    },
    change: (patch) => {
      state = { ...state, ...patch };
    },
    args: () => ({
      documentId: state.target,
      base: { generation: state.generation, version: state.version },
      scope: { kind: "document" },
    }),
  };
}

test("proposal is preview-only, approval required, one atomic apply and idempotent retry", async () => {
  const f = fixture();
  const args = f.args();
  const proposal = await f.tool.request({
    method: "scene_propose",
    ...args,
    operations: [
      { op: "create", element: { id: "a", type: "rectangle" } },
      { op: "create", element: { id: "b", type: "ellipse" } },
    ],
  });
  assert.equal(f.writes, 0);
  const apply = { method: "scene_apply", ...args, proposalId: proposal.proposalId, idempotencyKey: "retry-1" };
  await assert.rejects(f.tool.request(apply), { code: "proposal-not-approved" });
  f.tool.approve(proposal.proposalId);
  const result = await f.tool.request(apply);
  assert.equal(f.writes, 1);
  assert.equal(f.state.document.scene.elements.length, 2);
  assert.deepEqual(await f.tool.request(apply), result);
  assert.equal(f.writes, 1);
  await assert.rejects(f.tool.request({ ...apply, proposalId: "different" }), { code: "idempotency-conflict" });
});

test("host version prevents stale apply after undo ABA and split target mismatch", async () => {
  const f = fixture();
  const args = f.args();
  const proposal = await f.tool.request({
    method: "scene_propose",
    ...args,
    operations: [{ op: "create", element: { id: "a", type: "rectangle" } }],
  });
  f.tool.approve(proposal.proposalId);
  f.change({ version: 3 });
  await assert.rejects(
    f.tool.request({ method: "scene_apply", ...args, proposalId: proposal.proposalId, idempotencyKey: "a" }),
    { code: "stale" },
  );
  await assert.rejects(f.tool.request({ method: "scene_read", documentId: "target-frame-b" }), {
    code: "wrong-document",
  });
  assert.equal(f.writes, 0);
});

test("selection updates reject outside IDs and proposal mutation cannot change stored preview", async () => {
  const f = fixture();
  const scene = reduceTransaction(f.state.document, [
    { op: "put", element: createElement({ id: "a", type: "rectangle" }) },
    { op: "put", element: createElement({ id: "b", type: "rectangle" }) },
  ]);
  f.change({ document: scene });
  f.select(["a"]);
  const args = { ...f.args(), scope: { kind: "selection", ids: ["a"] } };
  await assert.rejects(
    f.tool.request({ method: "scene_propose", ...args, operations: [{ op: "update", id: "b", changes: { x: 9 } }] }),
    { code: "out-of-scope" },
  );
  const operation = { op: "update", id: "a", changes: { x: 10 } };
  const proposal = await f.tool.request({ method: "scene_propose", ...args, operations: [operation] });
  operation.changes.x = 999;
  f.tool.approve(proposal.proposalId);
  await f.tool.request({ method: "scene_apply", ...args, proposalId: proposal.proposalId, idempotencyKey: "apply" });
  assert.equal(f.state.document.scene.elements[0].x, 10);
});

test("typed operations reject scripts and unsafe fonts; cancellation prevents commit", async () => {
  const f = fixture();
  for (const element of [
    { id: "a", type: "rectangle", javascript: "alert(1)" },
    { id: "a", type: "text", fontFamily: 2 },
  ])
    await assert.rejects(
      f.tool.request({ method: "scene_propose", ...f.args(), operations: [{ op: "create", element }] }),
      { code: "invalid" },
    );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    f.tool.request({ method: "scene_read", documentId: f.state.target }, { signal: controller.signal }),
    { code: "cancelled" },
  );
  assert.equal(f.writes, 0);
});

test("connect/group/align/distribute/reorder compile through the normalized reducer", () => {
  const initial = reduceTransaction(
    createDocument("doc"),
    ["a", "b", "c"].map((id, index) => ({
      op: "put",
      element: createElement({ id, type: "rectangle", x: index * 150, y: index * 10 }),
    })),
  );
  const operations = compileOperations(
    initial,
    { kind: "document" },
    [],
    [
      { op: "align", ids: ["a", "b", "c"], axis: "y", edge: "start" },
      { op: "distribute", ids: ["a", "b", "c"], axis: "x" },
      { op: "group", ids: ["a", "b"], groupId: "group-1" },
      { op: "connect", id: "arrow", from: "a", to: "b" },
      { op: "reorder", ids: ["a"], position: "front" },
    ],
    createElement,
  );
  const result = reduceTransaction(initial, operations);
  assert.equal(result.revision, initial.revision + 1);
  assert.equal(result.scene.elements.at(-1).id, "a");
  assert.equal(result.scene.elements.find((element) => element.id === "arrow").startBinding.elementId, "a");
  assert.equal(result.scene.elements.find((element) => element.id === "b").y, 0);
});

test("normalized renderer dependency changes outside selection reject the whole proposal", async () => {
  const f = fixture();
  const initial = reduceTransaction(f.state.document, [
    { op: "put", element: createElement({ id: "selected", type: "rectangle" }) },
    { op: "put", element: createElement({ id: "bound-text", type: "text", text: "keep" }) },
  ]);
  f.change({ document: initial });
  f.select(["selected"]);
  const tools = createToolAdapter({
    document: f.document,
    selection: () => ["selected"],
    createElement,
    normalizeScene(scene) {
      return {
        ...scene,
        elements: scene.elements.map((element) => (element.id === "bound-text" ? { ...element, width: 999 } : element)),
      };
    },
  });
  await assert.rejects(
    tools.request({
      method: "scene_propose",
      ...f.args(),
      scope: { kind: "selection", ids: ["selected"] },
      operations: [{ op: "update", id: "selected", changes: { width: 200 } }],
    }),
    { code: "out-of-scope" },
  );
  assert.equal(f.writes, 0);
  assert.equal(f.state.document.scene.elements[1].width, 100);
});

test("selection proposal admission does not scan the entire source scene for every existing shape", async () => {
  const f = fixture(),
    document = createDocument("large-selection");
  document.scene.elements = Array.from({ length: 2000 }, (_, i) => createElement({ id: "a" + i, type: "rectangle" }));
  f.change({ document });
  f.select(["a0"]);
  let largeScans = 0;
  const original = Array.prototype.some;
  Array.prototype.some = function (...args) {
    if (this.length === 2000) largeScans++;
    return original.apply(this, args);
  };
  try {
    const proposal = await f.tool.request({
      method: "scene_propose",
      ...f.args(),
      scope: { kind: "selection", ids: ["a0"] },
      operations: [{ op: "update", id: "a0", changes: { x: 25 } }],
    });
    assert.deepEqual(proposal.affectedIds, ["a0"]);
    assert.ok(largeScans < 10, "Full-scene admission scans must remain bounded independently of unchanged shape count");
    assert.equal(f.writes, 0);
  } finally {
    Array.prototype.some = original;
  }
});

test("proposal yields between operations and aborts before publishing a partial preview", async () => {
  const f = fixture();
  const controller = new AbortController();
  let created = 0,
    published = 0;
  const tool = createToolAdapter({
    document: f.document,
    selection: () => [],
    makeId: () => "never-published",
    createElement(shape) {
      created++;
      if (created === 1) queueMicrotask(() => controller.abort());
      return createElement(shape);
    },
    onProposal() {
      published++;
    },
  });
  await assert.rejects(
    tool.request(
      {
        method: "scene_propose",
        ...f.args(),
        operations: Array.from({ length: 10 }, (_, i) => ({
          op: "create",
          element: { id: "a" + i, type: "rectangle" },
        })),
      },
      { signal: controller.signal },
    ),
    { code: "cancelled" },
  );
  assert.equal(created, 1);
  assert.equal(published, 0);
  assert.equal(f.writes, 0);
  assert.throws(() => tool.approve("never-published"), { code: "not-found" });
});

test("proposal rechecks exact version and lifecycle after yielding", async () => {
  for (const patch of [
    { version: 2 },
    { generation: "replacement" },
    { pending: true },
    { frozen: true },
    { blocked: true },
  ]) {
    const f = fixture();
    let published = 0;
    const tool = createToolAdapter({
      document: f.document,
      selection: () => [],
      makeId: () => "never-published",
      createElement(shape) {
        queueMicrotask(() => f.change(patch));
        return createElement(shape);
      },
      onProposal() {
        published++;
      },
    });
    await assert.rejects(
      tool.request({
        method: "scene_propose",
        ...f.args(),
        operations: [{ op: "create", element: { id: "a", type: "rectangle" } }],
      }),
      { code: patch.version || patch.generation ? "stale" : "busy" },
    );
    assert.equal(published, 0);
    assert.equal(f.writes, 0);
  }
});

test("selection changes during proposal work reject the unpublished preview", async () => {
  const f = fixture();
  f.change({
    document: reduceTransaction(f.state.document, [
      { op: "put", element: createElement({ id: "a", type: "rectangle" }) },
    ]),
  });
  let selected = ["a"];
  const tool = createToolAdapter({
    document: f.document,
    selection: () => selected,
    createElement,
    normalizeScene(scene) {
      queueMicrotask(() => {
        selected = [];
      });
      return scene;
    },
  });
  await assert.rejects(
    tool.request({
      method: "scene_propose",
      ...f.args(),
      scope: { kind: "selection", ids: ["a"] },
      operations: [{ op: "update", id: "a", changes: { x: 2 } }],
    }),
    { code: "invalid-scope" },
  );
  assert.equal(f.writes, 0);
});

test("apply rechecks document ownership after yielding before the atomic commit", async () => {
  for (const changed of ["version", "selection", "cancelled"]) {
    const f = fixture();
    f.change({
      document: reduceTransaction(f.state.document, [
        { op: "put", element: createElement({ id: "a", type: "rectangle" }) },
      ]),
    });
    f.select(["a"]);
    const args = { ...f.args(), scope: { kind: "selection", ids: ["a"] } };
    const proposal = await f.tool.request({
      method: "scene_propose",
      ...args,
      operations: [{ op: "update", id: "a", changes: { x: 2 } }],
    });
    f.tool.approve(proposal.proposalId);
    const controller = new AbortController();
    const snapshot = f.document.snapshot;
    f.document.snapshot = () => {
      const value = snapshot();
      queueMicrotask(() => {
        if (changed === "version") f.change({ version: 2 });
        else if (changed === "selection") f.select([]);
        else controller.abort();
      });
      return value;
    };
    await assert.rejects(
      f.tool.request(
        { method: "scene_apply", ...args, proposalId: proposal.proposalId, idempotencyKey: "yielded" },
        { signal: controller.signal },
      ),
      { code: changed === "version" ? "stale" : changed === "selection" ? "invalid-scope" : "cancelled" },
    );
    assert.equal(f.writes, 0);
    assert.equal(f.state.document.scene.elements[0].x, 0);
  }
});

test("cooperative exports reject cancelled and changed snapshots before returning data", async () => {
  for (const changed of ["version", "cancelled"]) {
    const f = fixture(),
      controller = new AbortController();
    const tool = createToolAdapter({
      document: f.document,
      selection: () => [],
      createElement,
      exportScene: async (_scene, _format, control) => {
        if (control) assert.equal(control.signal, controller.signal);
        if (changed === "version") f.change({ version: 2 });
        else controller.abort();
        return { data: "complete-svg", mimeType: "image/svg+xml" };
      },
    });
    await assert.rejects(
      tool.request({ method: "scene_export", ...f.args(), format: "svg" }, { signal: controller.signal }),
      { code: changed === "version" ? "stale" : "cancelled" },
    );
    assert.equal(f.writes, 0);
  }
});

test("a clean lifecycle freeze still allows read-only export", async () => {
  const f = fixture();
  f.change({ frozen: true });
  const result = await f.tool.request({ method: "scene_export", ...f.args(), format: "svg" });
  assert.equal(result.data, "svg");
  assert.equal(f.writes, 0);
});

test("proposal yields after snapshot before the first compile and rechecks authority", async () => {
  for (const mode of ["cancelled", "stale", "busy"]) {
    const f = fixture(),
      controller = new AbortController();
    let created = 0,
      published = 0;
    const document = {
      ...f.document,
      metadata: () => f.state,
      snapshot: () => {
        const state = f.document.snapshot();
        queueMicrotask(() => {
          if (mode === "cancelled") controller.abort();
          else if (mode === "stale") f.change({ version: 2 });
          else f.change({ frozen: true });
        });
        return state;
      },
    };
    const tool = createToolAdapter({
      document,
      selection: () => [],
      createElement: (shape) => {
        created++;
        return createElement(shape);
      },
      onProposal: () => {
        published++;
      },
    });
    await assert.rejects(
      tool.request(
        {
          method: "scene_propose",
          ...f.args(),
          operations: [{ op: "create", element: { id: "first", type: "rectangle" } }],
        },
        { signal: controller.signal },
      ),
      { code: mode },
    );
    assert.equal(created, 0, mode + " must prevent the first compiler step");
    assert.equal(published, 0);
    assert.equal(f.writes, 0);
  }
});
