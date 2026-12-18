import { tx } from "@/platform/i18n";
import type { DocumentSnapshot } from "./boundDocument";

const MAX_BYTES = 1 << 20;
export interface DocumentRequestTarget {
  pluginId: string;
  view: string;
  target: string;
  frameId: string;
  read(): DocumentSnapshot;
  request(requestId: string, request: string, signal: AbortSignal): Promise<string>;
}
const targets = new Map<string, DocumentRequestTarget>();
const pending = new Map<string, { target: DocumentRequestTarget; controller: AbortController }>();

export function registerDocumentRequestTarget(target: DocumentRequestTarget): () => void {
  if (targets.has(target.target)) throw new Error(tx("The document target is already registered."));
  targets.set(target.target, target);
  return () => {
    if (targets.get(target.target) !== target) return;
    targets.delete(target.target);
    for (const [id, request] of pending)
      if (request.target === target) {
        request.controller.abort();
        pending.delete(id);
      }
  };
}

export function cancelDocumentRequest(requestId: string): void {
  pending.get(requestId)?.controller.abort();
  pending.delete(requestId);
}

export async function dispatchDocumentRequest(
  pluginId: string,
  view: string,
  targetId: string | null,
  requestId: string,
  request: string,
): Promise<string> {
  if (typeof request !== "string" || new TextEncoder().encode(request).length > MAX_BYTES)
    throw new Error(tx("The document request exceeds 1 MiB."));
  if (targetId === null)
    return JSON.stringify({
      documents: [...targets.values()]
        .filter((t) => t.pluginId === pluginId && t.view === view)
        .slice(0, 256)
        .map((t) => {
          const s = t.read();
          return {
            target: t.target,
            documentId: t.target,
            frameId: t.frameId,
            name: s.name,
            generation: s.generation,
            version: s.version,
            readOnly: s.readOnly,
            dirty: s.dirty,
          };
        }),
    });
  const target = targets.get(targetId);
  if (!target || target.pluginId !== pluginId || target.view !== view)
    throw new Error(tx("The document target is closed or unavailable."));
  if (pending.has(requestId)) throw new Error(tx("The document request is already in progress."));
  const controller = new AbortController();
  const active = { target, controller };
  pending.set(requestId, active);
  const timeout = setTimeout(() => controller.abort(), 25_000);
  let offAbort = () => {};
  const cancelled = new Promise<never>((_resolve, reject) => {
    const abort = () => reject(new Error(tx("The document request was cancelled.")));
    controller.signal.addEventListener("abort", abort, { once: true });
    offAbort = () => controller.signal.removeEventListener("abort", abort);
  });
  try {
    const result = await Promise.race([target.request(requestId, request, controller.signal), cancelled]);
    if (controller.signal.aborted || targets.get(targetId) !== target)
      throw new Error(tx("The document request was cancelled."));
    if (typeof result !== "string" || new TextEncoder().encode(result).length > MAX_BYTES)
      throw new Error(tx("The document response exceeds 1 MiB."));
    return result;
  } finally {
    clearTimeout(timeout);
    offAbort();
    if (pending.get(requestId) === active) pending.delete(requestId);
  }
}
