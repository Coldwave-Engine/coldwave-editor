import assert from "node:assert/strict";
import test from "node:test";
import { settleGesture } from "./settle-gesture.mjs";

function frames() {
  let next = 0;
  const pending = new Map();
  const cancelled = [];
  return {
    pending,
    cancelled,
    requestFrame(callback) {
      const handle = ++next;
      pending.set(handle, callback);
      return handle;
    },
    cancelFrame(handle) {
      cancelled.push(handle);
      pending.delete(handle);
    },
    advance() {
      const entry = pending.entries().next().value;
      assert.ok(entry, "a frame is scheduled");
      pending.delete(entry[0]);
      entry[1](0);
    },
  };
}
function watchedSignal() {
  const controller = new AbortController();
  const listeners = new Set();
  const { signal } = controller;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (type, listener, options) => {
    if (type === "abort") listeners.add(listener);
    add(type, listener, options);
  };
  signal.removeEventListener = (type, listener, options) => {
    if (type === "abort") listeners.delete(listener);
    remove(type, listener, options);
  };
  return { controller, signal, listeners };
}

test("visible gesture settling waits for both render frames", async () => {
  const clock = frames();
  const watched = watchedSignal();
  let done = false;
  const work = settleGesture({ ...clock, signal: watched.signal }).then(() => {
    done = true;
  });
  assert.equal(clock.pending.size, 1);
  clock.advance();
  await Promise.resolve();
  assert.equal(done, false);
  assert.equal(clock.pending.size, 1);
  clock.advance();
  await work;
  assert.equal(done, true);
  assert.equal(clock.pending.size, 0);
  assert.equal(watched.listeners.size, 0);
  watched.controller.abort();
  assert.equal(clock.pending.size, 0);
});

test("a hidden frame resolves through the timer and cancels its queued frame", { timeout: 500 }, async () => {
  const clock = frames();
  const watched = watchedSignal();
  await settleGesture({ ...clock, signal: watched.signal, timeoutMs: 5 });
  assert.equal(clock.pending.size, 0);
  assert.deepEqual(clock.cancelled, [1]);
  assert.equal(watched.listeners.size, 0);
});

test("the fallback also settles when visibility changes between render frames", { timeout: 500 }, async () => {
  const clock = frames();
  const work = settleGesture({ ...clock, timeoutMs: 5 });
  clock.advance();
  assert.equal(clock.pending.size, 1);
  await work;
  assert.equal(clock.pending.size, 0);
  assert.ok(clock.cancelled.includes(2));
});

test("an already cancelled drain schedules no frame", async () => {
  const clock = frames();
  const watched = watchedSignal();
  watched.controller.abort();
  await assert.rejects(settleGesture({ ...clock, signal: watched.signal }), { code: "cancelled" });
  assert.equal(clock.pending.size, 0);
  assert.deepEqual(clock.cancelled, []);
  assert.equal(watched.listeners.size, 0);
});

test("cancelling a paused drain rejects promptly and releases scheduling resources", async () => {
  const clock = frames();
  const watched = watchedSignal();
  const work = settleGesture({ ...clock, signal: watched.signal });
  const rejected = assert.rejects(work, { code: "cancelled" });
  watched.controller.abort();
  await rejected;
  assert.equal(clock.pending.size, 0);
  assert.deepEqual(clock.cancelled, [1]);
  assert.equal(watched.listeners.size, 0);
});

test("cancellation between render frames prevents successful settling", async () => {
  const clock = frames();
  const watched = watchedSignal();
  const work = settleGesture({ ...clock, signal: watched.signal });
  const rejected = assert.rejects(work, { code: "cancelled" });
  clock.advance();
  watched.controller.abort();
  await rejected;
  assert.equal(clock.pending.size, 0);
  assert.equal(watched.listeners.size, 0);
  assert.ok(clock.cancelled.includes(2));
});
