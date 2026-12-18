import { DocumentError } from "./core.mjs";
import { validateStoredLibraryItems } from "./library-import.mjs";
import { same } from "./transactions.mjs";

const failure = (code, message, cause) => Object.assign(new DocumentError(code, message), { cause });
function waitFor(work, { signal, timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(result);
    };
    const abort = () => finish(failure("cancelled", "Library wait was cancelled"));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    if (!settled && Number.isFinite(timeoutMs))
      timer = setTimeout(() => finish(failure("library-pending", "Library changes are still saving")), timeoutMs);
    Promise.resolve(work).then((result) => finish(null, result), finish);
  });
}

export function createLibraryController({
  plugin,
  onState,
  apply,
  normalize = (items) => items,
  waitForHydration = false,
  unsavedMessage = "Save or discard your unsaved library changes before closing.",
}) {
  let revision = null;
  let observedRevision = 0;
  let stored = null;
  let desired = null;
  let invalid = false;
  let change = 0;
  let error = null;
  let reading = null;
  let writing = null;
  let lastAttempt = null;
  let active = true;
  let hydrating = waitForHydration;

  const prepare = (items) => validateStoredLibraryItems(normalize(validateStoredLibraryItems(items)));
  const pending = () => invalid || (desired !== null && (stored === null || !same(desired, stored)));
  const snapshot = () => ({
    ready: revision !== null,
    revision,
    pending: pending(),
    busy: !!reading || !!writing,
    conflict: error?.code === "library-conflict",
    error: error?.code ?? null,
  });
  const emit = () => {
    if (active) onState?.(snapshot());
  };
  const conflict = () => {
    error = failure("library-conflict", "The personal library changed in another view");
    emit();
    return error;
  };
  function record(result) {
    if (result?.schemaVersion !== 1 || !Number.isSafeInteger(result.revision) || result.revision < 0)
      throw failure("library-invalid", "Invalid stored library record");
    return { revision: result.revision, libraryItems: prepare(result.libraryItems) };
  }
  async function readLatest() {
    for (let attempt = 0; attempt < 4; attempt++) {
      const result = record(await plugin.call("library.get"));
      if (result.revision >= Math.max(revision ?? 0, observedRevision)) return result;
    }
    throw failure("library-load", "The current personal library could not be read");
  }
  function startWrite() {
    if (reading || writing || revision === null || error || invalid || !pending()) return;
    if (observedRevision > revision) {
      conflict();
      return;
    }
    const sent = { expectedRevision: revision, libraryItems: structuredClone(desired) };
    const atChange = change;
    lastAttempt = sent;
    writing = Promise.resolve();
    writing = (async () => {
      try {
        const result = record(await plugin.call("library.put", sent));
        if (
          result.revision <= sent.expectedRevision ||
          result.revision < revision ||
          !same(result.libraryItems, sent.libraryItems)
        )
          throw failure("library-invalid", "Invalid library save acknowledgement");
        revision = result.revision;
        stored = result.libraryItems;
        if (change === atChange) desired = structuredClone(stored);
        if (!invalid) error = null;
        if (observedRevision > revision && pending()) conflict();
      } catch (reason) {
        if (!invalid)
          error =
            reason.code === "stale"
              ? failure("library-conflict", "The personal library changed in another view", reason)
              : failure("library-save", "The personal library could not be saved", reason);
      }
    })().finally(() => {
      writing = null;
      emit();
      if (!error && pending()) startWrite();
      else if (!error && observedRevision > revision) void refreshIdle().catch(() => {});
    });
    emit();
  }
  function read({ initial = false, discard = false, retry = false } = {}) {
    if (reading) return reading;
    const atChange = change;
    reading = (async () => {
      try {
        const result = await readLatest();
        const hasLocal = pending();
        if (change !== atChange || (!discard && hasLocal && !retry)) {
          if (invalid || !same(desired, result.libraryItems)) throw conflict();
        }
        if (retry && hasLocal && result.revision !== revision && !same(result.libraryItems, desired)) {
          const acknowledgedAttempt =
            lastAttempt &&
            result.revision === lastAttempt.expectedRevision + 1 &&
            same(result.libraryItems, lastAttempt.libraryItems);
          if (!acknowledgedAttempt) throw conflict();
        }
        const keepDesired = retry && hasLocal && !invalid && !same(desired, result.libraryItems);
        revision = result.revision;
        observedRevision = Math.max(observedRevision, revision);
        stored = result.libraryItems;
        if (!keepDesired) {
          desired = structuredClone(stored);
          invalid = false;
        }
        error = null;
        if (!initial && !keepDesired && active) await apply?.(structuredClone(stored));
        return structuredClone(desired);
      } catch (reason) {
        if (reason.code === "library-conflict") error = reason;
        else error = failure("library-load", "The personal library could not be loaded", reason);
        throw error;
      }
    })().finally(() => {
      reading = null;
      emit();
      if (!error) {
        startWrite();
        if (!pending() && observedRevision > revision) void refreshIdle().catch(() => {});
      }
    });
    emit();
    return reading;
  }
  async function refreshIdle() {
    if (hydrating || writing || reading || revision === null || error) return;
    if (pending()) throw conflict();
    return read();
  }
  function observe(items) {
    if (!active) return;
    hydrating = false;
    try {
      const next = prepare(items);
      if (revision === null && desired === null && next.length === 0) return;
      if (!invalid && desired !== null && same(next, desired)) {
        if (observedRevision > revision) void refreshIdle().catch(() => {});
        return;
      }
      desired = next;
      invalid = false;
      change++;
      if (error?.code === "library-invalid") error = null;
      emit();
      startWrite();
    } catch (reason) {
      invalid = true;
      change++;
      error = failure("library-invalid", "Only bounded vector library items can be saved", reason);
      emit();
    }
  }
  function changed(nextRevision) {
    if (!active) return;
    if (!Number.isSafeInteger(nextRevision) || nextRevision < 0 || nextRevision <= observedRevision) return;
    observedRevision = nextRevision;
    if (hydrating || revision === null || nextRevision <= revision || writing || reading) return;
    if (pending()) conflict();
    else void refreshIdle().catch(() => {});
  }
  async function drain() {
    for (;;) {
      if (error) throw error;
      if (reading) {
        await reading;
        continue;
      }
      if (writing) {
        await writing;
        continue;
      }
      if (!pending()) return;
      if (revision === null) {
        await read({ initial: true });
        continue;
      }
      startWrite();
    }
  }
  function flush(options) {
    return waitFor(drain(), options);
  }
  return {
    snapshot,
    initialize: () => read({ initial: true }),
    observe,
    changed,
    flush,
    async retry() {
      if (error?.code === "library-conflict") throw error;
      if (invalid) throw error;
      if (writing) await writing;
      await read({ retry: true });
      await flush();
    },
    async reloadSaved() {
      const reviewedChange = change;
      if (writing) await writing;
      if (change !== reviewedChange) throw conflict();
      await read({ discard: true });
    },
    async flushForDocument(request = {}) {
      if (!pending()) return;
      try {
        await flush({ signal: request.signal, ...(request.reason === "close" ? {} : { timeoutMs: 1000 }) });
      } catch (reason) {
        if (request.reason === "close" && pending()) throw failure("library-unsaved", unsavedMessage, reason);
      }
    },
    dispose() {
      active = false;
      return flush();
    },
  };
}
