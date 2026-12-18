import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { waitForDrawingFonts } from "./font-readiness.mjs";

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

test("first editing admission waits for every registered Nunito subset, without loading unrelated faces", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fonts = new Set();
  const work = waitForDrawingFonts(fonts);
  let ready = false;
  void work.then(() => {
    ready = true;
  });
  const faces = Array.from({ length: 5 }, () => ({ ...deferred(), calls: 0 }));
  for (const face of faces)
    fonts.add({
      family: "Nunito",
      load() {
        face.calls++;
        return face.promise;
      },
    });
  fonts.add({
    family: "Excalifont",
    load() {
      assert.fail("An unrelated font must not be loaded");
    },
  });
  t.mock.timers.tick(16);
  assert.deepEqual(
    faces.map((face) => face.calls),
    [1, 1, 1, 1, 1],
  );
  for (const face of faces.slice(0, 4)) face.resolve();
  await Promise.resolve();
  assert.equal(ready, false);
  faces.at(-1).resolve();
  await work;
  assert.equal(ready, true);
  t.mock.timers.tick(4000);
});

test("a registered face already loaded on a previous mount is reusable", async () => {
  let calls = 0;
  await waitForDrawingFonts(
    new Set([
      {
        family: '"Nunito"',
        load: async () => {
          calls++;
        },
      },
    ]),
  );
  assert.equal(calls, 1);
});

test("missing registration and stalled font loads have a timer deadline even without animation frames", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const absent = waitForDrawingFonts(new Set(), { timeoutMs: 30 });
  const noRegistration = assert.rejects(absent, { code: "font-unavailable" });
  t.mock.timers.tick(31);
  await noRegistration;
  const face = deferred();
  const stalled = waitForDrawingFonts(new Set([{ family: "Nunito", load: () => face.promise }]), { timeoutMs: 30 });
  const noLoad = assert.rejects(stalled, { code: "font-unavailable" });
  t.mock.timers.tick(31);
  await noLoad;
  const retry = waitForDrawingFonts(new Set([{ family: "Nunito", load: () => face.promise }]));
  face.resolve();
  await retry;
});

test("a terminal FontFace error stays terminal on retry and never admits fallback measurements", async () => {
  const error = new Error("unavailable");
  const loaded = Promise.reject(error);
  const fonts = new Set([{ family: "Nunito", status: "error", load: () => loaded }]);
  await assert.rejects(waitForDrawingFonts(fonts), { code: "font-load-failed" });
  await assert.rejects(waitForDrawingFonts(fonts), { code: "font-load-failed" });
});

test("cancellation before registration schedules no load and removes its listener", async () => {
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    waitForDrawingFonts(
      {
        [Symbol.iterator]() {
          assert.fail("Cancelled load must not inspect faces");
        },
      },
      { signal: abort.signal },
    ),
    { code: "cancelled" },
  );
  assert.equal(getEventListeners(abort.signal, "abort").length, 0);
});

test("cancelling an in-flight font wait ignores late completion and cleans its timer and listener", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  const face = deferred();
  const work = waitForDrawingFonts(new Set([{ family: "Nunito", load: () => face.promise }]), { signal: abort.signal });
  const rejected = assert.rejects(work, { code: "cancelled" });
  abort.abort();
  await rejected;
  assert.equal(getEventListeners(abort.signal, "abort").length, 0);
  face.resolve();
  t.mock.timers.tick(4000);
});
