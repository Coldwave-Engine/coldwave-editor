import { sameJson } from "./json-equal.mjs";
import { DocumentError, parseDocument, validateDocument, LIMITS } from "./core.mjs";
import { diffScenes, reduceTransaction } from "./transactions.mjs";

function serializePrepared(document) {
  const text = JSON.stringify(document);
  if (new TextEncoder().encode(text).length > LIMITS.bytes)
    throw new DocumentError("limit", "Document byte limit exceeded");
  return text;
}

function checkCancelled(signal) {
  if (signal?.aborted) throw new DocumentError("cancelled", "The request was cancelled");
}

export async function readBoundDocument(bridge) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await bridge.get();
    } catch (error) {
      if (error.code !== "busy" || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

export async function openDocumentAdapter(bridge, callbacks = {}) {
  let state = await readBoundDocument(bridge);
  let document = parseDocument(state.text);
  let draft = null;
  let draftDocument = null;
  let recovery = null;
  let conflict = null;
  let frozen = false;
  let blocked = false;
  let drainAdmission = false;
  let disposed = false;
  let writing = null;
  let sending = null;
  let lifecycle = Promise.resolve();
  let serial = 0;
  let stage = 0;
  const cleanups = [];
  const metadata = () => ({
    ...state,
    documentId: document.documentId,
    revision: document.revision,
    pending: draft !== null,
    conflict,
    frozen,
    blocked,
  });
  const snapshot = () => ({
    ...state,
    document: structuredClone(document),
    pending: draft !== null,
    conflict,
    frozen,
    blocked,
  });
  const recoveryText = () => {
    if (!draftDocument) return null;
    if (recovery?.document === draftDocument && recovery.scene === draft) return recovery.text;
    const next = reduceTransaction(draftDocument, diffScenes(draftDocument.scene, draft));
    const text = serializePrepared(next);
    recovery = { document: draftDocument, scene: draft, next, text };
    return text;
  };
  const notify = (source) => {
    if (callbacks.onMetadata && !["host", "commit"].includes(source)) callbacks.onMetadata(metadata(), source);
    else callbacks.onState?.(snapshot(), source);
  };
  const pending = () => {
    Promise.resolve(bridge.setPending(draft !== null || conflict !== null)).catch((error) => {
      if (!disposed) callbacks.onError?.(error);
    });
    notify("pending");
  };
  const fail = (reason) => {
    conflict = reason;
    frozen = true;
    pending();
    callbacks.onConflict?.(snapshot(), recoveryText());
  };
  const requireLive = () => {
    if (disposed) throw new DocumentError("disposed", "The editor has closed");
  };
  const requestLifecycle = (work) => {
    requireLive();
    const request = lifecycle.then(() => {
      requireLive();
      return work();
    });
    lifecycle = request.catch(() => {});
    return request;
  };
  const checkBase = (base) => {
    if (!base || base.generation !== state.generation || base.version !== state.version)
      throw new DocumentError("stale", "The document changed");
  };
  function receive(next) {
    if (disposed || (next.generation === state.generation && next.version < state.version)) return;
    if (next.generation === state.generation && next.version === state.version) {
      state = { ...state, ...next };
      notify("metadata");
      return;
    }
    const oldGeneration = state.generation;
    state = { ...state, ...next };
    try {
      const parsed = next.text === sending?.text ? sending.document : parseDocument(next.text);
      if (oldGeneration !== state.generation || (draft !== null && next.text !== sending?.text))
        fail("external-change");
      document = parsed;
      notify(next.text === sending?.text ? "acknowledged" : "host");
    } catch (error) {
      fail("invalid-host-document");
      callbacks.onError?.(error);
    }
  }
  cleanups.push(bridge.onChange(receive));
  function stageScene(scene) {
    requireLive();
    if (state.readOnly || blocked || (frozen && !drainAdmission) || conflict)
      throw new DocumentError("read-only", "The editor is not accepting changes");
    const next = validateDocument({ ...document, scene });
    if (!sameJson(next.scene, document.scene)) {
      if (document.revision === Number.MAX_SAFE_INTEGER) throw new DocumentError("limit", "Revision limit exceeded");
      next.revision++;
    }
    const text = serializePrepared(next);
    draft = next.scene;
    draftDocument = document;
    recovery = { document, scene: draft, next, text };
    stage++;
    if (next.revision === document.revision && !writing) {
      draft = null;
      draftDocument = null;
      recovery = null;
    }
    pending();
    callbacks.onDraft?.(recoveryText(), {
      documentId: document.documentId,
      generation: state.generation,
      version: state.version,
      frameId: state.frameId,
    });
  }
  async function write(operations, { base, transactionId, signal, snapshot: includeDocument = true }, prepared = null) {
    requireLive();
    checkBase(base);
    if (state.readOnly || conflict) throw new DocumentError("read-only", "The document cannot be edited");
    const next = prepared ?? reduceTransaction(document, operations);
    const text = serializePrepared(next);
    if (next.revision === document.revision) return includeDocument ? snapshot() : metadata();
    checkCancelled(signal);
    const started = { generation: state.generation, version: state.version };
    sending = { text, document: next };
    let result;
    try {
      result = await bridge.replace(started.version, text, { generation: started.generation, transactionId });
      if (result.generation !== started.generation || !Number.isSafeInteger(result.version))
        throw new DocumentError("bridge-protocol", "Invalid transaction acknowledgement");
    } catch (error) {
      sending = null;
      fail("write-rejected");
      try {
        try {
          receive(await readBoundDocument(bridge));
        } catch (error) {
          disposed = true;
          for (const off of cleanups) off?.();
          throw error;
        }
      } catch {
        /* Keep the existing recovery copy. */
      }
      throw error;
    }
    sending = null;
    if (conflict || state.generation !== result.generation || state.version > result.version) {
      fail("external-change");
      throw new DocumentError("conflict", "The document changed during the transaction");
    }
    state = { ...state, text, version: result.version, dirty: true };
    document = next;
    notify("commit");
    return includeDocument ? snapshot() : metadata();
  }
  async function flush({ snapshot: includeDocument = true } = {}) {
    requireLive();
    for (;;) {
      if (conflict) throw new DocumentError("conflict", "Resolve the document conflict first");
      if (writing) {
        await writing;
        continue;
      }
      if (draft === null) return includeDocument ? snapshot() : metadata();
      const atStage = stage;
      const scene = draft;
      const base = { generation: state.generation, version: state.version };
      const prepared = recovery?.document === document && recovery.scene === scene ? recovery.next : null;
      const work = write(
        prepared ? null : diffScenes(document.scene, scene),
        {
          base,
          transactionId: `${state.frameId ?? state.target}:gesture:${++serial}`,
          snapshot: false,
        },
        prepared,
      );
      writing = work;
      try {
        await work;
        if (stage === atStage) {
          draft = null;
          draftDocument = null;
          recovery = null;
        } else draftDocument = document;
      } finally {
        if (writing === work) writing = null;
        pending();
      }
    }
  }
  async function commit(operations, options) {
    await flush({ snapshot: false });
    checkCancelled(options.signal);
    if (frozen || conflict) throw new DocumentError("busy", "The editor is frozen");
    if (writing) await writing;
    checkCancelled(options.signal);
    const work = write(operations, options);
    writing = work;
    try {
      return await work;
    } finally {
      if (writing === work) writing = null;
    }
  }
  cleanups.push(
    bridge.onFlush(async (request) => {
      if (blocked) throw new DocumentError("recovery-required", "Review the recovery copy before continuing");
      frozen = true;
      drainAdmission = true;
      notify("freeze");
      try {
        if (request.signal?.aborted) throw new DocumentError("cancelled", "The lifecycle operation was cancelled");
        await callbacks.beforeFlush?.(request);
      } finally {
        drainAdmission = false;
      }
      if (request.signal?.aborted) throw new DocumentError("cancelled", "The lifecycle operation was cancelled");
      await flush({ snapshot: false });
    }),
  );
  cleanups.push(
    bridge.onResume(() => {
      if (!conflict) frozen = false;
      notify("resume");
    }),
  );
  cleanups.push(
    bridge.onCheckpoint(async (event) => {
      if (event.state) receive(event.state);
      await callbacks.onCheckpoint?.(event);
    }),
  );
  async function discardDraft() {
    if (writing) await writing;
    const latest = await bridge.get();
    const parsed = parseDocument(latest.text);
    state = latest;
    document = parsed;
    draft = null;
    draftDocument = null;
    recovery = null;
    conflict = null;
    frozen = false;
    pending();
    notify("host");
    return snapshot();
  }
  try {
    receive(await readBoundDocument(bridge));
  } catch (error) {
    disposed = true;
    for (const off of cleanups) off?.();
    throw error;
  }
  return {
    metadata() {
      requireLive();
      return metadata();
    },
    snapshot,
    stageScene,
    flush,
    commit,
    recoveryText,
    discardDraft,
    setBlocked(value) {
      blocked = !!value;
      notify("blocked");
    },
    async history(direction) {
      return requestLifecycle(() => (direction === "undo" ? bridge.undo() : bridge.redo()));
    },
    async save() {
      return requestLifecycle(() => bridge.save());
    },
    dispose() {
      disposed = true;
      recovery = null;
      for (const off of cleanups) off?.();
    },
  };
}
