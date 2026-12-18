import assert from "node:assert/strict";
import test from "node:test";
import { prepareFullScenePreview, loadPreviewImage } from "./proposal-preview.mjs";
const prepare = (options) => prepareFullScenePreview({ readyImage: async () => {}, ...options });
const proposal = {
  documentId: "target",
  base: { generation: "g", version: 1 },
  before: { elements: [{ id: "a" }, { id: "context" }], assets: [] },
  after: { elements: [{ id: "a", x: 2 }, { id: "context" }], assets: [] },
};
const current = () => ({ target: "target", generation: "g", version: 1 });
test("both complete scenes are exported in order with progress and no review scope reduction", async () => {
  const scenes = [],
    progress = [],
    data = [],
    revoked = [];
  const result = await prepare({
    proposal,
    current,
    createImage: (value) => {
      data.push(value);
      return "blob:" + data.length;
    },
    revokeImage: (value) => revoked.push(value),
    yieldFrame: async () => {},
    onProgress: (v) => progress.push(v),
    exportScene: async (scene, format, _id, _state, _metadata, control) => {
      control.check();
      scenes.push(scene);
      assert.equal(format, "svg");
      return { data: "<svg>" + scene.elements.length + "</svg>" };
    },
  });
  assert.deepEqual(scenes, [proposal.before, proposal.after]);
  assert.deepEqual(progress, [1, 2]);
  assert.equal(result.images.length, 2);
  assert.ok(data.every((x) => x.includes("<svg>2</svg>")));
  result.dispose();
  result.dispose();
  assert.deepEqual(revoked, ["blob:1", "blob:2"]);
});
test("cancellation and exact version changes discard completed first preview and stop the second", async () => {
  for (const mode of ["cancelled", "stale"]) {
    const controller = new AbortController();
    let version = 1,
      calls = 0;
    await assert.rejects(
      prepare({
        proposal,
        current: () => ({ ...current(), version }),
        signal: controller.signal,
        yieldFrame: async () => {},
        exportScene: async () => {
          calls++;
          if (mode === "cancelled") controller.abort();
          else version++;
          return { data: "complete-before" };
        },
      }),
      { code: mode },
    );
    assert.equal(calls, 1);
  }
});
test("pending manual changes refuse previews and stale progress cannot publish images", async () => {
  let called = false;
  await assert.rejects(
    prepare({
      proposal,
      current: () => ({ ...current(), pending: true }),
      yieldFrame: async () => {},
      exportScene: async () => {
        called = true;
      },
    }),
    { code: "busy" },
  );
  assert.equal(called, false);
});

test("a clean lifecycle freeze does not invalidate read-only full-scene review", async () => {
  const result = await prepare({
    proposal,
    current: () => ({ ...current(), frozen: true }),
    yieldFrame: async () => {},
    exportScene: async (_scene, _format, _id, _state, _metadata, control) => {
      assert.equal(typeof control.check, "function");
      control.check();
      return { data: "<svg/>" };
    },
  });
  assert.equal(result.images.length, 2);
  result.dispose();
});

test("a later cancelled preview revokes the first complete image", async () => {
  const controller = new AbortController(),
    revoked = [];
  let calls = 0;
  await assert.rejects(
    prepare({
      proposal,
      current,
      signal: controller.signal,
      yieldFrame: async () => {},
      createImage: () => "blob:first",
      revokeImage: (url) => revoked.push(url),
      exportScene: async () => {
        if (++calls === 2) controller.abort();
        return { data: "complete-svg" };
      },
    }),
    { code: "cancelled" },
  );
  assert.deepEqual(revoked, ["blob:first"]);
});

test("proposal is not reviewable until both complete images have decoded", async () => {
  const stages = [];
  const result = await prepare({
    proposal,
    current,
    yieldFrame: async () => {},
    createImage: (data) => data,
    revokeImage: () => {},
    exportScene: async (scene) => ({ data: scene === proposal.before ? "before" : "after" }),
    readyImage: async (src) => {
      stages.push("decode:" + src);
      await Promise.resolve();
    },
    onProgress: (n) => stages.push("ready:" + n),
  });
  assert.deepEqual(stages, ["decode:before", "ready:1", "decode:after", "ready:2"]);
  result.dispose();
});
test("image decode failure rejects review and releases the complete Blob", async () => {
  const revoked = [];
  await assert.rejects(
    prepare({
      proposal,
      current,
      yieldFrame: async () => {},
      createImage: () => "blob:failed",
      revokeImage: (url) => revoked.push(url),
      exportScene: async () => ({ data: "svg" }),
      readyImage: async () => {
        throw Error("decode failed");
      },
    }),
    /decode failed/,
  );
  assert.deepEqual(revoked, ["blob:failed"]);
});
test("image decoding settles once and detaches the source on cancellation", async () => {
  const controller = new AbortController();
  let done,
    removed = 0;
  const image = {
    decode: () => new Promise((resolve) => (done = resolve)),
    removeAttribute: (name) => {
      assert.equal(name, "src");
      removed++;
    },
  };
  const pending = loadPreviewImage("blob:full", { signal: controller.signal, createImage: () => image });
  controller.abort();
  await assert.rejects(pending, { code: "cancelled" });
  done();
  await Promise.resolve();
  assert.equal(removed, 1);
  assert.equal(image.src, "blob:full");
});
