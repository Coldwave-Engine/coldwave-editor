import { DocumentError } from "./core.mjs";

const cancelledError = () => new DocumentError("cancelled", "The request was cancelled");

function waitForWork(work, signal) {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(result);
    };
    const abort = () => finish(cancelledError());
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    Promise.resolve(work).then((result) => finish(null, result), finish);
  });
}

export function createPluginClient(bridge, clientId = crypto.randomUUID()) {
  let serial = 0;
  const pending = new Map();
  bridge.onMessage((raw) => {
    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      return;
    }
    if (value.clientId !== clientId || !pending.has(value.id)) return;
    const entry = pending.get(value.id);
    if (value.error?.retryable === true && entry.retry(value.error.retryAfterMs)) return;
    const error = value.error ? new DocumentError(value.error.code, value.error.message) : null;
    entry.finish(error, value.result);
  });
  return {
    call(method, params = {}, { signal } = {}) {
      const id = `${++serial}`;
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(cancelledError());
          return;
        }
        let retried = false;
        let retryTimer;
        const payload = JSON.stringify({ id, clientId, method, params });
        const finish = (error, result) => {
          if (!pending.delete(id)) return;
          clearTimeout(timer);
          clearTimeout(retryTimer);
          signal?.removeEventListener("abort", abort);
          if (error) reject(error);
          else resolve(result);
        };
        const send = () => {
          try {
            Promise.resolve(bridge.postMessage(payload)).catch(finish);
          } catch (error) {
            finish(error);
          }
        };
        const retry = (retryAfterMs) => {
          if (retried || signal?.aborted) return false;
          retried = true;
          const waitMs = Math.min(2_500, Math.max(150, (Number(retryAfterMs) || 1_000) + 150));
          retryTimer = setTimeout(() => {
            if (!pending.has(id) || signal?.aborted) return;
            send();
          }, waitMs);
          return true;
        };
        const abort = () => finish(cancelledError());
        const timer = setTimeout(() => finish(new DocumentError("timeout", "The plugin did not respond")), 12_000);
        pending.set(id, { finish, retry });
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) {
          abort();
          return;
        }
        send();
      });
    },
  };
}

export function createRecovery({ plugin, onAvailable, onError }) {
  let diskHash = null;
  let revision = 0;
  let barrierToken = null;
  let loaded = false;
  let latest = null;
  let timer;
  let work = Promise.resolve();
  let active = true;
  let epoch = 0;
  let lastRecord = null;
  const report = (error) => {
    onError?.(error);
  };
  async function refresh({ signal, check } = {}) {
    const result = await plugin.call("recovery.get", {}, { signal });
    check?.();
    diskHash = result.diskHash;
    revision = result.checkpointRevision ?? result.record?.revision ?? 0;
    lastRecord = result.record;
    barrierToken = result.barrierToken ?? null;
    return result;
  }
  function schedule() {
    clearTimeout(timer);
    if (!active || diskHash === null || !latest) return;
    timer = setTimeout(() => {
      const captured = latest;
      const atEpoch = epoch;
      work = work
        .then(async () => {
          if (!active || atEpoch !== epoch || !captured) return;
          const send = () => plugin.call("recovery.checkpoint", { ...captured, expectedRevision: revision });
          try {
            const result = await send();
            revision = result.revision;
          } catch (error) {
            if (error.code !== "stale") throw error;
            await refresh();
            if (atEpoch !== epoch) return;
            const compatible =
              !lastRecord ||
              (lastRecord.generation === captured.generation &&
                lastRecord.version <= captured.version &&
                (!lastRecord.pending || lastRecord.frameId === captured.frameId));
            if (!compatible) throw new DocumentError("recovery-conflict", "Another editor has a newer recovery draft");
            const result = await send();
            revision = result.revision;
          }
        })
        .catch(report);
    }, 250);
  }
  async function load() {
    const result = await refresh();
    if (!loaded && latest) latest = { ...latest, baseHash: diskHash, barrierToken };
    loaded = true;
    if (result.record) onAvailable?.(result);
    schedule();
    return result;
  }
  function checkpoint(value) {
    epoch++;
    latest = { ...value, baseHash: diskHash, barrierToken };
    schedule();
  }
  async function clear(state, signal) {
    if (signal?.aborted) throw cancelledError();
    const acknowledged =
      latest?.pending === false &&
      latest.generation === state.generation &&
      latest.version === state.version &&
      latest.draftText === state.text
        ? latest
        : null;
    const atEpoch = ++epoch;
    clearTimeout(timer);
    latest = null;
    const check = () => {
      if (signal?.aborted || atEpoch !== epoch) throw new DocumentError("cancelled", "Recovery cleanup was cancelled");
    };
    await waitForWork(work, signal);
    check();
    const remove = () => {
      check();
      return plugin.call(
        "recovery.delete",
        {
          expectedRevision: revision,
          generation: state.generation,
          version: state.version,
          savedText: state.text,
          reviewed: false,
        },
        { signal },
      );
    };
    try {
      const result = await remove();
      check();
      revision = result.revision;
    } catch (error) {
      if (error.code !== "stale") throw error;
      check();
      await refresh({ signal, check });
      check();
      if (!lastRecord) return;
      if (lastRecord.generation !== state.generation || lastRecord.version > state.version) throw error;
      if (lastRecord.draftText !== state.text) {
        // A cancelled gesture or host undo may supersede an older durable draft
        // without document.replace. Only this frame's matching acknowledgement can retire it.
        if (!acknowledged || (lastRecord.pending && lastRecord.frameId !== acknowledged.frameId)) throw error;
        const result = await plugin.call(
          "recovery.checkpoint",
          { ...acknowledged, expectedRevision: revision },
          { signal },
        );
        check();
        revision = result.revision;
      }
      const result = await remove();
      check();
      revision = result.revision;
    }
    check();
    await refresh({ signal, check });
    check();
  }
  async function reserve(value, expectedRevision) {
    clearTimeout(timer);
    latest = null;
    epoch++;
    await work;
    const result = await plugin.call("recovery.reserve", {
      ...value,
      baseHash: diskHash,
      barrierToken,
      expectedRevision,
    });
    revision = result.revision;
    lastRecord = { ...value, revision };
    return lastRecord;
  }
  async function complete(value, expectedRevision) {
    clearTimeout(timer);
    latest = null;
    epoch++;
    await work;
    const result = await plugin.call("recovery.checkpoint", {
      ...value,
      baseHash: diskHash,
      barrierToken,
      expectedRevision,
    });
    revision = result.revision;
    lastRecord = { ...value, revision };
  }
  async function discard(state, expectedRevision) {
    clearTimeout(timer);
    latest = null;
    epoch++;
    await work;
    const result = await plugin.call("recovery.delete", {
      expectedRevision,
      generation: state.generation,
      version: state.version,
      reviewed: true,
    });
    revision = result.revision;
    await refresh();
  }
  async function discardOwn(state) {
    clearTimeout(timer);
    latest = null;
    epoch++;
    await work;
    const result = await refresh();
    if (!result.record) return null;
    if (result.record.generation !== state.generation || result.record.frameId !== state.frameId) return result;
    await discard(state, result.record.revision);
    return null;
  }
  return {
    discardOwn,
    load,
    checkpoint,
    clear,
    reserve,
    complete,
    discard,
    dispose() {
      active = false;
      epoch++;
      clearTimeout(timer);
    },
  };
}
