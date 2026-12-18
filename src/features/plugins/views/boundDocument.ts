import type { DocumentAttachment, DocumentSaveReason } from "@/editor/api";
import { tx } from "@/platform/i18n";

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export interface DocumentState {
  version: number;
  text: string;
  generation?: string;
}

export interface DocumentSnapshot extends DocumentState {
  generation: string;
  readOnly: boolean;
  name: string;
  dirty: boolean;
  recoveryRequired: boolean;
}

export interface DocumentBase {
  generation: string;
  version: number;
}

export interface DrainRequest {
  requestId: string;
  reason: "save" | "close" | "history";
}

export interface BoundDocumentFrame {
  id: string;
  read(): DocumentSnapshot;
  bytes(): Promise<Uint8Array>;
  subscribe(listener: (state: DocumentSnapshot) => void): () => void;
  setPending(pending: boolean): void;
  onDrain(handler: (request: DrainRequest, signal: AbortSignal) => Promise<void>): () => void;
  onResume(handler: () => void): () => void;
  onCheckpoint(
    handler: (kind: "saved" | "discarded", state: DocumentSnapshot, signal: AbortSignal) => Promise<void>,
  ): () => void;
  edit(base: DocumentBase, changes: readonly TextChange[], transactionId: string): DocumentBase;
  replace(base: DocumentBase, text: string, transactionId: string): DocumentBase;
  resolveRecovery(base: DocumentBase): DocumentBase;
  save(): Promise<void>;
  history(command: "undo" | "redo"): Promise<DocumentBase & { changed: boolean }>;
  dispose(): void;
}

/** Legacy document methods remain available to packages without the lifecycle contract. */
export interface FrameDocument {
  read(): DocumentState & { readOnly: boolean; name: string };
  bytes(): Promise<Uint8Array>;
  /** Binary documents: the file's size and a range of its bytes, without reading it whole. */
  size?(): Promise<number>;
  readRange?(offset: number, length: number): Promise<Uint8Array>;
  edit(version: number, changes: readonly TextChange[]): number;
  subscribe(listener: (state: DocumentState) => void): () => void;
  registerFrame?(): BoundDocumentFrame;
  registerFrameWhenReady?(signal: AbortSignal): Promise<BoundDocumentFrame>;
}

interface Frame {
  id: string;
  pending: boolean;
  live: boolean;
  draining: boolean;
  listeners: Set<(state: DocumentSnapshot) => void>;
  drain?: (request: DrainRequest, signal: AbortSignal) => Promise<void>;
  resume?: () => void;
  checkpoint?: (kind: "saved" | "discarded", state: DocumentSnapshot, signal: AbortSignal) => Promise<void>;
  abandoned: Set<(error: Error) => void>;
}

interface Owner {
  saveThroughGuard?: boolean;
  read(): Omit<DocumentSnapshot, "generation" | "version" | "recoveryRequired">;
  bytes(): Promise<Uint8Array>;
  edit(changes: readonly TextChange[]): void;
  synced(): Promise<void>;
  save(): Promise<void>;
  history(command: "undo" | "redo"): boolean;
  changed(): void;
}

export type BoundDocumentErrorCode =
  | "stale"
  | "closed"
  | "read-only"
  | "busy"
  | "pending"
  | "drain-timeout"
  | "transaction-conflict"
  | "transaction-limit"
  | "invalid-edit";

const errorMessages: Record<BoundDocumentErrorCode, () => string> = {
  stale: () => tx("This document changed. Reload its latest version before applying the edit."),
  closed: () => tx("This document editor is no longer connected."),
  "read-only": () => tx("This document is read-only."),
  busy: () => tx("Wait for the document to finish saving or closing."),
  pending: () => tx("The document has pending changes that could not be recovered or saved."),
  "drain-timeout": () => tx("The document editor did not finish its pending changes in time."),
  "transaction-conflict": () => tx("This document transaction ID was already used for a different edit."),
  "transaction-limit": () => tx("This document transaction exceeds the allowed size or replay limit."),
  "invalid-edit": () => tx("The document edit is outside its current text or overlaps another edit."),
};

export class BoundDocumentError extends Error {
  constructor(readonly code: BoundDocumentErrorCode) {
    super(errorMessages[code]());
  }
}

const epoch = crypto.randomUUID();
let generationSequence = 0;
const MAX_RECEIPTS = 1024;
const MAX_RECEIPT_TEXT = 16 << 20;
const fail = (code: BoundDocumentErrorCode): never => {
  throw new BoundDocumentError(code);
};

export function minimalDocumentChange(from: string, to: string): TextChange | null {
  if (from === to) return null;
  let start = 0;
  const max = Math.min(from.length, to.length);
  while (start < max && from.charCodeAt(start) === to.charCodeAt(start)) start++;
  let end = 0;
  while (end < max - start && from.charCodeAt(from.length - 1 - end) === to.charCodeAt(to.length - 1 - end)) end++;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

/** Owns frame coordination; text, persistence and history remain the editor attachment's. */
export class BoundDocument implements FrameDocument {
  readonly generation = `${epoch}:${++generationSequence}`;
  private version = 0;
  private sequence = 0;
  private frames = new Set<Frame>();
  private listeners = new Set<(state: DocumentState) => void>();
  private phase: "open" | "draining" | "frozen" | "closed" = "open";
  private operation: Promise<unknown> = Promise.resolve();
  private layoutHold: Promise<() => void> | null = null;
  private abandonedPending = false;
  private checkpointPending = false;
  private checkpointBlocked = false;
  private checkpointActive = false;
  private closePrepared = false;
  private receipts = new Map<string, { payload: string; result: DocumentBase }>();
  private receiptSize = 0;

  constructor(
    private readonly owner: Owner,
    private readonly timeoutMs = 15_000,
  ) {}

  read(): DocumentSnapshot {
    const state = this.owner.read();
    return {
      ...state,
      generation: this.generation,
      version: this.version,
      recoveryRequired: this.abandonedPending,
      dirty:
        state.dirty ||
        this.abandonedPending ||
        this.checkpointPending ||
        [...this.frames].some((frame) => frame.pending),
    };
  }

  bytes() {
    return this.owner.bytes();
  }

  isDirty() {
    return this.read().dirty;
  }

  changed() {
    if (this.phase === "closed") return;
    if (!Number.isSafeInteger(this.version + 1)) fail("closed");
    this.version++;
    this.publish();
  }

  private publish() {
    this.owner.changed();
    const state = this.read();
    for (const listener of this.listeners) this.deliver(() => listener(state));
    for (const frame of this.frames) for (const listener of frame.listeners) this.deliver(() => listener(state));
  }

  subscribe(listener: (state: DocumentState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  edit(version: number, changes: readonly TextChange[]) {
    this.writable();
    if (this.phase !== "open") fail("busy");
    if (version !== this.version) fail("stale");
    this.owner.edit(changes);
    return this.version;
  }

  private writable() {
    if (this.phase === "closed") fail("closed");
    if (this.owner.read().readOnly) fail("read-only");
  }

  private deliver(callback: () => void) {
    try {
      callback();
    } catch (error) {
      console.warn("custom editor listener", error);
    }
  }

  registerFrame(): BoundDocumentFrame {
    if (this.phase === "closed") fail("closed");
    if (this.phase !== "open") fail("busy");
    const frame: Frame = {
      id: `${this.generation}/${++this.sequence}`,
      pending: false,
      live: true,
      draining: false,
      listeners: new Set(),
      abandoned: new Set(),
    };
    this.frames.add(frame);
    const alive = () => {
      if (!frame.live || this.phase === "closed") fail("closed");
    };
    const immediate = () => {
      alive();
      if (this.phase !== "open") fail("busy");
    };
    const transact = (
      base: DocumentBase,
      transactionId: string,
      operation: unknown,
      changes: () => readonly TextChange[],
    ): DocumentBase => {
      alive();
      this.writable();
      if (base.generation !== this.generation) fail("stale");
      if (!transactionId || transactionId.length > 256) fail("transaction-limit");
      const payload = JSON.stringify([base.generation, base.version, operation]);
      if (payload.length > MAX_RECEIPT_TEXT) fail("transaction-limit");
      const previous = this.receipts.get(transactionId);
      if (previous) {
        if (previous.payload !== payload) fail("transaction-conflict");
        return { ...previous.result };
      }
      if (this.phase !== "open" && !(this.phase === "draining" && frame.draining)) fail("busy");
      if (base.version !== this.version) fail("stale");
      const edits = changes();
      if (edits.length) this.owner.edit(edits);
      const result = { generation: this.generation, version: this.version };
      while (this.receipts.size >= MAX_RECEIPTS || this.receiptSize + payload.length > MAX_RECEIPT_TEXT) {
        const first = this.receipts.keys().next().value;
        if (first === undefined) break;
        this.receiptSize -= this.receipts.get(first)!.payload.length;
        this.receipts.delete(first);
      }
      this.receipts.set(transactionId, { payload, result });
      this.receiptSize += payload.length;
      return { ...result };
    };
    return {
      id: frame.id,
      read: () => {
        alive();
        return this.read();
      },
      bytes: () => {
        alive();
        return this.bytes();
      },
      subscribe: (listener) => {
        alive();
        frame.listeners.add(listener);
        return () => {
          frame.listeners.delete(listener);
        };
      },
      setPending: (pending) => {
        alive();
        if (pending && this.phase !== "open" && !frame.draining) fail("busy");
        if (frame.pending === pending) return;
        frame.pending = pending;
        this.publish();
      },
      onDrain: (handler) => {
        alive();
        frame.drain = handler;
        return () => {
          if (frame.drain === handler) frame.drain = undefined;
        };
      },
      onResume: (handler) => {
        alive();
        frame.resume = handler;
        return () => {
          if (frame.resume === handler) frame.resume = undefined;
        };
      },
      onCheckpoint: (handler) => {
        alive();
        frame.checkpoint = handler;
        return () => {
          if (frame.checkpoint === handler) frame.checkpoint = undefined;
        };
      },
      edit: (base, changes, transactionId) =>
        transact(base, transactionId, ["edit", changes], () => {
          const length = this.owner.read().text.length;
          let at = 0;
          for (const change of changes) {
            if (
              !Number.isSafeInteger(change.from) ||
              !Number.isSafeInteger(change.to) ||
              typeof change.insert !== "string" ||
              change.from < at ||
              change.to < change.from ||
              change.to > length
            )
              fail("invalid-edit");
            at = change.to;
          }
          return changes;
        }),
      replace: (base, text, transactionId) =>
        transact(base, transactionId, ["replace", text], () => {
          const change = minimalDocumentChange(this.owner.read().text, text);
          return change ? [change] : [];
        }),
      resolveRecovery: (base) => {
        alive();
        if (base.generation !== this.generation || base.version !== this.version) fail("stale");
        this.writable();
        if (this.phase !== "open") fail("busy");
        this.abandonedPending = false;
        this.publish();
        return { generation: this.generation, version: this.version };
      },
      save: () => {
        alive();
        if (this.phase !== "open" && !(this.checkpointBlocked && !this.checkpointActive)) fail("busy");
        return this.save();
      },
      history: (command) => {
        immediate();
        return this.history(command);
      },
      dispose: () => {
        if (!frame.live) return;
        frame.live = false;
        this.frames.delete(frame);
        this.abandonedPending ||= frame.pending;
        for (const reject of frame.abandoned) reject(new BoundDocumentError("closed"));
        frame.abandoned.clear();
        frame.listeners.clear();
        this.publish();
      },
    };
  }

  registerFrameWhenReady(signal: AbortSignal): Promise<BoundDocumentFrame> {
    return this.serialize(async () => {
      if (signal.aborted) fail("closed");
      return this.registerFrame();
    });
  }

  private serialize<T>(run: () => Promise<T>): Promise<T> {
    const result = this.operation.then(run);
    this.operation = result.catch(() => {});
    return result;
  }

  private async request(frame: Frame, run: (signal: AbortSignal) => Promise<void>) {
    if (!frame.live) fail("closed");
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    let rejectFrame: (error: Error) => void = () => {};
    const stopped = new Promise<never>((_, reject) => {
      rejectFrame = (error) => {
        reject(error);
        controller.abort(error);
      };
      frame.abandoned.add(rejectFrame);
      timer = setTimeout(() => rejectFrame(new BoundDocumentError("drain-timeout")), this.timeoutMs);
    });
    try {
      await Promise.race([
        Promise.resolve().then(() => {
          if (controller.signal.aborted) throw controller.signal.reason;
          return run(controller.signal);
        }),
        stopped,
      ]);
    } finally {
      clearTimeout(timer!);
      frame.abandoned.delete(rejectFrame);
    }
  }

  private async drain(reason: DrainRequest["reason"]) {
    if (this.phase === "closed") fail("closed");
    if (this.abandonedPending && reason !== "close") fail("pending");
    if (this.phase === "frozen") return;
    this.phase = "draining";
    const frames = [...this.frames];
    const request = { requestId: `${this.generation}/drain/${++this.sequence}`, reason };
    // Start every frame before awaiting any: a pending sibling must freeze too.
    const results = await Promise.allSettled(
      frames.map(async (frame) => {
        frame.draining = true;
        try {
          if (frame.drain) await this.request(frame, (signal) => frame.drain!(request, signal));
          if (frame.pending) fail("pending");
        } finally {
          frame.draining = false;
        }
      }),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
    if ((this.abandonedPending && reason !== "close") || [...this.frames].some((frame) => frame.pending))
      fail("pending");
    await this.owner.synced();
    if (this.phase !== "draining") fail("closed");
    this.phase = "frozen";
  }

  private resume() {
    if (this.phase === "closed" || this.checkpointBlocked || this.checkpointActive || this.closePrepared) return;
    this.phase = "open";
    for (const frame of this.frames) {
      frame.draining = false;
      if (frame.resume) this.deliver(frame.resume);
    }
    this.publish();
  }

  private async checkpoint(kind: "saved" | "discarded") {
    this.checkpointActive = true;
    try {
      const state = this.read();
      const results = await Promise.allSettled(
        [...this.frames].map(async (frame) => {
          if (frame.checkpoint) await this.request(frame, (signal) => frame.checkpoint!(kind, state, signal));
        }),
      );
      const failure = results.find((result) => result.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
      this.checkpointPending = false;
      this.checkpointBlocked = false;
    } catch (error) {
      this.checkpointPending = true;
      this.checkpointBlocked = true;
      if (this.phase !== "closed") this.phase = "frozen";
      throw error;
    } finally {
      this.checkpointActive = false;
      this.publish();
    }
  }

  prepareLayout(): Promise<() => void> {
    if (this.layoutHold) return this.layoutHold;
    let ready!: (release: () => void) => void;
    let failed!: (error: unknown) => void;
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hold = new Promise<() => void>((resolve, reject) => {
      ready = resolve;
      failed = reject;
    });
    this.layoutHold = hold;
    void this.serialize(async () => {
      try {
        if (this.checkpointBlocked) fail("pending");
        await this.drain("save");
        ready(release);
        await released;
      } finally {
        if (this.layoutHold === hold) this.layoutHold = null;
        this.resume();
      }
    }).catch(failed);
    return hold;
  }

  flush(): Promise<void> {
    return this.serialize(async () => {
      try {
        await this.drain("save");
      } finally {
        this.resume();
      }
    });
  }

  save(): Promise<void> {
    if (this.owner.saveThroughGuard) return this.owner.save();
    return this.saveWithBarrier(() => this.owner.save());
  }

  saveWithBarrier(write: () => Promise<void>, reason: DocumentSaveReason = "explicit"): Promise<void> {
    return this.serialize(async () => {
      if (this.phase === "frozen" && reason === "auto") return;
      try {
        await this.drain("save");
        this.writable();
        await write();
        if (this.owner.read().dirty) fail("pending");
        await this.checkpoint("saved");
      } finally {
        this.resume();
      }
    });
  }

  prepareClose(): Promise<void> {
    return this.serialize(async () => {
      try {
        await this.drain("close");
        this.closePrepared = true;
      } catch (error) {
        this.resume();
        throw error;
      }
    });
  }

  cancelClose() {
    this.closePrepared = false;
    this.resume();
  }

  discard(): Promise<void> {
    return this.serialize(async () => {
      if (this.phase === "closed") fail("closed");
      await this.checkpoint("discarded");
      this.abandonedPending = false;
      for (const frame of this.frames) frame.pending = false;
      this.publish();
    });
  }

  history(command: "undo" | "redo"): Promise<DocumentBase & { changed: boolean }> {
    return this.serialize(async () => {
      this.writable();
      if (this.phase === "frozen") fail("busy");
      try {
        await this.drain("history");
        const changed = this.owner.history(command);
        await this.owner.synced();
        return { generation: this.generation, version: this.version, changed };
      } finally {
        this.resume();
      }
    });
  }

  dispose() {
    this.phase = "closed";
    for (const frame of this.frames) {
      frame.live = false;
      for (const reject of frame.abandoned) reject(new BoundDocumentError("closed"));
      frame.abandoned.clear();
      frame.listeners.clear();
    }
    this.frames.clear();
    this.listeners.clear();
    this.receipts.clear();
  }
}

/** Register saveWithBarrier for attachment.doc while this owner is alive. */
export function attachmentOwner(
  attachment: DocumentAttachment,
  name: string,
  text: () => string,
  bytes: () => Promise<Uint8Array>,
  changed: () => void,
): Owner {
  return {
    saveThroughGuard: true,
    read: () => ({ text: text(), name, readOnly: attachment.readOnly, dirty: attachment.dirty() }),
    bytes,
    edit: (changes) => attachment.edit([...changes], "input.plugin", { isolateHistory: true }),
    synced: () => attachment.synced(),
    save: () => attachment.save(),
    history: (command) => attachment[command](),
    changed,
  };
}
