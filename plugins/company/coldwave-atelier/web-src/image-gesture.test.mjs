import test from "node:test";
import assert from "node:assert/strict";
import { createImageGesture } from "./image-gesture.mjs";
import { createDocument, serializeDocument, LIMITS } from "./core.mjs";

const image = (id = "image-1", fileId = null) => ({ id, type: "image", fileId, x: 0, y: 0, width: 100, height: 80 });
const rectangle = { id: "rectangle", type: "rectangle", x: 0, y: 0, width: 40, height: 40 };
const asset = { id: "file-1", mimeType: "image/png", dataURL: "data:image/png;base64,YQ==" };
function fixture(elements, appState = {}, files = {}) {
  const state = { elements, appState, files };
  const updates = [],
    tools = [];
  return {
    state,
    updates,
    tools,
    getSceneElements: () => state.elements,
    getAppState: () => state.appState,
    getFiles: () => state.files,
    updateScene(update) {
      updates.push(update);
      state.elements = update.elements;
      state.appState = { ...state.appState, ...update.appState };
    },
    setActiveTool(tool) {
      tools.push(tool);
    },
  };
}

test("unplaced cursor previews never enter the committable scene, even after their asset loads", () => {
  const gesture = createImageGesture();
  const preview = image();
  const elements = [rectangle, preview];
  const state = { pendingImageElementId: preview.id };
  assert.deepEqual(gesture.observe(elements, state, {}), [rectangle]);
  preview.fileId = asset.id;
  assert.deepEqual(gesture.observe(elements, state, { [asset.id]: asset }), [rectangle]);
  assert.equal(elements.length, 2, "Observation never mutates the engine scene");
});

test("only engine-announced loading images are deferred; committed missing assets remain visible to validation", () => {
  const gesture = createImageGesture();
  const loading = image();
  const committed = image("committed", "missing-file");
  assert.deepEqual(gesture.observe([loading, committed], { newElement: loading }, {}), [committed]);
  gesture.reset();
  assert.deepEqual(gesture.observe([loading, committed], {}, {}), [loading, committed]);
});

test("finish waits for a placed image file and returns the complete scene without a host edit", async () => {
  const placed = image();
  const api = fixture([rectangle, placed], { newElement: placed });
  let frames = 0;
  const gesture = createImageGesture({
    nextFrame: async () => {
      frames++;
      placed.fileId = asset.id;
      api.state.files = { [asset.id]: asset };
      api.state.appState = { newElement: null, pendingImageElementId: null };
    },
  });
  gesture.observe(api.state.elements, api.state.appState, api.state.files);
  const result = await gesture.finish(api);
  assert.equal(frames, 1);
  assert.deepEqual(result.elements, [rectangle, placed]);
  assert.deepEqual(result.files, { [asset.id]: asset });
  assert.equal(api.updates.length, 0);
});

test("finish cancels only the unplaced preview and late initialization cannot resurrect it", async () => {
  const preview = image();
  const committed = image("committed", "missing-file");
  const api = fixture([rectangle, preview, committed], { pendingImageElementId: preview.id, newElement: preview });
  const gesture = createImageGesture();
  const result = await gesture.finish(api);
  assert.deepEqual(result.elements, [rectangle, committed]);
  assert.equal(api.state.appState.pendingImageElementId, null);
  assert.equal(api.state.appState.newElement, null);
  assert.equal(api.updates[0].captureUpdate, "NEVER");
  assert.deepEqual(api.tools, [{ type: "selection" }]);
  preview.fileId = asset.id;
  api.state.files = { [asset.id]: asset };
  assert.deepEqual(api.getSceneElements(), [rectangle, committed]);
  assert.deepEqual(gesture.observe([...api.state.elements, preview], api.state.appState, api.state.files), [
    rectangle,
    committed,
  ]);
});

test("a paused frame cannot block the image deadline or delete a placed loading image", { timeout: 1000 }, async () => {
  const placed = image();
  const api = fixture([placed], { newElement: placed });
  const gesture = createImageGesture({ nextFrame: () => new Promise(() => {}), timeoutMs: 10 });
  await assert.rejects(gesture.finish(api), { code: "image-pending" });
  assert.deepEqual(api.state.elements, [placed]);
  assert.equal(api.updates.length, 0);
});

test("abort interrupts a paused image frame and preserves the placed draft", { timeout: 1000 }, async () => {
  const placed = image();
  const api = fixture([placed], { newElement: placed });
  let enter;
  const entered = new Promise((resolve) => {
    enter = resolve;
  });
  const gesture = createImageGesture({
    nextFrame: () => {
      enter();
      return new Promise(() => {});
    },
  });
  const controller = new AbortController();
  const pending = gesture.finish(api, { signal: controller.signal });
  const rejected = assert.rejects(pending, { code: "cancelled" });
  await entered;
  controller.abort();
  await rejected;
  assert.deepEqual(api.state.elements, [placed]);
  assert.equal(api.updates.length, 0);
});

test("an already cancelled flush does not remove a preview", async () => {
  const preview = image();
  const api = fixture([preview], { pendingImageElementId: preview.id });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(createImageGesture().finish(api, { signal: controller.signal }), { code: "cancelled" });
  assert.equal(api.updates.length, 0);
  assert.deepEqual(api.state.elements, [preview]);
});

test("a ready asset is still subject to the document byte limit", () => {
  const ready = image("ready", asset.id);
  const files = { [asset.id]: { ...asset, dataURL: "data:image/png;base64," + "A".repeat(LIMITS.bytes) } };
  const elements = createImageGesture().observe([ready], { newElement: ready }, files);
  assert.deepEqual(elements, [ready]);
  const document = createDocument("limit-document");
  document.scene = { elements, assets: Object.values(files) };
  assert.throws(() => serializeDocument(document), { code: "limit" });
});

test("a failed image deleted by the engine no longer blocks Save", async () => {
  const failed = image();
  const api = fixture([failed], { newElement: failed });
  const gesture = createImageGesture({ nextFrame: () => assert.fail("Deleted images must not wait for an asset") });
  gesture.observe(api.state.elements, api.state.appState, api.state.files);
  failed.isDeleted = true;
  api.state.appState = {};
  const result = await gesture.finish(api);
  assert.deepEqual(result.elements, [failed], "The existing normalizer handles deleted elements");
  assert.equal(api.updates.length, 0);
});
