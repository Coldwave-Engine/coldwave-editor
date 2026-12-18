import { tx } from "@/platform/i18n";
import { BoundDocumentError } from "./boundDocument";
import type { BoundDocumentFrame, FrameDocument, TextChange } from "./boundDocument";
import { registerDocumentRequestTarget } from "./documentRequests";

const CONNECTING_READS = new Set(["document.get", "document.bytes", "document.size", "document.readRange"]);

interface Reply {
  instance?: unknown;
  hostReply?: unknown;
  value?: unknown;
  error?: unknown;
}
const MAX_EDIT = 64 << 20;
const MAX_INSTANCES = 1024;

/** A frame lease is replaced on navigation; late replies never reach its successor. */
export function frameDocumentBridge(
  document: FrameDocument | null,
  pluginId: string,
  view: string,
  post: (message: object, transfer?: Transferable[]) => void,
  parseChanges: (value: unknown, length: number) => TextChange[],
  minimalChange: (from: string, to: string) => TextChange | null,
) {
  let instance: string | null = null;
  const retired = new Set<string>();
  let lease: BoundDocumentFrame | undefined;
  let live = true;
  let sequence = 0;
  let connecting: { token: string; abort: AbortController; promise: Promise<void> } | null = null;
  let offSubscribe = () => {};
  let offDrain = () => {};
  let offResume = () => {};
  let offCheckpoint = () => {};
  let offTarget = () => {};
  const waiting = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; cleanup: () => void }
  >();

  const hostCall = (op: string, args: unknown, signal?: AbortSignal): Promise<unknown> => {
    if (!live || !instance || signal?.aborted) return Promise.reject(new BoundDocumentError("closed"));
    const id = `${instance}:${++sequence}`;
    const current = instance;
    return new Promise((resolve, reject) => {
      const stop = () => {
        waiting.delete(id);
        reject(Object.assign(new Error(tx("The document request was cancelled.")), { code: "cancelled" }));
        post({ instance: current, hostCancel: id });
        cleanup();
      };
      const timer = setTimeout(stop, 25_000);
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
      };
      waiting.set(id, { resolve, reject, cleanup });
      signal?.addEventListener("abort", stop, { once: true });
      post({ instance: current, hostCall: id, op, args });
    });
  };
  const release = () => {
    offTarget();
    offDrain();
    offResume();
    offCheckpoint();
    offSubscribe();
    offTarget = offDrain = offResume = offCheckpoint = offSubscribe = () => {};
    for (const [id, p] of waiting) {
      p.cleanup();
      post({ instance, hostCancel: id });
      p.reject(new BoundDocumentError("closed"));
      waiting.delete(id);
    }
    lease?.dispose();
    lease = undefined;
  };
  const retire = () => {
    if (instance !== null && retired.size < MAX_INSTANCES) retired.add(instance);
  };
  const cancelConnection = () => {
    if (!connecting) return;
    if (retired.size < MAX_INSTANCES) retired.add(connecting.token);
    connecting.abort.abort();
    connecting = null;
  };
  const reset = () => {
    cancelConnection();
    retire();
    release();
    instance = null;
  };
  const connect = async (token: unknown) => {
    const next = typeof token === "string" && token.length <= 128 ? token : "legacy";
    if (instance === next) return;
    if (retired.has(next)) throw new BoundDocumentError("stale");
    if (retired.size >= MAX_INSTANCES)
      throw Object.assign(new Error(tx("Reload the document editor to reconnect.")), { code: "frame-limit" });
    if (connecting?.token === next) return connecting.promise;
    cancelConnection();
    const attempt = { token: next, abort: new AbortController(), promise: Promise.resolve() };
    connecting = attempt;
    attempt.promise = (async () => {
      const nextLease = document?.registerFrameWhenReady
        ? await document.registerFrameWhenReady(attempt.abort.signal)
        : document?.registerFrame?.();
      if (!live || attempt.abort.signal.aborted) {
        nextLease?.dispose();
        throw new BoundDocumentError(live ? "stale" : "closed");
      }
      retire();
      release();
      instance = next;
      lease = nextLease;
      offSubscribe = (lease ?? document)?.subscribe((state) => post({ instance: next, document: state })) ?? (() => {});
    })().finally(() => {
      if (connecting === attempt) connecting = null;
    });
    return attempt.promise;
  };
  const bound = () => {
    if (!lease) throw new Error(tx("This document editor does not support lifecycle requests."));
    return lease;
  };
  const receive = (reply: Reply) => {
    if (typeof reply.hostReply !== "string") return false;
    if (reply.instance !== instance) return true;
    const p = waiting.get(reply.hostReply);
    if (!p) return true;
    waiting.delete(reply.hostReply);
    p.cleanup();
    if (reply.error !== undefined) p.reject(new Error(String(reply.error)));
    else p.resolve(reply.value);
    return true;
  };
  const run = async (
    op: string,
    args: Record<string, unknown>,
    token: unknown,
  ): Promise<[unknown, Transferable[]?]> => {
    if (!live) throw new BoundDocumentError("closed");
    if (!document) {
      const error = new Error(tx("This editor has no document."));
      if (op === "document.get") Object.assign(error, { code: "no-document" });
      throw error;
    }
    // A read connects the frame as `document.get` does: a binary editor may ask the size or a
    // range of bytes before it asks anything else.
    if (CONNECTING_READS.has(op)) await connect(token);
    if ((typeof token === "string" ? token : "legacy") !== instance) throw new BoundDocumentError("stale");
    if (!live) throw new BoundDocumentError("closed");
    const current = (lease ?? document).read();
    switch (op) {
      case "document.get":
        return [{ ...current, frameId: lease?.id, target: lease?.id }];
      case "document.bytes": {
        const bytes = await document.bytes();
        return [bytes, [bytes.buffer as ArrayBuffer]];
      }
      case "document.size": {
        if (!document.size) throw new Error("this view shows no binary document");
        return [await document.size()];
      }
      case "document.readRange": {
        if (!document.readRange) throw new Error("this view shows no binary document");
        const { offset, length } = args;
        if (
          typeof offset !== "number" ||
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          typeof length !== "number" ||
          !Number.isSafeInteger(length) ||
          length < 0 ||
          length > 1024 * 1024 ||
          !Number.isSafeInteger(offset + length)
        )
          throw new Error("invalid byte range (at most 1 MiB per read)");
        const bytes = await document.readRange(offset, length);
        return [bytes, [bytes.buffer as ArrayBuffer]];
      }
      case "document.pending":
        bound().setPending(args.pending === true);
        return [null];
      case "document.lifecycle": {
        offDrain();
        offResume();
        offCheckpoint();
        offDrain = offResume = offCheckpoint = () => {};
        if (args.enabled === true) {
          offDrain = bound().onDrain(async (request, signal) => {
            await hostCall("document.flush", request, signal);
          });
          offResume = bound().onResume(() => post({ instance, documentResume: true }));
          offCheckpoint = bound().onCheckpoint(async (kind, state, signal) => {
            await hostCall("document.checkpoint", { kind, state }, signal);
          });
        }
        return [null];
      }
      case "document.requests": {
        offTarget();
        offTarget = () => {};
        if (args.enabled === true) {
          const frame = bound();
          offTarget = registerDocumentRequestTarget({
            pluginId,
            view,
            target: frame.id,
            frameId: frame.id,
            read: () => frame.read(),
            request: async (requestId, request, signal) => {
              const result = await hostCall("document.request", { requestId, request, target: frame.id }, signal);
              if (typeof result !== "string") throw new Error(tx("The document editor returned an invalid response."));
              return result;
            },
          });
        }
        return [null];
      }
      case "document.resolveRecovery":
        if (
          typeof args.generation !== "string" ||
          typeof args.version !== "number" ||
          !Number.isSafeInteger(args.version)
        )
          throw new Error(tx("The document request is invalid or too large."));
        return [bound().resolveRecovery({ generation: args.generation, version: args.version })];
      case "document.save":
        await bound().save();
        return [null];
      case "document.undo":
        return [await bound().history("undo")];
      case "document.redo":
        return [await bound().history("redo")];
      case "document.edit":
      case "document.replace": {
        if (current.readOnly) throw new BoundDocumentError("read-only");
        if (typeof args.version !== "number" || !Number.isSafeInteger(args.version))
          throw new Error(tx("The document request is invalid or too large."));
        if (op === "document.replace" && (typeof args.text !== "string" || args.text.length > MAX_EDIT))
          throw new Error(tx("The document request is invalid or too large."));
        if (lease && typeof args.generation === "string" && typeof args.transactionId === "string") {
          const base = { generation: args.generation, version: args.version };
          if (op === "document.replace") return [lease.replace(base, args.text as string, args.transactionId)];
          return [lease.edit(base, parseChanges(args.edits, Number.MAX_SAFE_INTEGER), args.transactionId)];
        }
        if (args.version !== current.version) throw Object.assign(new Error("stale"), { code: "stale" });
        const change = op === "document.replace" ? minimalChange(current.text, args.text as string) : null;
        const changes =
          op === "document.replace" ? (change ? [change] : []) : parseChanges(args.edits, current.text.length);
        return [{ version: changes.length ? document.edit(current.version, changes) : current.version }];
      }
      default:
        throw new Error(tx("The document request is invalid or too large."));
    }
  };
  return {
    run,
    receive,
    reset,
    disconnect: (token: unknown) => {
      const current = typeof token === "string" ? token : "legacy";
      if (connecting?.token === current) cancelConnection();
      if (instance !== null && current === instance) reset();
    },
    dispose: () => {
      live = false;
      reset();
    },
    currentInstance: () => instance,
  };
}
